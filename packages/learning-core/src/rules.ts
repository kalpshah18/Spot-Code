// Team rules: every cut-off, multiplier and list the decision tree uses. A team overrides any of these in
// .spot/rules.json; the defaults follow the routing design (Teach/Partial/Do).

export interface SkillDef {
	id: string
	label: string
}

export interface TeamRules {
	/** Score below this: Teach. */
	teachBelow: number
	/** Score at or above this: mastered, the AI does it. */
	masteredAt: number
	/** Scores from here up to masteredAt get a quick quiz first. */
	quizFrom: number
	/** Margin around the cut-offs that favours the level used last time on the same skill, so noise doesn't flip it. */
	hysteresis: number
	/** Score assumed for a skill with no data, when it cannot be quizzed (quiz cooldown). */
	unknownScore: number
	quizCooldownDays: number
	/** Scores fade towards the starting value with this half-life, counted from the engineer's last practice. */
	skillHalfLifeDays: number

	/** Teach takes up to this times the AI's hours (at score 0), less as the score rises. */
	teachMaxMultiplier: number
	partialMaxMultiplier: number
	/** Fraction of working hours actually usable for the task. */
	usableFraction: number
	workingHoursPerDay: number
	/** 0 = Sunday ... 6 = Saturday. */
	workingDays: number[]
	/** Working day starts at this hour, in the team's time zone. */
	workdayStartHour: number
	/** The team's time zone as minutes east of UTC (e.g. 330 for India). */
	utcOffsetMinutes: number
	/** Learning budget as a percentage of the working week. */
	learningBudgetPercent: number
	/** Size fallbacks for the AI's hours when there is no ticket estimate or model guess. */
	sizeHours: { S: number; M: number; L: number }

	/** Weight of the newest finished task in the engineer's pace (moving average). 0 turns pace learning off. */
	paceAlpha: number
	/** The pace stays within these bounds (1 = typical). */
	paceMin: number
	paceMax: number
	/** Tasks with less estimated learning than this don't update the pace (too small to measure). */
	paceMinLearningHours: number

	/** Path fragments that make a change high-risk on their own. */
	tripwirePaths: string[]
	/** Ticket labels that make a change high-risk on their own. */
	tripwireLabels: string[]
	riskPoints: { publicApi: number; buggyFile: number; lowCoverage: number; noRollback: number }
	mediumRiskAt: number
	highRiskAt: number
	/** A file with at least this many bug-fix commits in the window counts as buggy. */
	buggyFileFixes: number
	buggyFileWindowDays: number
	/** Line coverage below this (percent) counts as low, when a coverage report exists. */
	lowCoveragePercent: number

	/** The team's fixed skill list. Tasks are tagged only with these. */
	skills: SkillDef[]
}

export const DEFAULT_SKILLS: SkillDef[] = [
	{ id: "html-css-layout", label: "HTML & CSS layout" },
	{ id: "javascript-core", label: "JavaScript fundamentals" },
	{ id: "typescript-types", label: "TypeScript types" },
	{ id: "async-promises", label: "Async code & promises" },
	{ id: "react", label: "React components & state" },
	{ id: "http-apis", label: "HTTP APIs & REST" },
	{ id: "auth", label: "Authentication & sessions" },
	{ id: "payments", label: "Payments & money handling" },
	{ id: "sql-queries", label: "SQL queries & joins" },
	{ id: "db-migrations", label: "Database schema & migrations" },
	{ id: "python-core", label: "Python fundamentals" },
	{ id: "testing", label: "Automated testing" },
	{ id: "debugging", label: "Debugging" },
	{ id: "git", label: "Git workflows" },
	{ id: "build-tooling", label: "Build tools & config" },
	{ id: "security", label: "Web security basics" },
	{ id: "performance", label: "Performance" },
	{ id: "general-programming", label: "General programming" },
]

