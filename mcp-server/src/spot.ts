// What the tools do, independent of MCP: decide a task, record its outcome, show an engineer's profile.
import {
	aiHoursEstimate,
	assessRisk,
	decideTree,
	isoWeekKey,
	ledgerPolicyFromRules,
	replay,
	skillFacts,
	skillLabel,
	snapshot,
	updatePace,
	usableHours,
	weeklyBudgetHours,
	workingHoursBetween,
	DAY_MS,
	type LedgerEvent,
	type TreeDecision,
} from "@spot-code/learning-core"

import { fileStats, isGitRepo, loadRules } from "./repo.js"
import { EngineerStore, type DecisionRecord } from "./store.js"

export interface DecideParams {
	engineer?: string
	repoPath?: string
	task: {
		id?: string
		description: string
		/** Skill ids from the team's list; central = decides the level, minor = learning card only. */
		skills: { skill: string; central?: boolean }[]
		/** ISO date-time, "none", or a number of working hours left. */
		deadline?: string | number
		ticketEstimateHours?: number
		aiHoursGuess?: number
		size?: "S" | "M" | "L"
		labels?: string[]
		files?: string[]
		publicApiChange?: boolean
		canRollBack?: boolean
	}
}

export interface DecideResult {
	decision: TreeDecision
	summary: string
	inputs: {
		engineer: string
		rules: string
		skillsDropped: string[]
		aiHoursSource: string
		deadline: string
		budgetWeekHours: number
		/** The engineer's learning pace used for the hours (1 = typical). */
		pace: number
		gitRepo: boolean
	}
}

const h1 = (x: number) => Math.round(x * 10) / 10

function parseDeadline(deadline: string | number | undefined, now: number, rules: ReturnType<typeof loadRules>["rules"]) {
	if (deadline === undefined || deadline === "none" || deadline === "") return { usable: null as number | null, text: "none" }
	if (typeof deadline === "number" || /^\d+(\.\d+)?$/.test(String(deadline))) {
		const hours = Number(deadline)
		return { usable: hours * rules.usableFraction, text: `${hours} working hours left` }
	}
	const ms = Date.parse(String(deadline))
	if (Number.isNaN(ms)) throw new RangeError(`deadline "${deadline}" is not a date, a number of working hours, or "none"`)
	return { usable: usableHours(now, ms, rules), text: new Date(ms).toISOString() }
}

export function decideTask(params: DecideParams, now = Date.now()): DecideResult {
	const { rules, source } = loadRules(params.repoPath)
	const engineer = params.engineer ?? "me"
	const store = new EngineerStore(engineer)
	const policy = ledgerPolicyFromRules(rules)
	const t = params.task

	// Only skills from the team's list; the model cannot invent new ones.
	const known = new Set(rules.skills.map((s) => s.id))
	const dropped = t.skills.filter((s) => !known.has(s.skill)).map((s) => s.skill)
	let tags = t.skills.filter((s) => known.has(s.skill)).map((s) => ({ skill: s.skill, central: s.central ?? true }))
	if (!tags.length) tags = [{ skill: "general-programming", central: true }]
	tags = tags.filter((s, i) => tags.findIndex((x) => x.skill === s.skill) === i)

	const facts = skillFacts(replay(store.events(), policy), tags, now, policy)
	const files = t.files ?? []
	const risk = assessRisk(
		{
			files,
			labels: t.labels ?? [],
			fileStats: fileStats(params.repoPath, files, rules, now),
			publicApiChange: t.publicApiChange,
			canRollBack: t.canRollBack,
			description: t.description,
		},
		rules,
	)
	const ai = aiHoursEstimate({ ticketEstimateHours: t.ticketEstimateHours, modelGuessHours: t.aiHoursGuess, size: t.size }, rules)
	const deadline = parseDeadline(t.deadline, now, rules)
	const week = isoWeekKey(now, rules)
	const budgetWeek = weeklyBudgetHours(rules)
	const taskId = t.id ?? `task-${now}`
	const pace = store.pace().pace

	const decision = decideTree(
		{
			taskId,
			...facts,
			aiHours: ai.hours,
			usableHours: deadline.usable,
			budgetHoursLeft: Math.max(0, budgetWeek - store.spentHours(week)),
			pace,
			risk,
		},
		rules,
	)
	store.appendDecision({
		at: now,
		taskId,
		description: t.description.slice(0, 300),
		level: decision.level,
		extras: decision.extras,
		reason: decision.reason,
		decidingSkill: decision.decidingSkill,
		centralSkills: tags.filter((s) => s.central).map((s) => s.skill),
		extraLearningHours: decision.level === "DO" ? 0 : decision.hours.extraLearning,
		aiHours: ai.hours,
		pace,
	})

	const summary = [
		`${decision.level}${decision.extras.length ? ` + ${decision.extras.join(", ").toLowerCase().replace(/_/g, " ")}` : ""}: ${decision.reason}`,
		...(decision.quizSkill ? [`Quiz first on ${skillLabel(rules, decision.quizSkill)}, record the answer with spot_record, then call spot_decide again.`] : []),
		...(decision.cardSkills.length ? [`Learning card afterwards: ${decision.cardSkills.map((s) => skillLabel(rules, s)).join(", ")}.`] : []),
	].join("\n")

	return {
		decision,
		summary,
		inputs: {
			engineer,
			rules: source,
			skillsDropped: dropped,
			aiHoursSource: `${ai.hours}h from ${ai.source}`,
			deadline: deadline.text,
			budgetWeekHours: budgetWeek,
			pace,
			gitRepo: isGitRepo(params.repoPath),
		},
	}
}

