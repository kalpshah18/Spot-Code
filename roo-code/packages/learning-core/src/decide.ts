import { DEFAULT_POLICY } from "./policy.js"
import { bestMode, evaluate, type Evaluation } from "./scoring.js"
import { explain, fmtHours } from "./explain.js"
import type { ConceptId, Decision, DecisionInput, ForceRule, Mode, Modifier, Policy } from "./types.js"

/** Outcome of the gated choice, before probing and counterfactuals. */
export interface Choice {
	mode: Mode
	modifiers: Set<Modifier>
	gate: string | null
	policyHits: string[]
	runnerUp: Mode | null
	hysteresisApplied: boolean
	evaluation: Evaluation
}

export function validateInput(input: DecisionInput): void {
	const unit = (name: string, v: number) => {
		if (!Number.isFinite(v) || v < 0 || v > 1) throw new RangeError(`${name} must be in [0, 1] (got ${v})`)
	}
	unit("risk", input.risk)
	unit("familiarity", input.familiarity)
	for (const c of input.concepts) {
		unit(`concepts[${c.concept}].weight`, c.weight)
		unit(`concepts[${c.concept}].teamRelevance`, c.teamRelevance)
	}
	for (const [id, s] of Object.entries(input.skills)) {
		unit(`skills[${id}].mastery`, s.mastery)
		if (!(s.evidence >= 0) || !(s.delegationStreak >= 0)) throw new RangeError(`skills[${id}] counts must be >= 0`)
		if (s.daysSinceProbe !== undefined && !(s.daysSinceProbe >= 0))
			throw new RangeError(`skills[${id}].daysSinceProbe must be >= 0`)
	}
	if (!Number.isFinite(input.budget.remainingMinutes)) throw new RangeError("budget.remainingMinutes must be finite")
	if (input.deadline) {
		const { hoursUntilDue, estimatedWorkHours } = input.deadline
		if (!Number.isFinite(hoursUntilDue) || !Number.isFinite(estimatedWorkHours) || estimatedWorkHours < 0)
			throw new RangeError("deadline hours must be finite and estimatedWorkHours >= 0")
	}
}

/** Hard rules first, then the best score. Pure. */
export function choose(input: DecisionInput, policy: Policy): Choice {
	const ev = evaluate(input, policy)
	const modifiers = new Set<Modifier>()
	const matched: ForceRule[] = policy.forceRules.filter((r) => input.riskTags.includes(r.tag))
	const policyHits = matched.map((r) => `${r.tag}: ${r.reason}`)
	for (const r of matched) for (const m of r.addModifiers ?? []) modifiers.add(m)

	let mode: Mode
	let gate: string | null = null
	let hysteresisApplied = false

	const forced = matched.find((r) => r.mode !== undefined)
	if (forced?.mode) {
		mode = forced.mode
		gate = `Team policy (${forced.tag}): ${forced.reason}`
	} else if (ev.slackHours < policy.criticalSlackHours) {
		mode = "DO"
		gate = `Deadline is critical: ${fmtHours(ev.slackHours)} of slack, below the ${policy.criticalSlackHours}h threshold`
	} else {
		// DO costs 0 minutes and the budget is never negative, so DO is always feasible.
		mode = bestMode(ev.scores) ?? "DO"
		const prev = input.previousMode
		if (
			prev &&
			prev !== mode &&
			ev.scores[prev].feasible &&
			ev.scores[mode].total - ev.scores[prev].total < policy.hysteresisMargin
		) {
			mode = prev
			hysteresisApplied = true
		}
	}

	if (mode === "TEACH") modifiers.add("PREDICT_FIRST")
	if (mode === "DO" && ev.learningValue >= policy.debriefValueThreshold && ev.conceptValues.some((c) => c.value > 0))
		modifiers.add("DEBRIEF_QUEUED")
	// Invariant: risky work by someone without the skill is never approved without understanding it.
	if (input.risk >= policy.highRisk && ev.meanMastery < policy.lowSkill && mode !== "TEACH")
		modifiers.add("EXPLAIN_BACK_REQUIRED")

	return { mode, modifiers, gate, policyHits, runnerUp: bestMode(ev.scores, mode), hysteresisApplied, evaluation: ev }
}

/** Concepts whose skill estimate is too thin to trust and that were not probed recently. */
function uncertainConcepts(input: DecisionInput, policy: Policy): ConceptId[] {
	return input.concepts
		.map((c) => c.concept)
		.filter((id) => {
			const s = input.skills[id]
			if ((s?.evidence ?? 0) >= policy.probeEvidenceThreshold) return false
			return !(s?.daysSinceProbe !== undefined && s.daysSinceProbe < policy.probeCooldownDays)
		})
}