export const DEFAULT_RULES: TeamRules = {
	teachBelow: 0.4,
	masteredAt: 0.75,
	quizFrom: 0.65,
	hysteresis: 0.03,
	unknownScore: 0.3,
	quizCooldownDays: 7,
	skillHalfLifeDays: 90,

	teachMaxMultiplier: 3,
	partialMaxMultiplier: 1.5,
	usableFraction: 0.7,
	workingHoursPerDay: 8,
	workingDays: [1, 2, 3, 4, 5],
	workdayStartHour: 9,
	utcOffsetMinutes: 330,
	learningBudgetPercent: 20,
	sizeHours: { S: 1, M: 3, L: 8 },

	paceAlpha: 0.2,
	paceMin: 0.5,
	paceMax: 2,
	paceMinLearningHours: 0.25,

	tripwirePaths: ["payment", "billing", "checkout", "refund", "invoice", "auth", "login", "session", "password", "security", "crypto", "secret"],
	tripwireLabels: ["security", "incident", "hotfix"],
	riskPoints: { publicApi: 2, buggyFile: 1, lowCoverage: 1, noRollback: 1 },
	mediumRiskAt: 2,
	highRiskAt: 4,
	buggyFileFixes: 2,
	buggyFileWindowDays: 90,
	lowCoveragePercent: 60,

	skills: DEFAULT_SKILLS,
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends unknown[] ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K] }

export function resolveRules(partial: DeepPartial<TeamRules> = {}): TeamRules {
	const r: TeamRules = {
		...DEFAULT_RULES,
		...(partial as Partial<TeamRules>),
		sizeHours: { ...DEFAULT_RULES.sizeHours, ...partial.sizeHours },
		riskPoints: { ...DEFAULT_RULES.riskPoints, ...partial.riskPoints },
	}
	validateRules(r)
	return r
}

export function validateRules(r: TeamRules): void {
	const fail = (m: string) => {
		throw new RangeError(`team rules: ${m}`)
	}
	const unit = (k: keyof TeamRules) => {
		const v = r[k] as number
		if (!(v >= 0 && v <= 1)) fail(`${String(k)} must be in [0, 1] (got ${v})`)
	}
	for (const k of ["teachBelow", "masteredAt", "quizFrom", "unknownScore", "usableFraction"] as const) unit(k)
	if (!(r.teachBelow < r.quizFrom && r.quizFrom <= r.masteredAt)) fail("need teachBelow < quizFrom <= masteredAt")
	if (!(r.hysteresis >= 0 && r.hysteresis < (r.masteredAt - r.teachBelow) / 2)) fail("hysteresis too large for the cut-offs")
	if (!(r.teachMaxMultiplier >= r.partialMaxMultiplier && r.partialMaxMultiplier >= 1)) fail("need teachMaxMultiplier >= partialMaxMultiplier >= 1")
	if (!(r.workingHoursPerDay > 0 && r.workingHoursPerDay <= 24)) fail("workingHoursPerDay must be in (0, 24]")
	if (!r.workingDays.length || r.workingDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) fail("workingDays must be 0..6")
	if (!(r.learningBudgetPercent >= 0 && r.learningBudgetPercent <= 100)) fail("learningBudgetPercent must be 0..100")
	if (!(r.mediumRiskAt > 0 && r.mediumRiskAt < r.highRiskAt)) fail("need 0 < mediumRiskAt < highRiskAt")
	if (!(r.paceAlpha >= 0 && r.paceAlpha <= 1)) fail("paceAlpha must be in [0, 1]")
	if (!(r.paceMin > 0 && r.paceMin <= 1 && r.paceMax >= 1)) fail("need 0 < paceMin <= 1 <= paceMax")
	if (!(r.paceMinLearningHours >= 0)) fail("paceMinLearningHours must be >= 0")
	if (!(r.skillHalfLifeDays > 0 && r.quizCooldownDays >= 0)) fail("skillHalfLifeDays must be > 0, quizCooldownDays >= 0")
	if (!r.skills.length || new Set(r.skills.map((s) => s.id)).size !== r.skills.length) fail("skills must be a non-empty list of unique ids")
	for (const [k, v] of Object.entries(r.riskPoints)) if (!(v >= 0)) fail(`riskPoints.${k} must be >= 0`)
}

export function skillLabel(rules: TeamRules, id: string): string {
	return rules.skills.find((s) => s.id === id)?.label ?? id
}
