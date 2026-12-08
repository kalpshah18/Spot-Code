import type { DecisionInput } from "../src/types.js"

/** A new engineer, a low-risk SQL task, plenty of time, budget available. Override per scenario. */
export function baseInput(overrides: Partial<DecisionInput> = {}): DecisionInput {
	return {
		taskId: "t1",
		concepts: [{ concept: "sql-joins", weight: 1, teamRelevance: 0.9 }],
		skills: { "sql-joins": { mastery: 0.2, evidence: 5, delegationStreak: 0 } },
		familiarity: 0.3,
		risk: 0.2,
		riskTags: [],
		deadline: { hoursUntilDue: 72, estimatedWorkHours: 4 },
		budget: { remainingMinutes: 100 },
		provenance: { concepts: "observed", risk: "observed", familiarity: "observed" },
		...overrides,
	}
}
