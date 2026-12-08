import type { TeamRules } from "./rules.js"

export type RiskLevel = "low" | "medium" | "high"

export interface FileStat {
	path: string
	/** Bug-fix commits touching the file within the team's window; undefined = no git history available. */
	bugFixCommits?: number
	/** Whether a test file for it exists; undefined = unknown. */
	hasTests?: boolean
	/** Line coverage from a coverage report, if one exists. */
	coveragePercent?: number
}

export interface RiskInput {
	/** Files the change will touch (relative paths). Empty = not known yet. */
	files: string[]
	labels: string[]
	fileStats: FileStat[]
	/** From the model or the ticket; undefined = unknown. */
	publicApiChange?: boolean
	canRollBack?: boolean
	/** Used only to look for tripwire words when the files are not known. */
	description?: string
}

export interface RiskItem {
	reason: string
	points: number
}

export interface RiskAssessment {
	level: RiskLevel
	/** Points from known signals. */
	total: number
	tripwires: string[]
	points: RiskItem[]
	/** Signals that could not be checked, with the points they would add. */
	unknown: RiskItem[]
	/** True when the unknowns could have changed the level, so it was rounded up one step. */
	roundedUp: boolean
}

const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
/**
 * Case-insensitive substring, so `getAuthToken.ts`, `StripePaymentService.ts` and `oauth.ts` count. (Matching word starts only
 * missed them: after lowercasing, `getauthtoken` does not start with `auth`.) Measured on 12.7k real paths: it caught two OAuth
 * files the old match missed and lost nothing.
 */
const hitsTripwire = (text: string, rules: TeamRules) => {
	const lower = text.toLowerCase()
	return rules.tripwirePaths.find((frag) => lower.includes(frag.toLowerCase()))
}

/** Tripwire reasons for files that were actually changed (not the ones predicted before the task). */
export function editTripwires(files: string[], rules: TeamRules): string[] {
	const out: string[] = []
	for (const f of files) {
		const frag = hitsTripwire(f, rules)
		if (frag) out.push(`${f} is ${frag} code`)
		else if (tokens(f).some((t) => t.startsWith("migration"))) out.push(`${f} is a schema migration`)
	}
	return out
}

function levelFor(points: number, rules: TeamRules): RiskLevel {
	return points >= rules.highRiskAt ? "high" : points >= rules.mediumRiskAt ? "medium" : "low"
}

/** Deterministic risk: tripwires make it high; otherwise points decide; unknowns round up only if they matter. */
export function assessRisk(input: RiskInput, rules: TeamRules): RiskAssessment {
	const tripwires: string[] = []
	for (const f of input.files) {
		const frag = hitsTripwire(f, rules)
		if (frag) tripwires.push(`${f} is ${frag} code`)
	}
	for (const l of input.labels) if (rules.tripwireLabels.includes(l.toLowerCase())) tripwires.push(`ticket label "${l}"`)
	if (!input.files.length && input.description) {
		const frag = hitsTripwire(input.description, rules)
		if (frag) tripwires.push(`the task mentions ${frag} (files not known yet)`)
	}

	const points: RiskItem[] = []
	const unknown: RiskItem[] = []
	const rp = rules.riskPoints

	if (input.publicApiChange === true) points.push({ reason: "changes a public API", points: rp.publicApi })
	else if (input.publicApiChange === undefined) unknown.push({ reason: "public API change not known", points: rp.publicApi })

	const stats = input.files.map((f) => input.fileStats.find((s) => s.path === f))
	const buggy = stats.filter((s) => (s?.bugFixCommits ?? 0) >= rules.buggyFileFixes)
	if (buggy.length)
		points.push({
			reason: `buggy file: ${buggy.map((s) => `${s!.path} (${s!.bugFixCommits} fixes in ${rules.buggyFileWindowDays} days)`).join(", ")}`,
			points: rp.buggyFile,
		})
	else if (!input.files.length || stats.some((s) => s?.bugFixCommits === undefined))
		unknown.push({ reason: "bug history not known", points: rp.buggyFile })

	const lowCov = stats.filter(
		(s) => s && (s.coveragePercent !== undefined ? s.coveragePercent < rules.lowCoveragePercent : s.hasTests === false),
	)
	if (lowCov.length)
		points.push({
			reason: `low test coverage: ${lowCov.map((s) => (s!.coveragePercent !== undefined ? `${s!.path} (${s!.coveragePercent}%)` : `${s!.path} (no tests)`)).join(", ")}`,
			points: rp.lowCoverage,
		})
	else if (!input.files.length || stats.some((s) => s?.coveragePercent === undefined && s?.hasTests === undefined))
		unknown.push({ reason: "test coverage not known", points: rp.lowCoverage })

	const migration = input.files.some((f) => tokens(f).some((t) => t.startsWith("migration")))
	if (input.canRollBack === false || (migration && input.canRollBack !== true))
		points.push({ reason: migration ? "schema migration: no easy rollback" : "no rollback plan", points: rp.noRollback })
	else if (input.canRollBack === undefined) unknown.push({ reason: "rollback not known", points: rp.noRollback })

	const total = points.reduce((s, p) => s + p.points, 0)
	if (tripwires.length) return { level: "high", total, tripwires, points, unknown, roundedUp: false }

	const known = levelFor(total, rules)
	const worst = levelFor(total + unknown.reduce((s, p) => s + p.points, 0), rules)
	const order: RiskLevel[] = ["low", "medium", "high"]
	const roundedUp = order.indexOf(worst) > order.indexOf(known)
	return { level: roundedUp ? order[order.indexOf(known) + 1]! : known, total, tripwires, points, unknown, roundedUp }
}
