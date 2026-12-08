import { describe, expect, it } from "vitest"
import { decide, resolvePolicy } from "../src/index.js"
import { baseInput } from "./fixtures.js"

describe("scenarios", () => {
	it("new engineer, low risk, plenty of time: TEACH with predict-first", () => {
		const d = decide(baseInput())
		expect(d.mode).toBe("TEACH")
		expect(d.modifiers).toContain("PREDICT_FIRST")
		expect(d.gate).toBeNull()
		expect(d.focusConcepts).toEqual(["sql-joins"])
		expect(d.confidence).toBe("high")
		expect(d.counterfactuals).toContainEqual({ change: "if it were due in under 2 hours", wouldBe: "DO" })
	})

	it("same engineer, due within the critical window: DO now, debrief queued", () => {
		const d = decide(baseInput({ deadline: { hoursUntilDue: 5, estimatedWorkHours: 4 } }))
		expect(d.mode).toBe("DO")
		expect(d.gate).toMatch(/Deadline is critical/)
		expect(d.modifiers).toContain("DEBRIEF_QUEUED")
		expect(d.deferredMinutes).toBeGreaterThan(0)
	})

	it("mastered concept: DO without a debrief", () => {
		const d = decide(baseInput({ skills: { "sql-joins": { mastery: 0.9, evidence: 10, delegationStreak: 0 } } }))
		expect(d.mode).toBe("DO")
		expect(d.modifiers).not.toContain("DEBRIEF_QUEUED")
	})

	it("atrophy: a skilled engineer who has delegated this concept 4 times in a row is guided, not served", () => {
		const fresh = decide(
			baseInput({ skills: { "sql-joins": { mastery: 0.85, evidence: 10, delegationStreak: 0 } } }),
		)
		const streak = decide(
			baseInput({ skills: { "sql-joins": { mastery: 0.85, evidence: 10, delegationStreak: 4 } } }),
		)
		expect(fresh.mode).toBe("DO")
		expect(streak.mode).toBe("GUIDE")
		expect(streak.reasons.join(" ")).toMatch(/AI did it the last 4 time/)
	})

	it("budget empty but learning value high: borrows enough for GUIDE, not TEACH", () => {
		const d = decide(baseInput({ budget: { remainingMinutes: 0 } }))
		expect(d.mode).toBe("GUIDE")
		expect(d.scores.TEACH.feasible).toBe(false)
		expect(d.reasons.join(" ")).toMatch(/TEACH would need \d+ learning minutes/)
	})

	it("budget empty and borrowing disabled: DO", () => {
		const d = decide(baseInput({ budget: { remainingMinutes: 0 } }), resolvePolicy({ borrowCapMinutes: 0 }))
		expect(d.mode).toBe("DO")
	})

	it("high-risk auth change, low skill, time available: TEACH (engineer writes it)", () => {
		const d = decide(
			baseInput({
				concepts: [{ concept: "jwt-auth", weight: 1, teamRelevance: 0.9 }],
				skills: { "jwt-auth": { mastery: 0.3, evidence: 5, delegationStreak: 0 } },
				risk: 0.85,
				riskTags: ["auth"],
			}),
		)
		expect(d.mode).toBe("TEACH")
	})

	it("high-risk auth change, low skill, critical deadline: DO, but explain-back required", () => {
		const d = decide(
			baseInput({
				concepts: [{ concept: "jwt-auth", weight: 1, teamRelevance: 0.9 }],
				skills: { "jwt-auth": { mastery: 0.3, evidence: 5, delegationStreak: 0 } },
				risk: 0.85,
				riskTags: ["auth"],
				deadline: { hoursUntilDue: 4.5, estimatedWorkHours: 4 },
			}),
		)
		expect(d.mode).toBe("DO")
		expect(d.modifiers).toEqual(expect.arrayContaining(["EXPLAIN_BACK_REQUIRED", "DEBRIEF_QUEUED"]))
		expect(d.estLearningMinutes).toBe(3)
	})

	it("team policy forces DO on hotfixes, and the reason says so", () => {
		const policy = resolvePolicy({ forceRules: [{ tag: "hotfix", mode: "DO", reason: "ship first, learn after" }] })
		const d = decide(baseInput({ riskTags: ["hotfix"] }), policy)
		expect(d.mode).toBe("DO")
		expect(d.gate).toMatch(/Team policy \(hotfix\)/)
		expect(d.reasons.filter((r) => r.includes("hotfix"))).toHaveLength(1)
	})

	it("lists other matching team rules, once each", () => {
		const policy = resolvePolicy({
			forceRules: [
				{ tag: "hotfix", mode: "DO", reason: "ship first" },
				{ tag: "auth", addModifiers: ["EXPLAIN_BACK_REQUIRED"], reason: "auth changes need an explain-back" },
			],
		})
		const d = decide(baseInput({ riskTags: ["hotfix", "auth"] }), policy)
		expect(d.reasons).toContain("Team policy (auth): auth changes need an explain-back")
		expect(d.reasons.filter((r) => r.includes("(hotfix)"))).toHaveLength(1)
		expect(d.modifiers).toContain("EXPLAIN_BACK_REQUIRED")
	})

	it("unknown skill that would change the decision: probe first", () => {
		const d = decide(baseInput({ skills: {} }))
		expect(d.modifiers).toContain("PROBE_FIRST")
		expect(d.probeConcepts).toEqual(["sql-joins"])
		expect(d.confidence).toBe("low")
	})

	it("thin evidence but probed within the cooldown: decides without asking again", () => {
		const skills = { "sql-joins": { mastery: 0.3, evidence: 0.5, delegationStreak: 0, daysSinceProbe: 2 } }
		expect(decide(baseInput({ skills })).modifiers).not.toContain("PROBE_FIRST")
		const later = { "sql-joins": { ...skills["sql-joins"], daysSinceProbe: 8 } }
		expect(decide(baseInput({ skills: later })).modifiers).toContain("PROBE_FIRST")
	})

	it("unknown skill that would not change the decision: no probe", () => {
		// Critical deadline: DO whatever the skill, so asking would waste the engineer's time.
		const d = decide(baseInput({ skills: {}, deadline: { hoursUntilDue: 4.5, estimatedWorkHours: 4 } }))
		expect(d.modifiers).not.toContain("PROBE_FIRST")
	})

	it("unknown deadline or fallback inputs lower confidence", () => {
		expect(decide(baseInput({ deadline: null })).confidence).toBe("low")
		expect(
			decide(baseInput({ provenance: { concepts: "fallback", risk: "observed", familiarity: "observed" } }))
				.confidence,
		).toBe("low")
	})

	it("hysteresis keeps the previous mode only when the alternative is marginally better", () => {
		const input = baseInput()
		const best = decide(input).mode
		const prev = best === "TEACH" ? "GUIDE" : "TEACH"
		expect(decide({ ...input, previousMode: prev }, resolvePolicy({ hysteresisMargin: 10 })).mode).toBe(prev)
		expect(decide({ ...input, previousMode: prev }, resolvePolicy({ hysteresisMargin: 0 })).mode).toBe(best)
	})

	it("factors decompose the score gap against the runner-up", () => {
		const d = decide(baseInput())
		expect(d.runnerUp).not.toBeNull()
		const gap = d.scores[d.mode].total - d.scores[d.runnerUp!].total
		const sum = d.factors.reduce((s, f) => s + f.contribution, 0)
		expect(sum).toBeCloseTo(gap, 1)
	})

	it("rejects invalid input and invalid policy", () => {
		expect(() => decide(baseInput({ risk: 1.5 }))).toThrow(RangeError)
		expect(() => decide(baseInput({ familiarity: Number.NaN }))).toThrow(RangeError)
		expect(() => resolvePolicy({ gain: { TEACH: 0.1, GUIDE: 0.5, DO: 0 } })).toThrow(RangeError)
	})
})
