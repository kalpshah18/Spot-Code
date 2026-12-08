import { DEFAULT_POLICY } from "../policy.js"
import type { LedgerPolicy } from "./types.js"

export const DEFAULT_LEDGER_POLICY: LedgerPolicy = {
	priorMastery: DEFAULT_POLICY.priorMastery,
	priorStrength: 2,
	initialStabilityDays: 7,
	minStabilityDays: 1,
	maxStabilityDays: 180,
	stabilityGrowth: 1,
	lapseFactor: 0.5,
	successThreshold: 0.7,
	reprobeRetention: 0.6,
	reprobeMinMastery: 0.5,
	// How much one observation of each kind should move the estimate. Predictions are easy to guess; probes,
	// hint-ladder outcomes and graded explanations are the strongest signals.
	weights: {
		prediction: 0.5,
		hint: 1,
		check_question: 0.7,
		explain_back: 1,
		own_code_tests: 0.8,
		probe: 1,
	},
}

export function validateLedgerPolicy(p: LedgerPolicy): void {
	const unit = (k: string, v: number) => {
		if (!(v >= 0 && v <= 1)) throw new RangeError(`ledgerPolicy.${k} must be in [0, 1] (got ${v})`)
	}
	unit("priorMastery", p.priorMastery)
	unit("successThreshold", p.successThreshold)
	unit("reprobeRetention", p.reprobeRetention)
	unit("reprobeMinMastery", p.reprobeMinMastery)
	unit("lapseFactor", p.lapseFactor)
	if (!(p.priorStrength > 0)) throw new RangeError("ledgerPolicy.priorStrength must be > 0")
	if (
		!(
			p.minStabilityDays > 0 &&
			p.minStabilityDays <= p.initialStabilityDays &&
			p.initialStabilityDays <= p.maxStabilityDays
		)
	)
		throw new RangeError("ledgerPolicy stability days must satisfy 0 < min <= initial <= max")
	if (!(p.stabilityGrowth >= 0)) throw new RangeError("ledgerPolicy.stabilityGrowth must be >= 0")
	for (const [k, w] of Object.entries(p.weights))
		if (!(w >= 0)) throw new RangeError(`ledgerPolicy.weights.${k} must be >= 0`)
}
