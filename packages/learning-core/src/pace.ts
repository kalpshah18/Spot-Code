// Pace: how much longer learning takes this engineer than the typical estimate (1 = typical, 1.5 = half as long again).
// Learned from finished Teach / Partial tasks with an exponential moving average, so one odd task moves it only a little.
import type { TeamRules } from "./rules.js"

export interface PaceState {
	pace: number
	/** Finished tasks that have updated the pace. */
	observations: number
	updatedAt: number | null
}

export const INITIAL_PACE: PaceState = { pace: 1, observations: 0, updatedAt: null }

export interface PaceObservation {
	/** Learning hours the decision estimated at pace 1 (the typical engineer). */
	typicalLearningHours: number
	/** Learning hours the task actually took. */
	actualLearningHours: number
}

export type PaceUpdate =
	| { updated: true; observed: number; before: number; after: number }
	| { updated: false; why: string; before: number }

/**
 * Fold one finished task into the engineer's pace:
 *   observed = actual / typical, then pace = (1 - alpha) * pace + alpha * observed, kept within [paceMin, paceMax].
 * Tasks with too little learning to measure, or far outside any believable ratio (left open overnight, abandoned), are skipped.
 */
export function updatePace(state: PaceState, obs: PaceObservation, now: number, rules: TeamRules): { state: PaceState; update: PaceUpdate } {
	const before = state.pace
	const skip = (why: string) => ({ state, update: { updated: false as const, why, before } })
	if (!(obs.typicalLearningHours >= rules.paceMinLearningHours)) return skip(`less than ${rules.paceMinLearningHours}h of learning estimated`)
	if (!(obs.actualLearningHours >= 0) || !Number.isFinite(obs.actualLearningHours)) return skip("no usable actual learning hours")
	const observed = obs.actualLearningHours / obs.typicalLearningHours
	if (observed < rules.paceMin / 2 || observed > rules.paceMax * 2)
		return skip(`took ${Math.round(observed * 100) / 100}x the estimate, too far off to be a real measure`)
	const raw = (1 - rules.paceAlpha) * before + rules.paceAlpha * observed
	const after = Math.round(Math.min(rules.paceMax, Math.max(rules.paceMin, raw)) * 1000) / 1000
	return {
		state: { pace: after, observations: state.observations + 1, updatedAt: now },
		update: { updated: true, observed: Math.round(observed * 1000) / 1000, before, after },
	}
}
