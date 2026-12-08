import { execFileSync } from "child_process"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"

import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { beforeEach, describe, expect, it } from "vitest"

import { createSpotServer, SERVER_VERSION } from "../src/server.js"

/** A small git repo: payments/refund.py has two bug-fix commits and no tests; reports/sales.sql has a test. */
function makeRepo(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spot-repo-"))
	const g = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { stdio: "ignore" })
	const write = (f: string, text: string) => {
		fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
		fs.writeFileSync(path.join(dir, f), text)
	}
	g("init", "-q")
	write("payments/refund.py", "def refund(amount):\n    return round(amount, 1)\n")
	write("reports/sales.sql", "SELECT 1;\n")
	write("tests/test_sales.py", "def test_sales():\n    pass\n")
	g("add", "-A")
	g("commit", "-q", "-m", "Initial shop code")
	write("payments/refund.py", "def refund(amount):\n    return round(amount, 2)\n")
	g("commit", "-q", "-am", "fix: refund rounding")
	write("payments/refund.py", "def refund(amount):\n    return round(float(amount), 2)\n")
	g("commit", "-q", "-am", "Fix refund crash on string amounts")
	return dir
}

async function client() {
	const [c, s] = InMemoryTransport.createLinkedPair()
	await createSpotServer().connect(s)
	const cl = new Client({ name: "test", version: "0" })
	await cl.connect(c)
	return cl
}

const body = (r: any) => {
	const t: string = r.content.at(-1).text
	return JSON.parse(t.slice(t.indexOf("{")))
}

let repo: string
beforeEach(() => {
	process.env.SPOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "spot-data-"))
	repo = makeRepo()
})

