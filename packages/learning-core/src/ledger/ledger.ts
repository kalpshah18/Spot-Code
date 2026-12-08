import type { SkillFact } from "../tree.js"
import type { ConceptId, Level } from "../types.js"
import { DEFAULT_LEDGER_POLICY } from "./policy.js"
import {
	PRACTICE_KINDS,
	type ConceptSnapshot,
	type ConceptState,
	type LedgerEvent,
	type LedgerPolicy,
	type LedgerState,
} from "./types.js"

export const DAY_MS = 24 * 60 * 60 * 1000

export function emptyLedger(): LedgerState {
	return { concepts: {}, seen: new Set() }
}

/** The observed outcome (0..1) of an event and how much it should count. null = carries no skill evidence. */
export function observation(e: LedgerEvent, p: LedgerPolicy): { y: number; w: number } | null {
	switch (e.kind) {
		case "delegated":
			return null
		case "prediction":
			return { y: e.correct ? 1 : 0, w: p.weights.prediction }
		case "check_question":
			return { y: e.correct ? 1 : 0, w: p.weights.check_question }
		case "probe":
			return { y: e.correct ? 1 : 0, w: p.weights.probe }
		case "explain_back":
			return { y: e.score, w: p.weights.explain_back }
		case "own_code_tests":
			// Failing tests on one's own code is weak negative evidence: learners often fail first and then fix.
			return { y: e.passed ? 1 : 0.25, w: p.weights.own_code_tests }
		case "hint":
			// Solved without hints = 1; every rung used lowers it; giving up = 0.
			return { y: e.solved ? 1 - e.rungsUsed / (e.maxRungs + 1) : 0, w: p.weights.hint }
	}
}

export function validateEvent(e: LedgerEvent): void {
	if (!e.id) throw new RangeError("event.id is required")
	if (!e.concept) throw new RangeError(`event ${e.id}: concept is required`)
	if (!Number.isFinite(e.at)) throw new RangeError(`event ${e.id}: at must be a finite timestamp`)
	if (e.kind === "explain_back" && !(e.score >= 0 && e.score <= 1))
		throw new RangeError(`event ${e.id}: score must be in [0, 1]`)
	if (e.kind === "hint" && !(Number.isInteger(e.maxRungs) && e.maxRungs >= 1 && Number.isInteger(e.rungsUsed) && e.rungsUsed >= 0 && e.rungsUsed <= e.maxRungs))
		throw new RangeError(`event ${e.id}: need integers 0 <= rungsUsed <= maxRungs, maxRungs >= 1`)
}

function prior(p: LedgerPolicy) {
	return { a0: p.priorMastery * p.priorStrength, b0: (1 - p.priorMastery) * p.priorStrength }
}

function freshConcept(concept: ConceptId, p: LedgerPolicy): ConceptState {
	const { a0, b0 } = prior(p)
	return {
		concept,
		alpha: a0,
		beta: b0,
		stabilityDays: p.initialStabilityDays,
		updatedAt: null,
		delegationStreak: 0,
		observations: 0,
		lastProbeAt: null,
	}
}

/** Fraction of evidence still retained at `now`: 2^(−days / stability). 1 if there is no evidence yet. */
export function retention(c: ConceptState, now: number): number {
	if (c.updatedAt === null) return 1
	const days = Math.max(0, (now - c.updatedAt) / DAY_MS)
	return Math.pow(2, -days / c.stabilityDays)
}

/** Pseudo-counts as of `now`: the evidence above the prior fades exponentially. */
export function decayedCounts(c: ConceptState, now: number, p: LedgerPolicy): { alpha: number; beta: number } {
	const r = retention(c, now)
	const { a0, b0 } = prior(p)
	return { alpha: a0 + (c.alpha - a0) * r, beta: b0 + (c.beta - b0) * r }
}

/** Mutates `state`. Events must be applied in time order per concept; replay() sorts them. */
function applyInPlace(state: LedgerState, e: LedgerEvent, p: LedgerPolicy): void {
	validateEvent(e)
	if (state.seen.has(e.id)) return
	const prev = state.concepts[e.concept] ?? freshConcept(e.concept, p)
	if (prev.updatedAt !== null && e.at < prev.updatedAt)
		throw new RangeError(`event ${e.id} is older than the last event for '${e.concept}'; replay the log in time order`)

	const c: ConceptState = { ...prev }
	const obs = observation(e, p)
	if (obs === null) {
		c.delegationStreak += 1
		c.lastMode = e.mode ?? "DO"
	} else {
		const { alpha, beta } = decayedCounts(prev, e.at, p)
		if (prev.updatedAt !== null) {
			const gapDays = (e.at - prev.updatedAt) / DAY_MS
			c.stabilityDays =
				obs.y >= p.successThreshold
					? // Succeeding after a longer gap is stronger proof of durable memory.
						Math.min(p.maxStabilityDays, prev.stabilityDays * (1 + p.stabilityGrowth * Math.min(1, gapDays / prev.stabilityDays)))
					: Math.max(p.minStabilityDays, prev.stabilityDays * p.lapseFactor)
		}
		c.alpha = alpha + obs.w * obs.y
		c.beta = beta + obs.w * (1 - obs.y)
		c.updatedAt = e.at
		c.observations += 1
		if (PRACTICE_KINDS.has(e.kind)) c.delegationStreak = 0
		if (e.kind === "probe") c.lastProbeAt = e.at
		if (e.mode) c.lastMode = e.mode
	}
	state.concepts[e.concept] = c
	state.seen.add(e.id)
}

