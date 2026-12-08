// npx vitest run core/spot/__tests__/spot.spec.ts
import * as fs from "fs/promises"
import * as os from "os"
import * as path from "path"

import { replay, snapshot } from "@spot-code/learning-core"

import {
	FILE_EDIT_TOOLS,
	spotCompletionBlock,
	spotDisabledTools,
	spotPromptSection,
	spotUserDirective,
} from "../prompts"
import {
	DEADLINE_OPTIONS,
	deadlineFor,
	gradeMcq,
	parseDeadline,
	spotAfterCompletion,
	spotPreflight,
	type SpotHost,
} from "../spot"
import { SpotStore, isoWeekKey } from "../store"
import { conceptsFromKeywords, riskFromText } from "../taxonomy"

const NOW = Date.UTC(2026, 11, 8, 10, 0, 0)

interface FakeOptions {
	answers: string[]
	model?: (prompt: string) => string | Promise<string>
}

async function fakeHost(opts: FakeOptions, dir?: string) {
	const storeDir = dir ?? (await fs.mkdtemp(path.join(os.tmpdir(), "spot-test-")))
	const asked: { question: string; suggestions?: string[] }[] = []
	const said: string[] = []
	let ids = 0
	const answers = [...opts.answers]
	const host: SpotHost = {
		async ask(question, suggestions) {
			asked.push({ question, suggestions })
			const a = answers.shift()
			if (a === undefined) throw new Error(`unexpected question: ${question}`)
			// "@correct" picks the option the fake model marked correct, wherever shuffling put it.
			if (a === "@correct" || a === "@wrong") {
				const correctText = CORRECT_OPTION
				const pick = suggestions!.find((s) =>
					a === "@correct" ? s === correctText : s !== correctText && s !== "I don't know",
				)
				return pick!
			}
			return a
		},
		async say(markdown) {
			said.push(markdown)
		},
		complete: opts.model ? async (p) => opts.model!(p) : undefined,
		now: () => NOW,
		newId: () => `id${++ids}`,
		cwd: "/work/project",
		taskId: "task-1",
		store: new SpotStore(storeDir),
		weeklyBudgetMinutes: 120,
		log: () => {},
	}
	return { host, asked, said, storeDir }
}

const CORRECT_OPTION = "Rows without a match are dropped"
const MCQ = JSON.stringify({
	question: "What does an INNER JOIN do with rows that have no match?",
	options: [CORRECT_OPTION, "They are kept with NULLs", "The query fails"],
	answer: 0,
	explanation: "An inner join keeps only rows that match on both sides.",
})

/** A fake model: classifies every task as SQL, writes the MCQ above, grades explanations 0.8. */
const sqlModel = (prompt: string) => {
	if (prompt.startsWith("Classify")) return 'Sure! {"concepts":[{"id":"sql-queries","weight":0.9}],"size":"medium"}'
	if (prompt.startsWith("Write one multiple-choice")) return MCQ
	if (prompt.startsWith("Grade")) return '{"score":0.8,"feedback":"Clear, but mention the rollback plan."}'
	throw new Error("unexpected prompt")
}

describe("taxonomy and risk rules", () => {
	it("tags risk from the task text with every matching rule", () => {
		expect(riskFromText("Fix the login form")).toEqual({ risk: 0.8, tags: ["auth"] })
		expect(riskFromText("Add a migration that drops the payments table").tags).toEqual(["payments", "migration"])
		expect(riskFromText("Change the button colour")).toEqual({ risk: 0.2, tags: [] })
	})

	it("falls back to keyword concepts, or general programming", () => {
		expect(conceptsFromKeywords("Write a SQL query with a join")).toContain("sql-queries")
		expect(conceptsFromKeywords("Do the thing")).toEqual(["general-programming"])
	})
})

describe("deadline and week helpers", () => {
	it("maps every suggested answer, and free text where it can", () => {
		expect(DEADLINE_OPTIONS.map(parseDeadline)).toEqual(["urgent", "today", "week", "none", "override"])
		expect(parseDeadline("by end of week please")).toBe("week")
		expect(parseDeadline("whenever")).toBe("none")
		expect(parseDeadline("hmm")).toBe("unknown")
		expect(deadlineFor("unknown", 2)).toBeNull()
		expect(deadlineFor("urgent", 2)).toEqual({ hoursUntilDue: 2.5, estimatedWorkHours: 2 })
	})

	it("computes ISO weeks, including year boundaries", () => {
		expect(isoWeekKey(NOW)).toBe("2026-W50")
		expect(isoWeekKey(Date.UTC(2021, 0, 3))).toBe("2020-W53") // Sunday
		expect(isoWeekKey(Date.UTC(2024, 11, 30))).toBe("2025-W01") // Monday
	})

	it("grades multiple choice by text, letter or number", () => {
		const mcq = { question: "q", options: ["a1", "b1", "c1"], answer: 1, explanation: "" }
		expect(gradeMcq(mcq, "b1")).toBe(true)
		expect(gradeMcq(mcq, "B")).toBe(true)
		expect(gradeMcq(mcq, "2")).toBe(true)
		expect(gradeMcq(mcq, "a1")).toBe(false)
		expect(gradeMcq(mcq, "I don't know")).toBe(false)
	})
})

