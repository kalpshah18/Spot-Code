#!/usr/bin/env node
// Spot Code demo: one new engineer, several tasks, real decisions from the built MCP server over stdio.
// Only the engineer's answers are scripted; every decision, score, risk point and hour is computed by the server.
//
//   node scripts/demo.mjs [repoDir]     (default: a fresh temporary repo; data goes to a fresh temporary folder)
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"

const here = path.dirname(fileURLToPath(import.meta.url))
const serverFile = path.join(here, "..", "dist", "spot-mcp.cjs")
const repo = path.resolve(process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), "shop-")))
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "spot-demo-data-"))
const ENGINEER = "asha"

// --- A small shop repository with real history -------------------------------------------------------------
function makeShopRepo(dir) {
	if (fs.existsSync(path.join(dir, ".git"))) return
	fs.mkdirSync(dir, { recursive: true })
	const g = (...a) => execFileSync("git", ["-C", dir, "-c", "user.name=Shop Dev", "-c", "user.email=dev@example.com", ...a], { stdio: "ignore" })
	const w = (f, t) => {
		fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
		fs.writeFileSync(path.join(dir, f), t)
	}
	g("init", "-q")
	w("reports/revenue.sql", "-- Monthly revenue per customer\nSELECT 1;\n")
	w("tests/test_reports.py", "def test_revenue_report():\n    pass\n")
	w("payments/refund.py", "def refund(amount):\n    return round(amount, 1)\n")
	w("ui/navbar.css", ".navbar { display: flex; }\n")
	g("add", "-A")
	g("commit", "-q", "-m", "Shop: reports, payments, UI")
	w("payments/refund.py", "def refund(amount):\n    return round(amount, 2)\n")
	g("commit", "-q", "-am", "fix: refunds rounded to one decimal")
	// The second fix reintroduced the bug: refunds are rounded to one decimal again at HEAD.
	w("payments/refund.py", "def refund(amount):\n    return round(float(amount), 1)\n")
	g("commit", "-q", "-am", "Fix refund crash when amount is a string")
}

// --- Printing ---------------------------------------------------------------------------------------------
const bold = (s) => `\x1b[1m${s}\x1b[0m`
const dim = (s) => `\x1b[2m${s}\x1b[0m`
const color = { TEACH: "\x1b[32m", PARTIAL: "\x1b[33m", DO: "\x1b[36m" }
const body = (r) => {
	const t = r.content.at(-1).text
	if (r.isError) throw new Error(t)
	return JSON.parse(t.slice(t.indexOf("{")))
}
function show(title, d) {
	console.log(`\n${bold(title)}`)
	console.log(`  ${color[d.level]}${bold(d.level)}\x1b[0m${d.extras.length ? "  + " + d.extras.join(", ").toLowerCase().replace(/_/g, " ") : ""}`)
	console.log(`  ${d.reason}`)
	for (const s of d.steps) console.log(dim(`    ${s.question.padEnd(42)} ${s.answer.padEnd(4)} ${s.detail}`))
	const h = d.hours
	console.log(dim(`    hours: AI ${h.ai}h, this level ${h.total.toFixed(1)}h (${h.extraLearning.toFixed(1)}h learning); usable ${h.usable === null ? "no deadline" : h.usable.toFixed(1) + "h"}; budget left ${h.budgetLeft.toFixed(1)}h`))
	const r = d.risk
	console.log(dim(`    risk: ${r.level}${r.tripwires.length ? " · tripwires: " + r.tripwires.join("; ") : ""}${r.points.length ? " · points: " + r.points.map((p) => `${p.reason} (+${p.points})`).join("; ") : ""}${r.roundedUp ? " · rounded up (unknowns)" : ""}`))
	if (d.cardSkills.length) console.log(dim(`    learning card: ${d.cardSkills.join(", ")}`))
	for (const c of d.counterfactuals.slice(0, 3)) console.log(dim(`    would be ${c.wouldBe} ${c.change}`))
}
const engineerDid = (what) => console.log(`  ${dim("engineer:")} ${what}`)

// --- The demo -----------------------------------------------------------------------------------------------
makeShopRepo(repo)
const client = new Client({ name: "spot-demo", version: "0" })
await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverFile], env: { ...process.env, SPOT_DATA_DIR: dataDir }, stderr: "ignore" }))
const decide = async (task) => body(await client.callTool({ name: "spot_decide", arguments: { engineer: ENGINEER, repoPath: repo, task } }))
const record = async (args) => body(await client.callTool({ name: "spot_record", arguments: { engineer: ENGINEER, repoPath: repo, ...args } }))

