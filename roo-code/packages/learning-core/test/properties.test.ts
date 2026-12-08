import fc from "fast-check"
import { describe, expect, it } from "vitest"
import { choose, decide, evaluate, resolvePolicy, DEFAULT_POLICY, TEACHING_RANK } from "../src/index.js"
import type { ConceptSkill, DecisionInput } from "../src/types.js"

const unit = fc.double({ min: 0, max: 1, noNaN: true })
const conceptIds = ["sql-joins", "orm", "http-routing", "jwt-auth", "async-io"] as const

const skillArb: fc.Arbitrary<ConceptSkill> = fc.record({
	mastery: unit,
	evidence: fc.integer({ min: 0, max: 30 }),
	delegationStreak: fc.integer({ min: 0, max: 8 }),
})

const inputArb: fc.Arbitrary<DecisionInput> = fc
	.record({
		concepts: fc.uniqueArray(
			fc.record({ concept: fc.constantFrom(...conceptIds), weight: unit, teamRelevance: unit }),
			{ maxLength: 4, selector: (c) => c.concept },
		),
		skills: fc.dictionary(fc.constantFrom(...conceptIds), skillArb),
		familiarity: unit,
		risk: unit,
		riskTags: fc.subarray(["auth", "migration", "hotfix", "payments"]),
		hoursUntilDue: fc.double({ min: 0, max: 200, noNaN: true }),
		estimatedWorkHours: fc.double({ min: 0, max: 40, noNaN: true }),
		remainingMinutes: fc.double({ min: 0, max: 240, noNaN: true }),
	})
	.map((r) => ({
		taskId: "p",
		concepts: r.concepts,
		skills: r.skills,
		familiarity: r.familiarity,
		risk: r.risk,
		riskTags: r.riskTags,
		deadline: { hoursUntilDue: r.hoursUntilDue, estimatedWorkHours: r.estimatedWorkHours },
		budget: { remainingMinutes: r.remainingMinutes },
		provenance: { concepts: "observed", risk: "observed", familiarity: "observed" },
	}))

const RUNS = { numRuns: 2000 }
const rank = (i: DecisionInput, p = DEFAULT_POLICY) => TEACHING_RANK[choose(i, p).mode]

describe("properties", () => {
	it("is deterministic", () => {
		fc.assert(
			fc.property(inputArb, (i) => {
				expect(decide(i)).toEqual(decide(structuredClone(i)))
			}),
			RUNS,
		)
	})

	it("more deadline pressure never increases teaching", () => {
		fc.assert(
			fc.property(inputArb, fc.double({ min: 0, max: 100, noNaN: true }), (i, extra) => {
				const later = { ...i, deadline: { ...i.deadline!, hoursUntilDue: i.deadline!.hoursUntilDue + extra } }
				expect(rank(i)).toBeLessThanOrEqual(rank(later))
			}),
			RUNS,
		)
	})

	it("higher mastery never increases teaching", () => {
		fc.assert(
			fc.property(inputArb, fc.double({ min: 0, max: 1, noNaN: true }), (i, delta) => {
				const skills = Object.fromEntries(
					i.concepts.map((c) => {
						const s = i.skills[c.concept] ?? {
							mastery: DEFAULT_POLICY.priorMastery,
							evidence: 0,
							delegationStreak: 0,
						}
						return [c.concept, { ...s, mastery: Math.min(1, s.mastery + delta) }]
					}),
				)
				const base = Object.fromEntries(
					i.concepts.map((c) => [
						c.concept,
						i.skills[c.concept] ?? {
							mastery: DEFAULT_POLICY.priorMastery,
							evidence: 0,
							delegationStreak: 0,
						},
					]),
				)
				expect(rank({ ...i, skills })).toBeLessThanOrEqual(rank({ ...i, skills: base }))
			}),
			RUNS,
		)
	})

	it("more budget never decreases teaching", () => {
		fc.assert(
			fc.property(inputArb, fc.double({ min: 0, max: 200, noNaN: true }), (i, extra) => {
				const more = { ...i, budget: { remainingMinutes: i.budget.remainingMinutes + extra } }
				expect(rank(i)).toBeLessThanOrEqual(rank(more))
			}),
			RUNS,
		)
	})

	it("with no budget and no borrowing, never TEACH or GUIDE", () => {
		const policy = resolvePolicy({ borrowCapMinutes: 0 })
		fc.assert(
			fc.property(inputArb, (i) => {
				expect(choose({ ...i, budget: { remainingMinutes: 0 } }, policy).mode).toBe("DO")
			}),
			RUNS,
		)
	})

	it("without a policy override, the chosen mode always fits the budget", () => {
		fc.assert(
			fc.property(inputArb, (i) => {
				const c = choose(i, DEFAULT_POLICY)
				expect(c.evaluation.scores[c.mode].feasible).toBe(true)
			}),
			RUNS,
		)
	})

	it("high risk with low skill is never handed over without an explain-back, even under a forced policy", () => {
		const policy = resolvePolicy({ forceRules: [{ tag: "hotfix", mode: "DO", reason: "ship first" }] })
		fc.assert(
			fc.property(inputArb, (i) => {
				const d = decide(i, policy)
				const ev = evaluate(i, policy)
				if (i.risk >= policy.highRisk && ev.meanMastery < policy.lowSkill && d.mode !== "TEACH")
					expect(d.modifiers).toContain("EXPLAIN_BACK_REQUIRED")
			}),
			RUNS,
		)
	})

	it("every counterfactual names a different mode than the decision", () => {
		fc.assert(
			fc.property(inputArb, (i) => {
				const d = decide(i)
				for (const c of d.counterfactuals) expect(c.wouldBe).not.toBe(d.mode)
			}),
			{ numRuns: 300 },
		)
	})
})