function withMastery(input: DecisionInput, ids: ConceptId[], mastery: number): DecisionInput {
	const skills = { ...input.skills }
	for (const id of ids) {
		const prev = skills[id]
		skills[id] = prev ? { ...prev, mastery } : { mastery, evidence: 0, delegationStreak: 0 }
	}
	return { ...input, skills }
}

/**
 * Decide how to handle one task. Deterministic: the same input and policy always give the same decision.
 * Throws RangeError on invalid input; callers should catch and fall back to asking the engineer.
 */
export function decide(input: DecisionInput, policy: Policy = DEFAULT_POLICY): Decision {
	validateInput(input)
	const choice = choose(input, policy)
	const ev = choice.evaluation

	// Probe only when the uncertainty actually matters: would a weak vs strong engineer get a different mode?
	let probeConcepts: ConceptId[] = []
	if (choice.gate === null) {
		const uncertain = uncertainConcepts(input, policy)
		if (uncertain.length > 0) {
			const low = choose(withMastery(input, uncertain, policy.probeLow), policy).mode
			const high = choose(withMastery(input, uncertain, policy.probeHigh), policy).mode
			if (low !== high) {
				choice.modifiers.add("PROBE_FIRST")
				probeConcepts = uncertain
			}
		}
	}

	const focusConcepts = ev.conceptValues
		.filter((c) => c.value > 0)
		.sort((a, b) => b.value - a.value || a.concept.localeCompare(b.concept))
		.slice(0, policy.maxFocusConcepts)
		.map((c) => c.concept)

	const modifiers = [...choice.modifiers].sort()
	const estLearningMinutes =
		ev.scores[choice.mode].minutes +
		(choice.modifiers.has("EXPLAIN_BACK_REQUIRED") ? policy.minutes.explainBack : 0)
	const deferredMinutes = choice.modifiers.has("DEBRIEF_QUEUED")
		? policy.minutes.debriefPerConcept * focusConcepts.length
		: 0

	const counterfactuals = computeCounterfactuals(input, policy, choice.mode)
	const { factors, reasons } = explain(input, policy, choice, focusConcepts)

	return {
		taskId: input.taskId,
		mode: choice.mode,
		modifiers,
		focusConcepts,
		probeConcepts,
		estLearningMinutes: round1(estLearningMinutes),
		deferredMinutes,
		gate: choice.gate,
		runnerUp: choice.runnerUp,
		factors,
		reasons,
		counterfactuals,
		policyHits: choice.policyHits,
		scores: ev.scores,
		learningValue: ev.learningValue,
		confidence:
			input.deadline === null ||
			probeConcepts.length > 0 ||
			Object.values(input.provenance).some((p) => p === "fallback")
				? "low"
				: "high",
	}
}

/** Re-run the choice with one input changed, and report the changes that would flip the mode. */
export function computeCounterfactuals(
	input: DecisionInput,
	policy: Policy,
	actual: Mode,
): { change: string; wouldBe: Mode }[] {
	const work = input.deadline?.estimatedWorkHours ?? 0
	const variants: [string, DecisionInput][] = [
		[
			"if the deadline were 3+ days away",
			{ ...input, deadline: { hoursUntilDue: work + 72, estimatedWorkHours: work } },
		],
		[
			"if it were due in under 2 hours",
			{ ...input, deadline: { hoursUntilDue: work + 1, estimatedWorkHours: work } },
		],
		["if the learning budget were full", { ...input, budget: { remainingMinutes: policy.weeklyLearningMinutes } }],
		["if the learning budget were empty", { ...input, budget: { remainingMinutes: 0 } }],
		["if the change were low-risk", { ...input, risk: 0, riskTags: [] }],
		[
			"if your skill on these concepts were 0.3 higher",
			{
				...input,
				skills: Object.fromEntries(
					input.concepts.map((c) => {
						const s = input.skills[c.concept] ?? {
							mastery: policy.priorMastery,
							evidence: 0,
							delegationStreak: 0,
						}
						return [c.concept, { ...s, mastery: Math.min(1, s.mastery + 0.3) }]
					}),
				),
			},
		],
		["if you already knew this part of the codebase", { ...input, familiarity: 1 }],
	]
	const out: { change: string; wouldBe: Mode }[] = []
	for (const [change, variant] of variants) {
		const mode = choose(variant, policy).mode
		if (mode !== actual) out.push({ change, wouldBe: mode })
	}
	return out
}

function round1(x: number): number {
	return Math.round(x * 10) / 10
}