console.log(bold("Spot Code: how the assistant decides Teach, Partial or Do"))
console.log(dim(`repo: ${repo} (real git history) · data: ${dataDir}`))
console.log(dim("Only the engineer's answers below are scripted; every decision is computed by the server."))

// 1. A first SQL task: no data, so a quiz first.
const sqlTask = { id: "T1", description: "Monthly revenue per customer report", skills: [{ skill: "sql-queries", central: true }], files: ["reports/revenue.sql"], deadline: 24, size: "M", publicApiChange: false, canRollBack: true }
let d = await decide(sqlTask)
show("1. New engineer, first SQL task (due in 3 working days)", d)
engineerDid(`quiz on ${d.quizSkill}: answered wrong`)
await record({ events: [{ kind: "quiz", skill: "sql-queries", correct: false }] })
d = await decide(sqlTask)
show("   ... decided again after the quiz", d)
engineerDid("wrote the query with 2 of 3 hints, own tests pass, check question right")
let r = await record({ taskId: "T1", taskCompleted: true, events: [{ kind: "hint", skill: "sql-queries", rungsUsed: 2, maxRungs: 3, solved: true }, { kind: "own_code_tests", skill: "sql-queries", passed: true }, { kind: "check", skill: "sql-queries", correct: true }] })
console.log(dim(`    budget charged now that the task is done: ${r.budgetChargedHours.toFixed(1)}h`))

// 2. A second SQL task: the score moved, so the level moves.
d = await decide({ ...sqlTask, id: "T2", description: "Top 10 products by revenue" })
show("2. Next SQL task, same week", d)
engineerDid("filled in the core query, tests pass, check question right")
await record({ taskId: "T2", taskCompleted: true, events: [{ kind: "own_code_tests", skill: "sql-queries", passed: true }, { kind: "check", skill: "sql-queries", correct: true }] })

// 3. A risky payments bug with time to spare: Partial, reviewed, explained back.
const refund = { id: "T3", description: "Refunds are rounded wrongly in payments/refund.py", skills: [{ skill: "payments", central: true }, { skill: "python-core", central: false }], files: ["payments/refund.py"], deadline: 16, ticketEstimateHours: 2, publicApiChange: false, canRollBack: true }
d = await decide(refund)
show("3. Bug in payments code, due in 2 working days", d)
engineerDid(`quiz on ${d.quizSkill}: answered right`)
await record({ events: [{ kind: "quiz", skill: "payments", correct: true }] })
d = await decide(refund)
show("   ... decided again after the quiz", d)
engineerDid("wrote the fix on the AI's skeleton, explained it back (scored 0.8)")
await record({ taskId: "T3", taskCompleted: true, events: [{ kind: "own_code_tests", skill: "payments", passed: true }, { kind: "explain_back", skill: "payments", score: 0.8 }] })

// 4. The same area, as a production incident: no time to learn.
d = await decide({ ...refund, id: "T4", description: "Refunds failing in production", labels: ["incident"], deadline: 1.5 })
show("4. Production incident in payments, due in 1.5 working hours", d)

// 5. Several more SQL tasks done well: mastered, so the AI does it.
engineerDid("over the next tasks: 10 more SQL check questions right, own tests passing")
await record({ events: Array.from({ length: 10 }, () => ({ kind: "check", skill: "sql-queries", correct: true })).concat([{ kind: "own_code_tests", skill: "sql-queries", passed: true }]) })
d = await decide({ ...sqlTask, id: "T5", description: "Add a weekly revenue report" })
show("5. Another SQL task, after that practice", d)

// 6. What Spot keeps about the engineer.
const p = body(await client.callTool({ name: "spot_profile", arguments: { engineer: ENGINEER, repoPath: repo } }))
console.log(`\n${bold("6. What Spot keeps about asha")} ${dim("(local files: " + p.dataFolder + ")")}`)
for (const s of p.skills) console.log(`  ${s.label.padEnd(28)} score ${s.score === null ? " -- " : s.score.toFixed(2)}  from ${s.observations} observations${s.aiDidItLastTimes ? `, AI did it last ${s.aiDidItLastTimes}x` : ""}`)
console.log(`  learning budget ${p.budget.week}: ${p.budget.spentHours}h of ${p.budget.weeklyHours}h used, ${p.budget.leftHours}h left`)

await client.close()
