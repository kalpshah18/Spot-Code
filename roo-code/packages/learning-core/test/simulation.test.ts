import { describe, expect, it } from "vitest"
import { DAY_MS, DEFAULT_POLICY } from "../src/index.js"
import { simulate } from "./sim.js"

// Closed loop over 10 seeds (see sim.ts: a toy learner, used only to check the maths behaves sensibly).
const runs = Array.from({ length: 10 }, (_, i) => ({ seed: i + 1, ...simulate({ seed: i + 1 }) }))

const week4Error = (tasks: ReturnType<typeof simulate>["tasks"]) => {
	const last = tasks.filter((t) => t.day >= 21 && !Number.isNaN(t.estimate))
	return last.reduce((s, t) => s + Math.abs(t.estimate - t.trueSkill), 0) / last.length
}

describe("engine + ledger closed loop", () => {
	it("tracks the learner's true skill: average week-4 error below 0.15, every seed below 0.25", () => {
		const errors = runs.map((r) => week4Error(r.tasks))
		expect(errors.reduce((a, b) => a + b, 0) / errors.length).toBeLessThan(0.15)
		for (const e of errors) expect(e).toBeLessThan(0.25)
	})

	it("never probes the same concept twice within the cooldown", () => {
		for (const r of runs) {
			const probes = r.log.filter((e) => e.kind === "probe")
			for (const a of probes)
				for (const b of probes)
					if (a !== b && a.concept === b.concept && b.at > a.at)
						expect((b.at - a.at) / DAY_MS).toBeGreaterThanOrEqual(DEFAULT_POLICY.probeCooldownDays)
		}
	})

	it("the weakest concept improves by at least 0.2 over four weeks", () => {
		for (const r of runs)
			expect(r.concepts.find((c) => c.id === "sql-joins")!.trueSkill).toBeGreaterThanOrEqual(0.35)
	})

	it("teaches the weak concept more than the strong one", () => {
		for (const r of runs) {
			const hands = (id: string) =>
				r.tasks.filter((t) => t.concept === id && t.mode !== "DO").length /
				Math.max(1, r.tasks.filter((t) => t.concept === id).length)
			expect(hands("sql-joins")).toBeGreaterThan(hands("git-basics"))
		}
	})
})
