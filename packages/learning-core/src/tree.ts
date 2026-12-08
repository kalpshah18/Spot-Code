// The routing tree: Teach, Partial or Do for one task. Plain code: the same facts always give the same decision.
import type { RiskAssessment } from "./risk.js"
import { skillLabel, type TeamRules } from "./rules.js"
import type { Level, SkillId } from "./types.js"

export type Extra =
	/** Ask a short quiz on quizSkill first, record the answer, then decide again. */
	| "QUIZ_FIRST"
	/** A person reviews the change before it merges. */
	| "HUMAN_REVIEW"
	/** The engineer explains the change before approving it. */
	| "EXPLAIN_BACK"
	/** A short learning card afterwards, on cardSkills. */
	| "LEARNING_CARD"
	/** Medium risk: add tests for the change. */
	| "ADD_TESTS"
	/** Medium risk: the AI reviews the change too. */
	| "AI_REVIEW"

export interface SkillFact {
	skill: SkillId
	/** Central to this task (decides the level) or minor (gets a learning card instead). */
	central: boolean
	/** 0..1 from recorded evidence; undefined = no data. */
	score?: number
	daysSinceQuiz?: number
}

export interface TreeInput {
	taskId: string
	skills: SkillFact[]
	/** Hours if the AI does it. */
	aiHours: number
	/** Usable working hours before the deadline; null = no deadline. */
	usableHours: number | null
	budgetHoursLeft: number
	/** How much longer learning takes this engineer than typical (1 = typical). */
	pace?: number
	risk: RiskAssessment
	/** Level used last time on the deciding skill (for the margin around cut-offs). */
	previousLevel?: Level
}

export interface TreeStep {
	question: string
	answer: "yes" | "no" | "-"
	detail: string
}

export interface TreeDecision {
	taskId: string
	level: Level
	extras: Extra[]
	/** One line for the engineer. */
	reason: string
	/** Which rule decided: "1-high-risk-mastered", "1-high-risk", "2-mastered", "3-pick", "4-step-down". */
	rule: string
	steps: TreeStep[]
	decidingSkill: SkillId
	decidingScore: number
	scoreKnown: boolean
	quizSkill?: SkillId
	cardSkills: SkillId[]
	hours: { ai: number; total: number; extraLearning: number; usable: number | null; budgetLeft: number }
	risk: RiskAssessment
	counterfactuals: { change: string; wouldBe: Level }[]
}

const r2 = (x: number) => Math.round(x * 100) / 100
const h1 = (x: number) => `${Math.round(x * 10) / 10}h`

/** Total hours and extra learning hours if the engineer works at this level. */
export function levelHours(level: Level, score: number, aiHours: number, rules: TeamRules, pace = 1) {
	const s = Math.min(1, Math.max(0, score))
	const factor =
		level === "TEACH"
			? 1 + (rules.teachMaxMultiplier - 1) * (1 - s)
			: level === "PARTIAL"
				? 1 + (rules.partialMaxMultiplier - 1) * (1 - s)
				: 1
	const extra = aiHours * (factor - 1) * pace
	return { total: aiHours + extra, extra }
}

export function validateTreeInput(input: TreeInput): void {
	if (!input.skills.length) throw new RangeError("a task needs at least one skill")
	for (const s of input.skills)
		if (s.score !== undefined && !(s.score >= 0 && s.score <= 1)) throw new RangeError(`score for ${s.skill} must be in [0, 1]`)
	if (!(input.aiHours > 0) || !Number.isFinite(input.aiHours)) throw new RangeError("aiHours must be > 0")
	if (input.usableHours !== null && !(input.usableHours >= 0)) throw new RangeError("usableHours must be >= 0 or null")
	if (!(input.budgetHoursLeft >= 0)) throw new RangeError("budgetHoursLeft must be >= 0")
	if (input.pace !== undefined && !(input.pace > 0)) throw new RangeError("pace must be > 0")
}

/** Cut-offs shifted by the margin towards the level used last time, so small score changes don't flip the level. */
function cutoffs(rules: TeamRules, previous: Level | undefined) {
	const h = rules.hysteresis
	return {
		mastered: rules.masteredAt + (previous === undefined ? 0 : previous === "DO" ? -h : h),
		teach: rules.teachBelow + (previous === undefined ? 0 : previous === "TEACH" ? h : -h),
	}
}

