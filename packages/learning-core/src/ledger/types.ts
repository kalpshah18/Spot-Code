import type { ConceptId, Level } from "../types.js"

/**
 * Something the engineer was observed doing. The ledger is a log of these; every skill number is derived from it.
 * `at` is epoch milliseconds.
 */
export type LedgerEvent =
	| (Base & { kind: "prediction"; correct: boolean })
	| (Base & { kind: "hint"; rungsUsed: number; maxRungs: number; solved: boolean })
	| (Base & { kind: "check_question"; correct: boolean })
	| (Base & { kind: "explain_back"; score: number })
	| (Base & { kind: "own_code_tests"; passed: boolean })
	| (Base & { kind: "probe"; correct: boolean })
	/** The AI did work on this concept for the engineer. No skill evidence; extends the delegation streak. */
	| (Base & { kind: "delegated" })

interface Base {
	id: string
	concept: ConceptId
	at: number
	taskId?: string
	/** Level the task ran at, used to avoid flip-flopping between tasks on the same skill. */
	mode?: Level
}

export type EventKind = LedgerEvent["kind"]

/** A LedgerEvent without its id (Omit applied to each member of the union, so kind-specific fields survive). */
export type NewLedgerEvent = LedgerEvent extends infer E ? (E extends LedgerEvent ? Omit<E, "id"> : never) : never

/** Kinds where the engineer did the work themselves; these reset the delegation streak. */
export const PRACTICE_KINDS: ReadonlySet<EventKind> = new Set(["prediction", "hint", "own_code_tests"])

export interface ConceptState {
	concept: ConceptId
	/** Beta-style pseudo-counts for "success" and "failure", including the prior, as of `updatedAt`. */
	alpha: number
	beta: number
	/** Days until half of the evidence has faded. */
	stabilityDays: number
	/** Time of the last event that carried skill evidence, or null if there has been none. */
	updatedAt: number | null
	delegationStreak: number
	/** Number of events that carried skill evidence. */
	observations: number
	/** Time of the last probe, so the engine does not quiz the same concept again too soon. */
	lastProbeAt: number | null
	lastMode?: Level
}

export interface LedgerState {
	concepts: Record<ConceptId, ConceptState>
	/** Ids of events already applied, so replaying a log twice cannot double-count. */
	seen: Set<string>
}

export interface LedgerPolicy {
	priorMastery: number
	/** Weight of the prior, in pseudo-observations. Low = early events move the estimate quickly. */
	priorStrength: number
	initialStabilityDays: number
	minStabilityDays: number
	maxStabilityDays: number
	/** On a success after a full half-life gap, stability is multiplied by (1 + stabilityGrowth). */
	stabilityGrowth: number
	/** On a failure, stability is multiplied by this. */
	lapseFactor: number
	/** Observations at or above this count as a success for stability. */
	successThreshold: number
	/** A concept the engineer once knew is due for a re-probe when retention falls below this. */
	reprobeRetention: number
	/** Only concepts whose undecayed mastery reached this are re-probed (otherwise teaching handles them). */
	reprobeMinMastery: number
	weights: Record<Exclude<EventKind, "delegated">, number>
}

/** What the engine needs for one concept, plus the numbers behind it for display. */
export interface ConceptSnapshot {
	concept: ConceptId
	mastery: number
	evidence: number
	delegationStreak: number
	retention: number
	stabilityDays: number
	observations: number
	daysSinceProbe?: number
	lastMode?: Level
}