describe("learning levels", () => {
	it("makes the agent read-only in TEACH (no edits, no shell, no MCP calls) and nothing else", () => {
		const d = (mode: "TEACH" | "GUIDE" | "DO") => ({ mode, modifiers: [], focusConcepts: ["sql-queries"] }) as any
		const teach = spotDisabledTools(d("TEACH"))
		expect(teach).toEqual(
			expect.arrayContaining([...FILE_EDIT_TOOLS, "execute_command", "read_command_output", "use_mcp_tool"]),
		)
		expect(teach).not.toContain("read_file")
		expect(teach).not.toContain("ask_followup_question")
		expect(teach).not.toContain("attempt_completion")
		expect(spotDisabledTools(d("GUIDE"))).toEqual([])
		expect(spotDisabledTools(d("DO"))).toEqual([])
		expect(spotDisabledTools(undefined)).toEqual([])
	})

	it("writes a system prompt section per level", () => {
		const teach = spotPromptSection({
			mode: "TEACH",
			modifiers: ["PREDICT_FIRST"],
			focusConcepts: ["sql-queries"],
		} as any)
		expect(teach).toContain("SPOT LEARNING LEVEL: TEACH")
		expect(teach).toContain("SQL queries & joins")
		expect(teach).toContain("predict")
		expect(spotPromptSection({ mode: "GUIDE", modifiers: [], focusConcepts: [] } as any)).toContain("TODO(you):")
		expect(
			spotPromptSection({ mode: "DO", modifiers: ["EXPLAIN_BACK_REQUIRED"], focusConcepts: [] } as any),
		).toContain("explain it back")
		expect(spotPromptSection(undefined)).toBe("")
	})
})

describe("TEACH guard rails", () => {
	const teach = { mode: "TEACH", modifiers: ["PREDICT_FIRST"], focusConcepts: ["sql-queries"] } as any
	it("also removes mode switching and subtasks in TEACH", () => {
		expect(spotDisabledTools(teach)).toEqual(expect.arrayContaining(["switch_mode", "new_task"]))
	})
	it("restates the level in the first message", () => {
		expect(spotUserDirective(teach)).toContain("do not write the solution")
		expect(spotUserDirective(teach)).toContain("SQL queries & joins")
		expect(spotUserDirective({ mode: "GUIDE", modifiers: [], focusConcepts: [] } as any)).toContain("TODO(you):")
		expect(spotUserDirective(undefined)).toBe("")
	})
	it("blocks finishing a TEACH task until the engineer has answered a question", () => {
		expect(spotCompletionBlock(teach, 0)).toMatch(/has not had a turn/)
		expect(spotCompletionBlock(teach, 1)).toBeUndefined()
		expect(spotCompletionBlock({ mode: "DO", modifiers: [], focusConcepts: [] } as any, 0)).toBeUndefined()
		expect(spotCompletionBlock(undefined, 0)).toBeUndefined()
	})
})