function core(input: TreeInput, rules: TeamRules): Omit<TreeDecision, "counterfactuals"> {
	validateTreeInput(input)
	const pace = input.pace ?? 1
	const central = input.skills.some((s) => s.central) ? input.skills.filter((s) => s.central) : input.skills
	const scoreOf = (s: SkillFact) => s.score ?? rules.unknownScore
	const deciding = [...central].sort((a, b) => scoreOf(a) - scoreOf(b) || a.skill.localeCompare(b.skill))[0]!
	const s = scoreOf(deciding)
	const label = skillLabel(rules, deciding.skill)
	const cut = cutoffs(rules, input.previousLevel)
	const mastered = s >= cut.mastered
	const margin = input.previousLevel ? ` (cut-off moved by the ${rules.hysteresis} margin: last time was ${input.previousLevel})` : ""
	const risk = input.risk
	const steps: TreeStep[] = []
	const extras = new Set<Extra>()
	const fits = (level: Level) => {
		const { total, extra } = levelHours(level, s, input.aiHours, rules, pace)
		const timeOk = input.usableHours === null || total <= input.usableHours
		return { ok: level === "DO" || (timeOk && extra <= input.budgetHoursLeft), total, extra, timeOk }
	}
	const fitDetail = (level: Level) => {
		const f = fits(level)
		return `${level} needs ${h1(f.total)} (${h1(f.extra)} of it learning); usable ${input.usableHours === null ? "no deadline" : h1(input.usableHours)}, budget left ${h1(input.budgetHoursLeft)}`
	}

	// 0. Quiz first when the deciding skill has no data or sits just under mastery, and wasn't quizzed recently.
	const inQuizBand = deciding.score !== undefined && deciding.score >= rules.quizFrom && deciding.score < rules.masteredAt
	const cooledDown = deciding.daysSinceQuiz === undefined || deciding.daysSinceQuiz >= rules.quizCooldownDays
	let quizSkill: SkillId | undefined
	if ((deciding.score === undefined || inQuizBand) && cooledDown) {
		extras.add("QUIZ_FIRST")
		quizSkill = deciding.skill
	}

	let level: Level
	let rule: string
	let reason: string
	const scoreText = deciding.score === undefined ? `no data yet on ${label}` : `${label} at ${r2(s)}`

	// 1. High risk?
	const riskWhy = risk.tripwires.length ? `tripwire: ${risk.tripwires[0]}` : `${risk.total} risk point${risk.total === 1 ? "" : "s"}${risk.roundedUp ? ", rounded up" : ""}`
	steps.push({ question: "1. High risk?", answer: risk.level === "high" ? "yes" : "no", detail: risk.level === "high" ? riskWhy : `${risk.level} (${risk.total} point${risk.total === 1 ? "" : "s"})` })
	if (risk.level === "high") {
		extras.add("HUMAN_REVIEW")
		if (mastered) {
			level = "DO"
			rule = "1-high-risk-mastered"
			reason = `High risk (${riskWhy}) and ${label} is mastered (${r2(s)}): the AI does it and a person reviews it.`
		} else {
			// Change 1: risky code is not off limits for learning; the engineer writes the core when there is time.
			const f = fits("PARTIAL")
			steps.push({ question: "4. Partial fits the deadline and budget?", answer: f.ok ? "yes" : "no", detail: fitDetail("PARTIAL") })
			extras.add("EXPLAIN_BACK")
			if (f.ok) {
				level = "PARTIAL"
				rule = "1-high-risk"
				reason = `High risk (${riskWhy}) and ${scoreText}: the AI writes the skeleton, you write the core, a person reviews it, and you explain it back.`
			} else {
				level = "DO"
				rule = "1-high-risk"
				extras.add("LEARNING_CARD")
				const pf = fits("PARTIAL")
				const short = pf.timeOk ? `${h1(pf.extra)} of learning needed, ${h1(input.budgetHoursLeft)} of budget left` : `Partial needs ${h1(pf.total)}, ${h1(input.usableHours ?? 0)} usable`
				reason = `High risk (${riskWhy}) and no time for you to write the core (${short}): the AI does it, a person reviews it, you explain it back, and a learning card follows.`
			}
		}
	} else if (mastered) {
		// 2. Skill already mastered?
		steps.push({ question: "2. Skill already mastered?", answer: "yes", detail: `${label} ${r2(s)} >= ${r2(cut.mastered)}${margin}` })
		level = "DO"
		rule = "2-mastered"
		reason = `${label} is mastered (${r2(s)}): the AI writes it and gives you a short summary.`
	} else {
		steps.push({
			question: "2. Skill already mastered?",
			answer: "no",
			detail: `${deciding.score === undefined ? `no data (assumed ${r2(s)})` : r2(s)} < ${r2(cut.mastered)}${margin}`,
		})
		// 3. Pick the level with the most learning.
		level = s < cut.teach ? "TEACH" : "PARTIAL"
		const picked = level
		steps.push({ question: "3. Level with the most learning", answer: "-", detail: `${picked} (${scoreText}; Teach below ${r2(cut.teach)}${margin})` })
		// 4. Fits the deadline and the budget? Step down until it does (Do always fits).
		while (level !== "DO") {
			const f = fits(level)
			steps.push({ question: `4. ${level} fits the deadline and budget?`, answer: f.ok ? "yes" : "no", detail: fitDetail(level) })
			if (f.ok) break
			level = level === "TEACH" ? "PARTIAL" : "DO"
		}
		if (level === picked) {
			rule = "3-pick"
			const f = fits(level)
			reason =
				level === "TEACH"
					? `${scoreText}: you write it with hints (+${h1(f.extra)} of learning, which fits).`
					: `${scoreText}: the AI writes the skeleton and you write the core (+${h1(f.extra)} of learning, which fits).`
		} else {
			rule = "4-step-down"
			const why = fits(picked).timeOk ? "the learning budget" : "the deadline"
			reason =
				level === "DO"
					? `${scoreText}, but ${why} leaves no room for you to write it: the AI does it and a learning card follows.`
					: `${scoreText}, but ${picked} doesn't fit ${why}: stepped down to Partial, the AI writes the skeleton and you write the core.`
		}
		if (level === "DO") extras.add("LEARNING_CARD")
		if (risk.level === "medium") {
			extras.add("ADD_TESTS")
			extras.add("AI_REVIEW")
		}
	}

	// Change 3: weak minor skills get a learning card instead of deciding the level.
	const cardSkills = input.skills
		.filter((k) => (k.skill === deciding.skill ? level === "DO" && !mastered : !k.central && scoreOf(k) < rules.masteredAt))
		.map((k) => k.skill)
	if (cardSkills.length) extras.add("LEARNING_CARD")

	const f = fits(level)
	const ORDER: Extra[] = ["QUIZ_FIRST", "HUMAN_REVIEW", "EXPLAIN_BACK", "ADD_TESTS", "AI_REVIEW", "LEARNING_CARD"]
	return {
		taskId: input.taskId,
		level,
		extras: ORDER.filter((e) => extras.has(e)),
		reason,
		rule,
		steps,
		decidingSkill: deciding.skill,
		decidingScore: s,
		scoreKnown: deciding.score !== undefined,
		...(quizSkill ? { quizSkill } : {}),
		cardSkills,
		hours: { ai: input.aiHours, total: f.total, extraLearning: f.extra, usable: input.usableHours, budgetLeft: input.budgetHoursLeft },
		risk,
	}
}

