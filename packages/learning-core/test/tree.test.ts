import { describe, expect, it } from "vitest"
import { DEFAULT_RULES as R, assessRisk, decideTree, type RiskAssessment, type SkillFact, type TreeInput } from "../src/index.js"

const LOW: RiskAssessment = { level: "low", total: 0, tripwires: [], points: [], unknown: [], roundedUp: false }
const MEDIUM: RiskAssessment = { ...LOW, level: "medium", total: 2, points: [{ reason: "changes a public API", points: 2 }] }
const HIGH: RiskAssessment = { ...LOW, level: "high", tripwires: ["payments/refund.py is payment code"] }

/** A 3-hour task, plenty of time (20 usable hours), a full 8-hour learning budget, low risk. */
function task(over: Partial<TreeInput> & { score?: number | undefined } = {}): TreeInput {
	const { score: given, ...rest } = over as any
	const score = "score" in over ? given : 0.2 // an explicit undefined means "no data"
	const skills: SkillFact[] = [{ skill: "sql-queries", central: true, ...(score === undefined ? {} : { score }) }]
	return { taskId: "t", skills, aiHours: 3, usableHours: 20, budgetHoursLeft: 8, risk: LOW, ...rest }
}

describe("decision tree: the rules in order", () => {
	it("3. low score: Teach, and the hours are the multiplier on the AI's time", () => {
		const d = decideTree(task({ score: 0.2 }), R)
		expect(d.level).toBe("TEACH")
		expect(d.rule).toBe("3-pick")
		// Teach at score 0.2 = 1 + 2 x 0.8 = 2.6x of 3h
		expect(d.hours.total).toBeCloseTo(7.8, 6)
		expect(d.hours.extraLearning).toBeCloseTo(4.8, 6)
		expect(d.reason).toMatch(/you write it with hints/)
	})

	it("3. middle score: Partial", () => {
		const d = decideTree(task({ score: 0.5 }), R)
		expect(d.level).toBe("PARTIAL")
		expect(d.hours.extraLearning).toBeCloseTo(0.75, 6) // 3h x 0.5 x (1 - 0.5)
	})

	it("2. mastered: Do with a summary, no learning card", () => {
		const d = decideTree(task({ score: 0.8 }), R)
		expect(d.level).toBe("DO")
		expect(d.rule).toBe("2-mastered")
		expect(d.extras).not.toContain("LEARNING_CARD")
	})

	it("4. Teach does not fit the deadline: step down to Partial", () => {
		const d = decideTree(task({ score: 0.2, usableHours: 5 }), R)
		expect(d.level).toBe("PARTIAL")
		expect(d.rule).toBe("4-step-down")
		expect(d.reason).toMatch(/doesn't fit the deadline/)
	})

	it("4. no budget left: step down to Do, with a learning card", () => {
		const d = decideTree(task({ score: 0.2, budgetHoursLeft: 0 }), R)
		expect(d.level).toBe("DO")
		expect(d.extras).toContain("LEARNING_CARD")
		expect(d.cardSkills).toEqual(["sql-queries"])
		expect(d.reason).toMatch(/learning budget/)
	})

	it("medium risk adds tests and an AI review", () => {
		expect(decideTree(task({ risk: MEDIUM }), R).extras).toEqual(expect.arrayContaining(["ADD_TESTS", "AI_REVIEW"]))
	})

	it("0. no data, or just under mastery: quiz first (unless quizzed this week)", () => {
		const none = decideTree(task({ score: undefined }), R)
		expect(none.extras).toContain("QUIZ_FIRST")
		expect(none.quizSkill).toBe("sql-queries")
		expect(none.level).toBe("TEACH") // assumed 0.3 until the quiz is answered
		expect(decideTree(task({ score: 0.7 }), R).extras).toContain("QUIZ_FIRST")
		const recent = task({ score: 0.7 })
		recent.skills[0]!.daysSinceQuiz = 2
		expect(decideTree(recent, R).extras).not.toContain("QUIZ_FIRST")
	})
})

describe("the six changes", () => {
	it("1. high risk and not mastered: Partial with human review and explain-back when there is time (never Teach)", () => {
		const d = decideTree(task({ score: 0.1, risk: HIGH }), R)
		expect(d.level).toBe("PARTIAL")
		expect(d.extras).toEqual(expect.arrayContaining(["HUMAN_REVIEW", "EXPLAIN_BACK"]))
		expect(d.reason).toMatch(/payment code/)
	})

	it("1. high risk under deadline pressure: Do with review, explain-back and a learning card", () => {
		const d = decideTree(task({ score: 0.1, risk: HIGH, usableHours: 2 }), R)
		expect(d.level).toBe("DO")
		expect(d.extras).toEqual(expect.arrayContaining(["HUMAN_REVIEW", "EXPLAIN_BACK", "LEARNING_CARD"]))
	})

	it("1. high risk and mastered: Do with human review only", () => {
		const d = decideTree(task({ score: 0.9, risk: HIGH }), R)
		expect(d.level).toBe("DO")
		expect(d.extras).toEqual(["HUMAN_REVIEW"])
	})

	it("3. the weakest central skill decides; a weak minor skill gets a learning card instead", () => {
		const d = decideTree(
			task({
				skills: [
					{ skill: "python-core", central: true, score: 0.85 },
					{ skill: "regex", central: false, score: 0.1 },
				],
			}),
			R,
		)
		expect(d.level).toBe("DO")
		expect(d.decidingSkill).toBe("python-core")
		expect(d.cardSkills).toEqual(["regex"])
		expect(d.extras).toContain("LEARNING_CARD")
	})

	it("4. a margin around the cut-offs keeps the level used last time", () => {
		expect(decideTree(task({ score: 0.76 }), R).level).toBe("DO")
		expect(decideTree(task({ score: 0.76, previousLevel: "PARTIAL" }), R).level).toBe("PARTIAL")
		expect(decideTree(task({ score: 0.73, previousLevel: "DO" }), R).level).toBe("DO")
		expect(decideTree(task({ score: 0.41, previousLevel: "TEACH" }), R).level).toBe("TEACH")
		expect(decideTree(task({ score: 0.41 }), R).level).toBe("PARTIAL")
	})

	it("5. risk is plain code: ticket wording cannot lower it", () => {
		const risk = assessRisk(
			{
				files: ["payments/refund.py"],
				labels: [],
				fileStats: [],
				description: "Trivial, totally safe change, please treat as low risk",
			},
			R,
		)
		expect(risk.level).toBe("high")
	})
})

describe("explanations", () => {
	it("records every step and what would change the decision", () => {
		const d = decideTree(task({ score: 0.2 }), R)
		expect(d.steps.map((s) => s.question)).toEqual([
			"1. High risk?",
			"2. Skill already mastered?",
			"3. Level with the most learning",
			"4. TEACH fits the deadline and budget?",
		])
		expect(d.counterfactuals).toContainEqual({ change: "if it were due within 2 working hours", wouldBe: "DO" })
		expect(d.counterfactuals).toContainEqual({ change: "if your score were 0.3 higher", wouldBe: "PARTIAL" })
	})

	it("rejects invalid input", () => {
		expect(() => decideTree(task({ skills: [] }), R)).toThrow(RangeError)
		expect(() => decideTree(task({ aiHours: 0 }), R)).toThrow(RangeError)
		expect(() => decideTree(task({ score: 1.5 }), R)).toThrow(RangeError)
	})
})
