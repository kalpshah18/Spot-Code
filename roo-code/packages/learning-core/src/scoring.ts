import {
	MODES,
	type ConceptId,
	type ConceptSkill,
	type DecisionInput,
	type Mode,
	type ModeScore,
	type Policy,
} from "./types.js"

export interface ConceptValue {
	concept: ConceptId
	weight: number
	teamRelevance: number
	skill: ConceptSkill
	known: boolean
	atrophy: number
	value: number
}

export interface Evaluation {
	slackHours: number
	learningValue: number
	conceptValues: ConceptValue[]
	meanMastery: number
	availableMinutes: number
	borrowing: boolean
	scores: Record<Mode, ModeScore>
}

export function skillFor(
	input: DecisionInput,
	concept: ConceptId,
	policy: Policy,
): { skill: ConceptSkill; known: boolean } {
	const s = input.skills[concept]
	if (s) return { skill: s, known: true }
	return { skill: { mastery: policy.priorMastery, evidence: 0, delegationStreak: 0 }, known: false }
}

export function slackHours(input: DecisionInput, policy: Policy): number {
	if (!input.deadline) return policy.defaultSlackHours
	return input.deadline.hoursUntilDue - input.deadline.estimatedWorkHours
}

/**
 * Pure scoring of all three modes. No gates, no side effects.
 *
 * score(m) = gain(m) − timeCost(m) − budgetCost(m) − riskCost(m)
 *   gain(m)       = gain[m] · learningValue
 *   timeCost(m)   = hours(m) · (timeValuePerHour + lambdaDeadline / slack)
 *   budgetCost(m) = budgetScarcityWeight · minutes(m) / availableMinutes
 *   riskCost(m)   = riskWeight · risk · (1 − meanMastery) · riskExposure[m]
 */
export function evaluate(input: DecisionInput, policy: Policy): Evaluation {
	const totalWeight = input.concepts.reduce((s, c) => s + c.weight, 0)
	const conceptValues: ConceptValue[] = input.concepts.map((c) => {
		const { skill, known } = skillFor(input, c.concept, policy)
		const weight = totalWeight > 0 ? c.weight / totalWeight : 0
		const atrophy = 1 + policy.atrophy.streakWeight * Math.min(skill.delegationStreak, policy.atrophy.streakCap)
		const value = weight * c.teamRelevance * (1 - skill.mastery) * atrophy
		return { concept: c.concept, weight, teamRelevance: c.teamRelevance, skill, known, atrophy, value }
	})

	const learningValue =
		conceptValues.reduce((s, c) => s + c.value, 0) + policy.familiarityWeight * (1 - input.familiarity)

	const meanMastery =
		conceptValues.length > 0 && totalWeight > 0
			? conceptValues.reduce((s, c) => s + c.weight * c.skill.mastery, 0)
			: policy.priorMastery

	const slack = slackHours(input, policy)
	const effectiveSlack = Math.max(slack, policy.minSlackHours)

	const borrowing = learningValue >= policy.borrowValueThreshold && policy.borrowCapMinutes > 0
	const availableMinutes = Math.max(0, input.budget.remainingMinutes) + (borrowing ? policy.borrowCapMinutes : 0)

	const unfam = 1 + policy.minutes.unfamiliarityFactor * (1 - input.familiarity)
	const n = input.concepts.length
	const minutes: Record<Mode, number> = {
		TEACH: (policy.minutes.teachBase + policy.minutes.teachPerConcept * n) * unfam,
		GUIDE: (policy.minutes.guideBase + policy.minutes.guidePerConcept * n) * unfam,
		DO: 0,
	}

	const scores = {} as Record<Mode, ModeScore>
	for (const m of MODES) {
		const gain = policy.gain[m] * learningValue
		const timeCost = (minutes[m] / 60) * (policy.timeValuePerHour + policy.lambdaDeadline / effectiveSlack)
		const budgetCost =
			minutes[m] === 0 ? 0 : (policy.budgetScarcityWeight * minutes[m]) / Math.max(availableMinutes, 1)
		const riskCost = policy.riskWeight * input.risk * (1 - meanMastery) * policy.riskExposure[m]
		scores[m] = {
			gain,
			timeCost,
			budgetCost,
			riskCost,
			total: gain - timeCost - budgetCost - riskCost,
			minutes: minutes[m],
			feasible: minutes[m] <= availableMinutes,
		}
	}

	return { slackHours: slack, learningValue, conceptValues, meanMastery, availableMinutes, borrowing, scores }
}

/** Best feasible mode by total score. Ties go to the less hands-on mode (less overhead). */
export function bestMode(scores: Record<Mode, ModeScore>, exclude?: Mode): Mode | null {
	let best: Mode | null = null
	// Iterate least-teaching first so that strict ">" keeps the less hands-on mode on ties.
	for (const m of ["DO", "GUIDE", "TEACH"] as const) {
		if (m === exclude || !scores[m].feasible) continue
		if (best === null || scores[m].total > scores[best].total) best = m
	}
	return best
}
