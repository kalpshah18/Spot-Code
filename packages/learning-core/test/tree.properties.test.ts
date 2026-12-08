import fc from "fast-check"
import { describe, expect, it } from "vitest"
import { DEFAULT_RULES as R, LEVEL_RANK, decideTree, levelHours, type RiskAssessment, type TreeInput } from "../src/index.js"

const riskArb: fc.Arbitrary<RiskAssessment> = fc.record({
	level: fc.constantFrom("low", "medium", "high"),
	total: fc.integer({ min: 0, max: 6 }),
	tripwires: fc.constant([]),
	points: fc.constant([]),
	unknown: fc.constant([]),
	roundedUp: fc.boolean(),
}) as fc.Arbitrary<RiskAssessment>

const inputArb: fc.Arbitrary<TreeInput> = fc.record({
	taskId: fc.constant("p"),
	skills: fc
		.uniqueArray(
			fc.record({
				skill: fc.constantFrom("a", "b", "c", "d"),
				central: fc.boolean(),
				score: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }),
				daysSinceQuiz: fc.option(fc.double({ min: 0, max: 30, noNaN: true }), { nil: undefined }),
			}),
			{ minLength: 1, maxLength: 3, selector: (s) => s.skill },
		)
		.map((skills) => skills.map((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)) as any)),
	aiHours: fc.double({ min: 0.25, max: 16, noNaN: true }),
	usableHours: fc.option(fc.double({ min: 0, max: 80, noNaN: true }), { nil: null }),
	budgetHoursLeft: fc.double({ min: 0, max: 8, noNaN: true }),
	pace: fc.double({ min: 0.5, max: 2, noNaN: true }),
	risk: riskArb,
})

const RUNS = { numRuns: 2000 }
const rank = (i: TreeInput) => LEVEL_RANK[decideTree(i, R).level]
const setRisk = (i: TreeInput, level: RiskAssessment["level"]) => ({ ...i, risk: { ...i.risk, level } })

describe("decision tree properties", () => {
	it("is deterministic", () => {
		fc.assert(
			fc.property(inputArb, (i) => {
				expect(decideTree(i, R)).toEqual(decideTree(structuredClone(i), R))
			}),
			RUNS,
		)
	})

	it("more usable time never means less learning", () => {
		fc.assert(
			fc.property(inputArb, fc.double({ min: 0, max: 40, noNaN: true }), (i, extra) => {
				if (i.usableHours === null) return
				expect(rank(i)).toBeLessThanOrEqual(rank({ ...i, usableHours: i.usableHours + extra }))
				expect(rank(i)).toBeLessThanOrEqual(rank({ ...i, usableHours: null }))
			}),
			RUNS,
		)
	})

	it("more budget never means less learning", () => {
		fc.assert(
			fc.property(inputArb, fc.double({ min: 0, max: 8, noNaN: true }), (i, extra) => {
				expect(rank(i)).toBeLessThanOrEqual(rank({ ...i, budgetHoursLeft: i.budgetHoursLeft + extra }))
			}),
			RUNS,
		)
	})

	it("higher risk never means more learning", () => {
		fc.assert(
			fc.property(inputArb, (i) => {
				expect(rank(setRisk(i, "medium"))).toBeLessThanOrEqual(rank(setRisk(i, "low")))
				expect(rank(setRisk(i, "high"))).toBeLessThanOrEqual(rank(setRisk(i, "medium")))
			}),
			RUNS,
		)
	})

	it("high risk: never Teach, always human review, explain-back unless mastered", () => {
		fc.assert(
			fc.property(inputArb, (i) => {
				const d = decideTree(setRisk(i, "high"), R)
				expect(d.level).not.toBe("TEACH")
				expect(d.extras).toContain("HUMAN_REVIEW")
				if (d.rule !== "1-high-risk-mastered") expect(d.extras).toContain("EXPLAIN_BACK")
			}),
			RUNS,
		)
	})

	it("the chosen level always fits the usable time and the budget (Do always fits)", () => {
		fc.assert(
			fc.property(inputArb, (i) => {
				const d = decideTree(i, R)
				if (d.level === "DO") return
				const { total, extra } = levelHours(d.level, d.decidingScore, i.aiHours, R, i.pace)
				if (i.usableHours !== null) expect(total).toBeLessThanOrEqual(i.usableHours + 1e-9)
				expect(extra).toBeLessThanOrEqual(i.budgetHoursLeft + 1e-9)
			}),
			RUNS,
		)
	})

	it("whenever the AI does a skill that isn't mastered, a learning card follows", () => {
		fc.assert(
			fc.property(inputArb, (i) => {
				const d = decideTree(i, R)
				if (d.level === "DO" && d.decidingScore < R.masteredAt - R.hysteresis) {
					expect(d.extras).toContain("LEARNING_CARD")
					expect(d.cardSkills).toContain(d.decidingSkill)
				}
			}),
			RUNS,
		)
	})

	it("every counterfactual names a different level", () => {
		fc.assert(
			fc.property(inputArb, (i) => {
				const d = decideTree(i, R)
				for (const c of d.counterfactuals) expect(c.wouldBe).not.toBe(d.level)
			}),
			{ numRuns: 300 },
		)
	})
})