/** Decide Teach / Partial / Do for one task, with the rule that fired, the full trace, and what would change it. */
export function decideTree(input: TreeInput, rules: TeamRules): TreeDecision {
	const d = core(input, rules)
	const variants: [string, TreeInput][] = [
		["if there were no deadline", { ...input, usableHours: null }],
		["if it were due within 2 working hours", { ...input, usableHours: 2 * rules.usableFraction }],
		["if the learning budget were empty", { ...input, budgetHoursLeft: 0 }],
		["if the change were low-risk", { ...input, risk: { ...input.risk, level: "low", tripwires: [], roundedUp: false } }],
		[
			"if your score were 0.3 higher",
			{ ...input, skills: input.skills.map((k) => ({ ...k, score: Math.min(1, (k.score ?? rules.unknownScore) + 0.3) })) },
		],
		[
			"if your score were 0.3 lower",
			{ ...input, skills: input.skills.map((k) => ({ ...k, score: Math.max(0, (k.score ?? rules.unknownScore) - 0.3) })) },
		],
	]
	const counterfactuals: { change: string; wouldBe: Level }[] = []
	for (const [change, v] of variants) {
		const level = core(v, rules).level
		if (level !== d.level) counterfactuals.push({ change, wouldBe: level })
	}
	return { ...d, counterfactuals }
}