/** Pure: returns a new state with the event applied. Re-applying an event id is a no-op. */
export function applyEvent(state: LedgerState, e: LedgerEvent, p: LedgerPolicy = DEFAULT_LEDGER_POLICY): LedgerState {
	const next: LedgerState = { concepts: { ...state.concepts }, seen: new Set(state.seen) }
	applyInPlace(next, e, p)
	return next
}

/** Rebuild state from a log. Order-independent: events are sorted by time, then id. */
export function replay(events: readonly LedgerEvent[], p: LedgerPolicy = DEFAULT_LEDGER_POLICY): LedgerState {
	const state = emptyLedger()
	for (const e of sortEvents(events)) applyInPlace(state, e, p)
	return state
}

export function sortEvents(events: readonly LedgerEvent[]): LedgerEvent[] {
	return [...events].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function snapshot(
	state: LedgerState,
	concept: ConceptId,
	now: number,
	p: LedgerPolicy = DEFAULT_LEDGER_POLICY,
): ConceptSnapshot | undefined {
	const c = state.concepts[concept]
	if (!c) return undefined
	const { alpha, beta } = decayedCounts(c, now, p)
	return {
		concept,
		mastery: alpha / (alpha + beta),
		evidence: Math.max(0, alpha + beta - p.priorStrength),
		delegationStreak: c.delegationStreak,
		retention: retention(c, now),
		stabilityDays: c.stabilityDays,
		observations: c.observations,
		...(c.lastProbeAt !== null ? { daysSinceProbe: Math.max(0, (now - c.lastProbeAt) / DAY_MS) } : {}),
		lastMode: c.lastMode,
	}
}

/**
 * Skill facts for the decision tree. A skill with no evidence from the engineer has no score (the tree quizzes first).
 * Scores fade from the engineer's last practice only: tasks the AI did ("delegated") never refresh them.
 */
export function skillFacts(
	state: LedgerState,
	tags: readonly { skill: ConceptId; central: boolean }[],
	now: number,
	p: LedgerPolicy = DEFAULT_LEDGER_POLICY,
): { skills: SkillFact[]; previousLevel?: Level } {
	const skills: SkillFact[] = tags.map(({ skill, central }) => {
		const s = snapshot(state, skill, now, p)
		return {
			skill,
			central,
			...(s && s.observations > 0 ? { score: s.mastery } : {}),
			...(s?.daysSinceProbe !== undefined ? { daysSinceQuiz: s.daysSinceProbe } : {}),
		}
	})
	const centralTags = tags.filter((t) => t.central)
	const lowest = [...(centralTags.length ? centralTags : tags)]
		.map((t) => ({ t, score: skills.find((k) => k.skill === t.skill)?.score ?? p.priorMastery }))
		.sort((a, b) => a.score - b.score || a.t.skill.localeCompare(b.t.skill))[0]
	const previousLevel = lowest ? state.concepts[lowest.t.skill]?.lastMode : undefined
	return previousLevel ? { skills, previousLevel } : { skills }
}

/** Concepts the engineer once knew whose evidence has faded enough to check again, most faded first. */
export function dueReprobes(
	state: LedgerState,
	now: number,
	p: LedgerPolicy = DEFAULT_LEDGER_POLICY,
): { concept: ConceptId; retention: number; masteryBeforeFading: number }[] {
	return Object.values(state.concepts)
		.filter((c) => c.observations > 0)
		.map((c) => ({ concept: c.concept, retention: retention(c, now), masteryBeforeFading: c.alpha / (c.alpha + c.beta) }))
		.filter((d) => d.retention < p.reprobeRetention && d.masteryBeforeFading >= p.reprobeMinMastery)
		.sort((a, b) => a.retention - b.retention || a.concept.localeCompare(b.concept))
}

/** Mastery of one concept after each of its events: the data behind a "proof of growth" chart. */
export function timeline(
	events: readonly LedgerEvent[],
	concept: ConceptId,
	p: LedgerPolicy = DEFAULT_LEDGER_POLICY,
): { at: number; eventId: string; kind: LedgerEvent["kind"]; mastery: number; evidence: number; delegationStreak: number }[] {
	const state = emptyLedger()
	const out = []
	for (const e of sortEvents(events)) {
		applyInPlace(state, e, p)
		if (e.concept !== concept) continue
		const s = snapshot(state, concept, e.at, p)!
		out.push({ at: e.at, eventId: e.id, kind: e.kind, mastery: s.mastery, evidence: s.evidence, delegationStreak: s.delegationStreak })
	}
	return out
}
