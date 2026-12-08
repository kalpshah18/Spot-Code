import * as fs from "fs"
import * as os from "os"
import * as path from "path"

import { beforeEach, describe, expect, it } from "vitest"

import { decideTask, profile, recordOutcome } from "../src/spot.js"

const HOUR = 3600_000
// Monday 2026-12-07, 10:00 in India (UTC+5:30): inside working hours with the default rules.
const MONDAY_10AM = Date.UTC(2026, 11, 7, 4, 30)

const task = (id: string) => ({
	id,
	description: "Monthly revenue per customer report",
	skills: [{ skill: "sql-queries", central: true }],
	files: ["reports/sales.sql"],
	deadline: "none",
	ticketEstimateHours: 1,
	publicApiChange: false,
	canRollBack: true,
})

beforeEach(() => {
	process.env.SPOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "spot-pace-"))
})

describe("learning pace", () => {
	it("starts at 1 and is used for the hours", () => {
		const r = decideTask({ task: task("a") }, MONDAY_10AM)
		expect(r.inputs.pace).toBe(1)
		expect(profile({}, MONDAY_10AM).pace).toMatchObject({ value: 1, fromTasks: 0 })
	})

	it("learns from reported learning hours and makes the next estimate longer", () => {
		recordOutcome({ events: [{ kind: "quiz", skill: "sql-queries", correct: false }] }, MONDAY_10AM)
		const first = decideTask({ task: task("a") }, MONDAY_10AM)
		expect(first.decision.level).toBe("TEACH")
		const typical = first.decision.hours.extraLearning

		const done = recordOutcome({ taskId: "a", taskCompleted: true, events: [], learningHours: typical * 2 }, MONDAY_10AM + HOUR)
		expect(done.pace).toMatchObject({ source: "reported", updated: true, observed: 2, before: 1, after: 1.2 })
		expect(profile({}, MONDAY_10AM + HOUR).pace).toMatchObject({ value: 1.2, fromTasks: 1 })

		const second = decideTask({ task: task("b") }, MONDAY_10AM + HOUR)
		expect(second.inputs.pace).toBe(1.2)
		expect(second.decision.hours.extraLearning).toBeCloseTo(typical * 1.2, 1)
	})

	it("times the task when no hours are reported", () => {
		recordOutcome({ events: [{ kind: "quiz", skill: "sql-queries", correct: false }] }, MONDAY_10AM)
		const d = decideTask({ task: task("a") }, MONDAY_10AM)
		// Done exactly as estimated: total effort = elapsed working hours * usable fraction.
		const elapsedHours = d.decision.hours.total / 0.7
		const done = recordOutcome({ taskId: "a", taskCompleted: true, events: [] }, MONDAY_10AM + elapsedHours * HOUR)
		expect(done.pace).toMatchObject({ source: "timed", updated: true })
		expect((done.pace as any).observed).toBeCloseTo(1, 2)
	})

	it("only the first completion counts, and AI-done tasks don't touch the pace", () => {
		recordOutcome({ events: [{ kind: "quiz", skill: "sql-queries", correct: false }] }, MONDAY_10AM)
		const d = decideTask({ task: task("a") }, MONDAY_10AM)
		recordOutcome({ taskId: "a", taskCompleted: true, events: [], learningHours: d.decision.hours.extraLearning * 2 }, MONDAY_10AM + HOUR)
		const again = recordOutcome({ taskId: "a", taskCompleted: true, events: [], learningHours: 50 }, MONDAY_10AM + 2 * HOUR)
		expect(again.pace).toBeUndefined()

		for (let i = 0; i < 10; i++) recordOutcome({ events: [{ kind: "quiz", skill: "git", correct: true }] }, MONDAY_10AM)
		const mastered = decideTask({ task: { ...task("g"), skills: [{ skill: "git", central: true }] } }, MONDAY_10AM)
		expect(mastered.decision.level).toBe("DO")
		const r = recordOutcome({ taskId: "g", taskCompleted: true, events: [], learningHours: 5 }, MONDAY_10AM + HOUR)
		expect(r.pace).toBeUndefined()
		expect(profile({}, MONDAY_10AM + 3 * HOUR).pace.value).toBe(1.2)
	})
})