describe("spot MCP server", () => {
	it("lists its five tools", async () => {
		const c = await client()
		expect((await c.listTools()).tools.map((t) => t.name).sort()).toEqual(["spot_check_edits", "spot_decide", "spot_info", "spot_profile", "spot_record"])
		const info = body(await c.callTool({ name: "spot_info", arguments: { repoPath: repo } }))
		expect(info).toMatchObject({ status: "ok", version: SERVER_VERSION, rules: "defaults" })
		expect(info.skills.map((s: any) => s.id)).toContain("sql-queries")
	})

	it("the JSON is the last content block, after a separate summary line", async () => {
		const c = await client()
		const r: any = await c.callTool({
			name: "spot_decide",
			arguments: { repoPath: repo, task: { description: "x", skills: [{ skill: "sql-queries" }], files: ["payments/refund{1}.py"] } },
		})
		expect(r.content.length).toBe(2)
		expect(r.content[0].text).toContain("{1}")
		expect(() => JSON.parse(r.content.at(-1).text)).not.toThrow()
	})

	it("spot_check_edits reports tripwires in the files that really changed", async () => {
		const c = await client()
		const r = body(await c.callTool({ name: "spot_check_edits", arguments: { repoPath: repo, files: ["ui/nav.css", "src/LoginForm.tsx"] } }))
		expect(r.tripwires).toEqual(["src/LoginForm.tsx is login code"])
		expect(body(await c.callTool({ name: "spot_check_edits", arguments: { repoPath: repo, files: ["README.md"] } })).tripwires).toEqual([])
	})

	it("no data: quiz first; a wrong answer leads to TEACH; the budget is charged once, when the outcome is recorded", async () => {
		const c = await client()
		const task = {
			id: "sql-1",
			description: "Monthly revenue per customer report",
			skills: [{ skill: "sql-queries", central: true }],
			files: ["reports/sales.sql"],
			deadline: 24,
			size: "M",
			publicApiChange: false,
			canRollBack: true,
		}
		const first = body(await c.callTool({ name: "spot_decide", arguments: { repoPath: repo, task } }))
		expect(first.extras).toContain("QUIZ_FIRST")
		expect(first.quizSkill).toBe("sql-queries")

		await c.callTool({ name: "spot_record", arguments: { events: [{ kind: "quiz", skill: "sql-queries", correct: false }] } })
		const second = body(await c.callTool({ name: "spot_decide", arguments: { repoPath: repo, task } }))
		expect(second.level).toBe("TEACH")
		expect(second.extras).not.toContain("QUIZ_FIRST") // quizzed just now
		expect(second.risk.level).toBe("low")
		expect(body(await c.callTool({ name: "spot_profile", arguments: {} })).budget.spentHours).toBe(0)

		// Evidence during the task (here: a check answer) does not charge the budget...
		const mid = body(
			await c.callTool({ name: "spot_record", arguments: { taskId: "sql-1", events: [{ kind: "check", skill: "sql-queries", correct: true }] } }),
		)
		expect(mid.budgetChargedHours).toBe(0)
		// ...finishing the task does, once.
		const done = body(await c.callTool({ name: "spot_record", arguments: { taskId: "sql-1", taskCompleted: true, events: [] } }))
		expect(done.budgetChargedHours).toBeCloseTo(second.hours.extraLearning, 6)
		const again = body(await c.callTool({ name: "spot_record", arguments: { taskId: "sql-1", taskCompleted: true, events: [] } }))
		expect(again.budgetChargedHours).toBe(0)
	})

	it("risk comes from the repository: payments path is a tripwire, git shows a buggy file without tests", async () => {
		const c = await client()
		const r = body(
			await c.callTool({
				name: "spot_decide",
				arguments: {
					repoPath: repo,
					task: {
						description: "Refunds round wrongly",
						skills: [{ skill: "payments", central: true }],
						files: ["payments/refund.py"],
						deadline: 1.5,
						labels: ["hotfix"],
					},
				},
			}),
		)
		expect(r.risk.level).toBe("high")
		expect(r.risk.tripwires).toEqual(["payments/refund.py is payment code", 'ticket label "hotfix"'])
		expect(r.risk.points.map((p: any) => p.reason)).toEqual(
			expect.arrayContaining(["buggy file: payments/refund.py (2 fixes in 90 days)", "low test coverage: payments/refund.py (no tests)"]),
		)
		expect(r.level).toBe("DO")
		expect(r.extras).toEqual(expect.arrayContaining(["HUMAN_REVIEW", "EXPLAIN_BACK", "LEARNING_CARD"]))
	})

	it("drops skills that are not on the team's list and accepts numbers and booleans sent as strings", async () => {
		const c = await client()
		const r = body(
			await c.callTool({
				name: "spot_decide",
				arguments: {
					task: {
						description: "x",
						skills: [{ skill: "made-up-skill", central: "true" }],
						deadline: "8",
						ticketEstimateHours: "2",
						publicApiChange: "false",
					},
				},
			}),
		)
		expect(r.inputs.skillsDropped).toEqual(["made-up-skill"])
		expect(r.steps.length).toBeGreaterThan(0)
		expect(r.inputs.aiHoursSource).toBe("2h from ticket")
	})

	it("explains bad input instead of guessing", async () => {
		const c = await client()
		const r: any = await c.callTool({
			name: "spot_decide",
			arguments: { task: { description: "x", skills: [{ skill: "git" }], deadline: "next tuesday-ish" } },
		})
		expect(r.isError).toBe(true)
		expect(r.content.at(-1).text).toMatch(/not a date/)
	})

	it("profile shows scores with their evidence, and the budget", async () => {
		const c = await client()
		await c.callTool({
			name: "spot_record",
			arguments: {
				events: [
					{ kind: "quiz", skill: "git", correct: true },
					{ kind: "hint", skill: "git", rungsUsed: 1, maxRungs: 3, solved: true },
				],
			},
		})
		const p = body(await c.callTool({ name: "spot_profile", arguments: {} }))
		expect(p.skills).toEqual([expect.objectContaining({ skill: "git", observations: 2 })])
		expect(p.budget).toMatchObject({ weeklyHours: 8, spentHours: 0, leftHours: 8 })
	})
})