export interface RecordParams {
	engineer?: string
	repoPath?: string
	taskId?: string
	events: (
		| { kind: "quiz" | "check" | "prediction"; skill: string; correct: boolean }
		| { kind: "explain_back"; skill: string; score: number }
		| { kind: "hint"; skill: string; rungsUsed: number; maxRungs: number; solved: boolean }
		| { kind: "own_code_tests"; skill: string; passed: boolean }
	)[]
	/** True when the task is finished: only then is the learning budget charged (once), and AI-done work recorded. */
	taskCompleted?: boolean
	/** Learning hours actually spent; defaults to the decision's estimate. */
	learningHours?: number
	/** The engineer's explain-back text (stored with the decision, not graded here). */
	explanation?: string
}

/** Record what the engineer showed. Charges the learning budget once per task, when its outcome is recorded. */
export function recordOutcome(params: RecordParams, now = Date.now()) {
	const { rules } = loadRules(params.repoPath)
	const store = new EngineerStore(params.engineer ?? "me")
	const completed = params.taskCompleted === true && params.taskId !== undefined
	const decision = params.taskId
		? completed
			? store.markOutcome(params.taskId, now, params.explanation)
			: store.decisions().filter((d) => d.taskId === params.taskId).at(-1)
		: undefined
	const firstOutcome = completed && decision !== undefined && decision.outcomeRecordedAt === undefined
	let i = 0
	const id = () => `${now}-${++i}-${Math.random().toString(36).slice(2, 8)}`
	const base = { at: now, ...(params.taskId ? { taskId: params.taskId } : {}), ...(decision ? { mode: decision.level } : {}) }
	const events: LedgerEvent[] = params.events.map((e) => {
		const kind = e.kind === "quiz" ? "probe" : e.kind === "check" ? "check_question" : e.kind
		const { skill, kind: _k, ...rest } = e as any
		return { ...base, ...rest, kind, concept: skill, id: id() } as LedgerEvent
	})
	if (firstOutcome && decision!.level === "DO")
		for (const skill of decision!.centralSkills) events.push({ ...base, kind: "delegated", concept: skill, id: id() } as LedgerEvent)
	const charged = firstOutcome ? (params.learningHours ?? decision!.extraLearningHours) : 0
	// Validate everything before writing anything.
	replay([...store.events(), ...events], ledgerPolicyFromRules(rules))
	store.appendEvents(events)
	store.addSpentHours(isoWeekKey(now, rules), charged)
	const pace = firstOutcome ? learnPace(store, decision!, params.learningHours, now, rules) : undefined
	return {
		recorded: events.map((e) => `${e.kind} ${e.concept}`),
		budgetChargedHours: charged,
		taskFound: decision !== undefined,
		taskCompleted: completed,
		...(pace ? { pace } : {}),
	}
}

/**
 * After a finished Teach / Partial task, compare the learning it took with the estimate and update the engineer's pace.
 * Actual learning hours are the ones reported, else timed: working hours from the decision to completion,
 * times the usable fraction, minus the AI's hours.
 */
function learnPace(
	store: EngineerStore,
	decision: DecisionRecord,
	reportedHours: number | undefined,
	now: number,
	rules: ReturnType<typeof loadRules>["rules"],
) {
	if (decision.level === "DO" || decision.pace === undefined || decision.aiHours === undefined || !(rules.paceAlpha > 0)) return undefined
	const source = reportedHours !== undefined ? "reported" : "timed"
	const actual = reportedHours ?? workingHoursBetween(decision.at, now, rules) * rules.usableFraction - decision.aiHours
	const { state, update } = updatePace(
		store.pace(),
		{ typicalLearningHours: decision.extraLearningHours / decision.pace, actualLearningHours: actual },
		now,
		rules,
	)
	if (update.updated) store.setPace(state)
	return { source, actualLearningHours: Math.round(actual * 100) / 100, ...update }
}

export function profile(params: { engineer?: string; repoPath?: string }, now = Date.now()) {
	const { rules } = loadRules(params.repoPath)
	const engineer = params.engineer ?? "me"
	const store = new EngineerStore(engineer)
	const policy = ledgerPolicyFromRules(rules)
	const state = replay(store.events(), policy)
	const skills = Object.keys(state.concepts)
		.sort()
		.map((id) => {
			const s = snapshot(state, id, now, policy)!
			const c = state.concepts[id]!
			return {
				skill: id,
				label: skillLabel(rules, id),
				score: s.observations > 0 ? Math.round(s.mastery * 100) / 100 : null,
				observations: s.observations,
				lastPracticedDaysAgo: c.updatedAt === null ? null : Math.round(((now - c.updatedAt) / DAY_MS) * 10) / 10,
				aiDidItLastTimes: s.delegationStreak,
			}
		})
	const week = isoWeekKey(now, rules)
	const weekly = weeklyBudgetHours(rules)
	const spent = store.spentHours(week)
	const pace = store.pace()
	return {
		engineer,
		dataFolder: store.dir,
		skills,
		budget: { week, weeklyHours: weekly, spentHours: spent, leftHours: h1(Math.max(0, weekly - spent)) },
		pace: { value: pace.pace, fromTasks: pace.observations, meaning: "learning takes this many times the typical estimate (1 = typical)" },
		recentDecisions: store
			.decisions()
			.slice(-5)
			.map((d) => ({ taskId: d.taskId, level: d.level, reason: d.reason, outcomeRecorded: d.outcomeRecordedAt !== undefined })),
	}
}
