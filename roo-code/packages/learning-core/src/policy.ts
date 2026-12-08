import type { Policy } from "./types.js"

export const DEFAULT_POLICY: Policy = {
	weeklyLearningMinutes: 120,
	borrowCapMinutes: 15,
	borrowValueThreshold: 0.6,

	criticalSlackHours: 2,
	defaultSlackHours: 24,
	minSlackHours: 0.5,

	timeValuePerHour: 0.6,
	lambdaDeadline: 2,
	budgetScarcityWeight: 0.3,

	gain: { TEACH: 1, GUIDE: 0.6, DO: 0 },
	riskWeight: 0.6,
	riskExposure: { TEACH: 0, GUIDE: 0.4, DO: 1 },

	priorMastery: 0.3,
	familiarityWeight: 0.15,
	atrophy: { streakWeight: 0.15, streakCap: 4 },

	minutes: {
		teachBase: 15,
		teachPerConcept: 8,
		guideBase: 6,
		guidePerConcept: 4,
		unfamiliarityFactor: 0.5,
		explainBack: 3,
		debriefPerConcept: 5,
	},

	highRisk: 0.7,
	lowSkill: 0.4,
	hysteresisMargin: 0.05,
	debriefValueThreshold: 0.25,
	probeEvidenceThreshold: 2,
	probeCooldownDays: 7,
	probeLow: 0.15,
	probeHigh: 0.85,
	maxFocusConcepts: 2,
	forceRules: [],
}

type DeepPartial<T> = {
	[K in keyof T]?: T[K] extends object ? (T[K] extends unknown[] ? T[K] : DeepPartial<T[K]>) : T[K]
}

/** Merge a team's partial policy over the defaults and validate it. Throws on invalid values. */
export function resolvePolicy(partial: DeepPartial<Policy> = {}): Policy {
	const p: Policy = {
		...DEFAULT_POLICY,
		...partial,
		gain: { ...DEFAULT_POLICY.gain, ...partial.gain },
		riskExposure: { ...DEFAULT_POLICY.riskExposure, ...partial.riskExposure },
		atrophy: { ...DEFAULT_POLICY.atrophy, ...partial.atrophy },
		minutes: { ...DEFAULT_POLICY.minutes, ...partial.minutes },
		forceRules: partial.forceRules ?? DEFAULT_POLICY.forceRules,
	} as Policy
	validatePolicy(p)
	return p
}

export function validatePolicy(p: Policy): void {
	const nonNeg = (name: string, v: number) => {
		if (!Number.isFinite(v) || v < 0) throw new RangeError(`policy.${name} must be a finite number >= 0 (got ${v})`)
	}
	const unit = (name: string, v: number) => {
		if (!Number.isFinite(v) || v < 0 || v > 1) throw new RangeError(`policy.${name} must be in [0, 1] (got ${v})`)
	}
	for (const k of [
		"weeklyLearningMinutes",
		"borrowCapMinutes",
		"borrowValueThreshold",
		"criticalSlackHours",
		"defaultSlackHours",
		"timeValuePerHour",
		"lambdaDeadline",
		"budgetScarcityWeight",
		"riskWeight",
		"familiarityWeight",
		"hysteresisMargin",
		"debriefValueThreshold",
		"probeEvidenceThreshold",
		"probeCooldownDays",
		"maxFocusConcepts",
	] as const) {
		nonNeg(k, p[k])
	}
	if (!(p.minSlackHours > 0)) throw new RangeError("policy.minSlackHours must be > 0")
	for (const k of ["priorMastery", "highRisk", "lowSkill", "probeLow", "probeHigh"] as const) unit(k, p[k])
	for (const [k, v] of Object.entries(p.minutes)) nonNeg(`minutes.${k}`, v)
	nonNeg("atrophy.streakWeight", p.atrophy.streakWeight)
	nonNeg("atrophy.streakCap", p.atrophy.streakCap)
	// The gates and the monotonicity guarantees rely on this ordering.
	if (!(p.gain.TEACH >= p.gain.GUIDE && p.gain.GUIDE >= p.gain.DO && p.gain.DO >= 0))
		throw new RangeError("policy.gain must satisfy TEACH >= GUIDE >= DO >= 0")
	if (
		!(
			p.riskExposure.DO >= p.riskExposure.GUIDE &&
			p.riskExposure.GUIDE >= p.riskExposure.TEACH &&
			p.riskExposure.TEACH >= 0
		)
	)
		throw new RangeError("policy.riskExposure must satisfy DO >= GUIDE >= TEACH >= 0")
	if (!(p.minutes.teachBase >= p.minutes.guideBase && p.minutes.teachPerConcept >= p.minutes.guidePerConcept))
		throw new RangeError("policy.minutes: TEACH must take at least as long as GUIDE")
	if (p.probeLow >= p.probeHigh) throw new RangeError("policy.probeLow must be < probeHigh")
}