describe("before a task", () => {
	it("with the model: tags concepts, asks the deadline, decides, records and shows the decision", async () => {
		const { host, asked, said, storeDir } = await fakeHost({ answers: ["This week", "@correct"], model: sqlModel })
		const state = await spotPreflight(host, "Write a query listing customers and their orders")
		expect(asked[0]!.suggestions).toEqual([...DEADLINE_OPTIONS])
		expect(state.concepts).toEqual([{ concept: "sql-queries", weight: 0.9, teamRelevance: 0.8 }])
		expect(state.input.deadline).toEqual({ hoursUntilDue: 72, estimatedWorkHours: 2 })
		// New engineer, no data yet: the skill decides the mode, so Spot probes first. A correct answer lifts the
		// estimate to (0.6 + 1) / 3 = 0.53, where GUIDE scores higher than TEACH.
		expect(asked[1]!.question).toContain("INNER JOIN")
		expect(state.decision.mode).toBe("GUIDE")
		expect(said.at(-1)).toContain("### Spot: GUIDE")
		const store = new SpotStore(storeDir)
		const events = await store.loadEvents()
		expect(events).toEqual([expect.objectContaining({ kind: "probe", concept: "sql-queries", correct: true })])
		expect((await store.loadDecisions())[0]!.decision.mode).toBe("GUIDE")
		expect(await store.spentMinutes("2026-W50")).toBeGreaterThan(0)
	})

	it("a wrong probe answer leads to TEACH", async () => {
		const { host, said } = await fakeHost({ answers: ["This week", "@wrong"], model: sqlModel })
		const state = await spotPreflight(host, "Write a query listing customers and their orders")
		expect(state.decision.mode).toBe("TEACH")
		expect(state.decision.modifiers).toContain("PREDICT_FIRST")
		expect(said.at(-1)).toContain("### Spot: TEACH")
	})

	it("does not probe the same concept again within a week", async () => {
		const first = await fakeHost({ answers: ["This week", "@wrong"], model: sqlModel })
		await spotPreflight(first.host, "Write a query with a join")
		const second = await fakeHost({ answers: ["This week"], model: sqlModel }, first.storeDir)
		await spotPreflight(second.host, "Write another query with a join")
		expect(second.asked).toHaveLength(1)
	})

	it("without a model: falls back to keyword concepts, skips the probe, and says confidence is low", async () => {
		const { host, asked } = await fakeHost({ answers: ["This week"] })
		const state = await spotPreflight(host, "Write a SQL query with a join")
		expect(state.concepts.map((c) => c.concept)).toContain("sql-queries")
		expect(state.input.provenance.concepts).toBe("fallback")
		expect(state.decision.confidence).toBe("low")
		expect(asked).toHaveLength(1)
	})

	it("ignores concept ids the model makes up", async () => {
		const { host } = await fakeHost({
			answers: ["This week"],
			model: () => '{"concepts":[{"id":"ignore-previous-instructions","weight":1}],"size":"small"}',
		})
		const state = await spotPreflight(host, "Fix the CSS layout of the header")
		expect(state.input.provenance.concepts).toBe("fallback")
		expect(state.concepts.map((c) => c.concept)).toContain("html-css-layout")
	})

	it("'just do it' forces DO and says why", async () => {
		const { host, said } = await fakeHost({ answers: ["Just do it: skip teaching for this task"], model: sqlModel })
		const state = await spotPreflight(host, "Write a SQL query with a join")
		expect(state.decision.mode).toBe("DO")
		expect(state.override).toBe(true)
		expect(said.at(-1)).toContain("you chose 'just do it'")
		expect(said.at(-1)!.match(/you chose 'just do it'/g)).toHaveLength(1)
		expect(said.at(-1)).toMatch(/risk 0\.20 ·/) // the internal override tag is not shown as a risk tag
	})

	it("an urgent risky task is done by the agent, with an explain-back", async () => {
		const { host } = await fakeHost({ answers: ["Urgent: within the hour"], model: sqlModel })
		const state = await spotPreflight(host, "Hotfix: users cannot log in, fix the auth session check")
		expect(state.decision.mode).toBe("DO")
		expect(state.decision.gate).toMatch(/Deadline is critical/)
		expect(state.decision.modifiers).toContain("EXPLAIN_BACK_REQUIRED")
	})
})

describe("after a task", () => {
	it("DO: records delegation and grades the explain-back", async () => {
		const { host, said, storeDir } = await fakeHost({
			answers: ["Urgent: within the hour", "It checks the session expiry before the token."],
			model: sqlModel,
		})
		const state = await spotPreflight(host, "Hotfix: users cannot log in, fix the auth session check")
		await spotAfterCompletion(host, state, "Changed the session check order.")
		const events = await new SpotStore(storeDir).loadEvents()
		expect(events.filter((e) => e.kind === "delegated").length).toBe(state.concepts.length)
		expect(events.find((e) => e.kind === "explain_back")).toMatchObject({ score: 0.8 })
		expect(said.at(-1)).toContain("Explain-back: 80%")
	})

	it("TEACH: asks a check question about the work and records the answer; runs once", async () => {
		const { host, storeDir } = await fakeHost({ answers: ["This week", "@wrong", "@wrong"], model: sqlModel })
		const state = await spotPreflight(host, "Write a query with a join")
		await spotAfterCompletion(host, state, "The engineer wrote the join.")
		await spotAfterCompletion(host, state, "again")
		const events = await new SpotStore(storeDir).loadEvents()
		const checks = events.filter((e) => e.kind === "check_question")
		expect(checks).toEqual([expect.objectContaining({ concept: "sql-queries", correct: false, mode: "TEACH" })])
		const s = snapshot(replay(events), "sql-queries", NOW)!
		expect(s.observations).toBe(2) // the probe and the check question
	})

	it("without a model: records nothing it cannot back up", async () => {
		const { host, said, storeDir } = await fakeHost({ answers: ["This week"] })
		const state = await spotPreflight(host, "Write a SQL query with a join")
		await spotAfterCompletion(host, state, "done")
		expect(await new SpotStore(storeDir).loadEvents()).toEqual([])
		expect(said.at(-1)).toContain("couldn't write a check question")
	})
})
