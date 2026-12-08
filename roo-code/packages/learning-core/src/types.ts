/** Modes, ordered from most to least hands-on learning for the engineer. */
export type Mode = "TEACH" | "GUIDE" | "DO"
export const MODES: readonly Mode[] = ["TEACH", "GUIDE", "DO"]

/** How much hands-on learning a mode involves. Higher = more teaching. */
export const TEACHING_RANK: Record<Mode, number> = { TEACH: 2, GUIDE: 1, DO: 0 }

export type Modifier =
	/** Engineer predicts the outcome / approach before anything is revealed. */
	| "PREDICT_FIRST"
	/** Engineer must explain the change before it can be approved. */
	| "EXPLAIN_BACK_REQUIRED"
	/** Work is done now; a short learning session on the focus concepts is queued for later. */
	| "DEBRIEF_QUEUED"
	/** Skill is too uncertain to decide well: ask one short diagnostic question, then decide again. */
	| "PROBE_FIRST"

export type ConceptId = string

/** What the skill ledger currently believes about one concept. */
export interface ConceptSkill {
	/** Estimated mastery, 0..1 (already decayed for time since practice by the ledger). */
	mastery: number
	/** Number of observations behind the estimate. */
	evidence: number
	/** Consecutive tasks on this concept that the AI did for the engineer. */
	delegationStreak: number
	/** Days since this concept was last probed; within the policy's cooldown it is not probed again. */
	daysSinceProbe?: number
}

export interface TaskConcept {
	concept: ConceptId
	/** How central the concept is to this task, 0..1. Normalised across the task. */
	weight: number
	/** How much the team relies on this concept in this codebase, 0..1. */
	teamRelevance: number
}

export type Provenance = "observed" | "fallback"

export interface DecisionInput {
	taskId: string
	concepts: TaskConcept[]
	/** Ledger entries by concept. A missing entry means nothing is known yet. */
	skills: Record<ConceptId, ConceptSkill>
	/** Engineer's familiarity with the part of the codebase this task touches, 0..1. */
	familiarity: number
	/** Risk of the change, 0..1. */
	risk: number
	/** Tags explaining the risk, e.g. "auth", "migration", "hotfix". Matched by policy rules. */
	riskTags: string[]
	/** null = unknown deadline (the policy default slack is used, and confidence drops). */
	deadline: { hoursUntilDue: number; estimatedWorkHours: number } | null
	budget: { remainingMinutes: number }
	/** Mode chosen last time for this task's main concept, used to avoid flip-flopping. */
	previousMode?: Mode
	/** Where each input came from. Any fallback lowers confidence. */
	provenance: { concepts: Provenance; risk: Provenance; familiarity: Provenance }
}

export interface ForceRule {
	/** Applies when this tag is in DecisionInput.riskTags. */
	tag: string
	mode?: Mode
	addModifiers?: Modifier[]
	reason: string
}

export interface Policy {
	weeklyLearningMinutes: number
	/** Minutes that may be borrowed from next week when learning value is high. */
	borrowCapMinutes: number
	borrowValueThreshold: number

	criticalSlackHours: number
	defaultSlackHours: number
	minSlackHours: number

	/** Cost of an hour of the engineer's time, regardless of deadline. */
	timeValuePerHour: number
	/** Extra cost of an hour, scaled by 1 / slack. */
	lambdaDeadline: number
	/** Cost of spending a large share of the remaining budget. */
	budgetScarcityWeight: number

	/** Learning gained per unit of learning value, per mode. */
	gain: Record<Mode, number>
	riskWeight: number
	/** How exposed each mode is to low-skill risk (DO = engineer may not understand the change). */
	riskExposure: Record<Mode, number>

	priorMastery: number
	familiarityWeight: number
	atrophy: { streakWeight: number; streakCap: number }

	minutes: {
		teachBase: number
		teachPerConcept: number
		guideBase: number
		guidePerConcept: number
		/** Learning takes longer in unfamiliar code: minutes *= 1 + factor * (1 - familiarity). */
		unfamiliarityFactor: number
		explainBack: number
		debriefPerConcept: number
	}

	highRisk: number
	lowSkill: number
	hysteresisMargin: number
	debriefValueThreshold: number
	probeEvidenceThreshold: number
	/** A concept probed less than this many days ago is not probed again. */
	probeCooldownDays: number
	probeLow: number
	probeHigh: number
	maxFocusConcepts: number
	forceRules: ForceRule[]
}

export interface ModeScore {
	gain: number
	timeCost: number
	budgetCost: number
	riskCost: number
	total: number
	minutes: number
	feasible: boolean
}

export interface Factor {
	name: "learning value" | "time" | "budget" | "risk"
	/** Signed effect on (chosen − runner-up) score. Positive = pushed towards the chosen mode. */
	contribution: number
	note: string
}

export interface Decision {
	taskId: string
	mode: Mode
	modifiers: Modifier[]
	focusConcepts: ConceptId[]
	probeConcepts: ConceptId[]
	estLearningMinutes: number
	deferredMinutes: number
	/** Set when a hard rule decided the mode, not the scores. */
	gate: string | null
	runnerUp: Mode | null
	factors: Factor[]
	reasons: string[]
	counterfactuals: { change: string; wouldBe: Mode }[]
	policyHits: string[]
	scores: Record<Mode, ModeScore>
	learningValue: number
	confidence: "high" | "low"
}
