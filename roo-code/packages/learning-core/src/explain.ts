import type { Choice } from "./decide.js"
import type { ConceptId, DecisionInput, Factor, Policy } from "./types.js"

const r2 = (x: number) => Math.round(x * 100) / 100

export function fmtHours(h: number): string {
	if (h < 0) return `${fmtHours(-h)} overdue`
	return h < 1 ? `${Math.round(h * 60)} min` : `${Math.round(h * 10) / 10}h`
}

/**
 * Explanations are derived from the same numbers that made the decision, never written separately.
 * Factors decompose (chosen − runner-up) score into its terms.
 */
export function explain(
	input: DecisionInput,
	policy: Policy,
	choice: Choice,
	focusConcepts: ConceptId[],
): { factors: Factor[]; reasons: string[] } {
	const ev = choice.evaluation
	const s = ev.scores
	const chosen = s[choice.mode]
	const other = choice.runnerUp ? s[choice.runnerUp] : null

	const top = ev.conceptValues.find((c) => c.concept === focusConcepts[0])
	const topNote = top
		? `'${top.concept}': mastery ${r2(top.skill.mastery)}${top.known ? ` (evidence ${top.skill.evidence.toFixed(1)})` : " (no data yet)"}, team relevance ${r2(top.teamRelevance)}${top.skill.delegationStreak > 0 ? `, AI did it the last ${top.skill.delegationStreak} time(s)` : ""}`
		: "no concept with a skill gap"

	const factors: Factor[] = other
		? ([
				{
					name: "learning value",
					contribution: r2(chosen.gain - other.gain),
					note: `Learning value ${r2(ev.learningValue)}; top concept ${topNote}`,
				},
				{
					name: "time",
					contribution: r2(other.timeCost - chosen.timeCost),
					note: `${fmtHours(ev.slackHours)} of slack${input.deadline ? "" : " (deadline unknown, assumed)"}; ${choice.mode} adds ${Math.round(chosen.minutes)} min`,
				},
				{
					name: "budget",
					contribution: r2(other.budgetCost - chosen.budgetCost),
					note: `${Math.max(0, Math.round(input.budget.remainingMinutes))} of ${policy.weeklyLearningMinutes} learning minutes left this week${ev.borrowing ? ` (+${policy.borrowCapMinutes} may be borrowed: high learning value)` : ""}`,
				},
				{
					name: "risk",
					contribution: r2(other.riskCost - chosen.riskCost),
					note: `Risk ${r2(input.risk)}${input.riskTags.length ? ` (${input.riskTags.join(", ")})` : ""} with skill ${r2(ev.meanMastery)}`,
				},
			].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)) as Factor[])
		: []

	const reasons: string[] = []
	if (choice.gate) reasons.push(choice.gate)
	for (const hit of choice.policyHits) {
		// The rule that set the mode is already the gate reason; list only the other matching rules.
		const tag = hit.slice(0, hit.indexOf(":"))
		if (!choice.gate?.startsWith(`Team policy (${tag})`))
			reasons.push(`Team policy (${tag})${hit.slice(tag.length)}`)
	}
	if (!choice.gate && other && choice.runnerUp) {
		// Only name factors that carry real weight: at least a quarter of the largest one.
		const floor = Math.max(0.005, 0.25 * Math.max(...factors.map((f) => Math.abs(f.contribution))))
		const pushes = factors.filter((f) => f.contribution >= floor).slice(0, 2)
		const against = factors.filter((f) => f.contribution <= -floor).slice(0, 1)
		reasons.push(
			`${choice.mode} over ${choice.runnerUp} (score ${r2(chosen.total)} vs ${r2(other.total)})` +
				(pushes.length ? `, mainly ${pushes.map((f) => f.name).join(" and ")}` : "") +
				(against.length ? `, despite ${against[0]!.name}` : ""),
		)
		for (const f of pushes) reasons.push(f.note)
	}
	if (choice.hysteresisApplied)
		reasons.push(`Kept the previous mode (${choice.mode}): the alternative was only marginally better`)
	for (const m of ["TEACH", "GUIDE"] as const) {
		if (!s[m].feasible && m !== choice.mode)
			reasons.push(
				`${m} would need ${Math.round(s[m].minutes)} learning minutes; only ${Math.round(ev.availableMinutes)} available`,
			)
	}
	if (
		choice.modifiers.has("EXPLAIN_BACK_REQUIRED") &&
		input.risk >= policy.highRisk &&
		ev.meanMastery < policy.lowSkill
	)
		reasons.push(
			`High risk (${r2(input.risk)}) with low skill (${r2(ev.meanMastery)}): you explain the change before approving it`,
		)
	if (choice.modifiers.has("DEBRIEF_QUEUED"))
		reasons.push("A short debrief on the focus concepts is queued for later")
	return { factors, reasons }
}
