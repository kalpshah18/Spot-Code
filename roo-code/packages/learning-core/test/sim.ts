// Closed-loop simulation used to validate the engine + ledger maths. Not demo data: the "learner" is a toy model.
// A simulated engineer has a hidden true skill per concept. The engine decides each task from the ledger; the learner's
// observable behaviour is sampled from the true skill; teaching raises the true skill; time slowly erodes it.
import {
	DAY_MS,
	applyEvent,
	decide,
	emptyLedger,
	engineInputs,
	snapshot,
	type LedgerEvent,
	type Mode,
	type Modifier,
	type NewLedgerEvent,
} from "../src/index.js"
import { baseInput } from "./fixtures.js"

export function mulberry32(seed: number) {
	return () => {
		seed |= 0
		seed = (seed + 0x6d2b79f5) | 0
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

export interface SimConcept {
	id: string
	trueSkill: number
	teamRelevance: number
}

export interface SimTask {
	n: number
	day: number
	concept: string
	mode: Mode
	modifiers: Modifier[]
	trueSkill: number
	estimate: number
	evidence: number
	/** A diagnostic probe was asked before deciding. */
	probed: boolean
}

export function simulate(opts: { seed?: number; weeks?: number; tasksPerDay?: number; concepts?: SimConcept[] } = {}) {
	const rand = mulberry32(opts.seed ?? 42)
	const concepts: SimConcept[] = (
		opts.concepts ?? [
			{ id: "sql-joins", trueSkill: 0.15, teamRelevance: 0.9 },
			{ id: "http-routing", trueSkill: 0.45, teamRelevance: 0.7 },
			{ id: "git-basics", trueSkill: 0.85, teamRelevance: 0.6 },
		]
	).map((c) => ({ ...c }))
	const FLOOR = 0.1
	const T0 = Date.UTC(2026, 0, 5) // a Monday
	let ledger = emptyLedger()
	let evId = 0
	const log: LedgerEvent[] = []
	const tasks: SimTask[] = []
	const bern = (p: number) => rand() < Math.min(1, Math.max(0, p))
	const record = (e: NewLedgerEvent) => {
		const full = { ...e, id: `s${++evId}` } as LedgerEvent
		ledger = applyEvent(ledger, full)
		log.push(full)
	}

	let budget = 120
	let n = 0
	for (let day = 0; day < (opts.weeks ?? 4) * 7; day++) {
		if (day % 7 === 0) budget = 120
		// Forgetting: true skill drifts slowly towards a floor every day.
		for (const c of concepts) c.trueSkill = FLOOR + (c.trueSkill - FLOOR) * 0.995
		if (day % 7 >= 5) continue // weekend
		for (let k = 0; k < (opts.tasksPerDay ?? 2); k++) {
			const c = concepts[Math.floor(rand() * concepts.length)]!
			const at = T0 + day * DAY_MS + (9 + 3 * k) * 3600_000
			const due = [4.5, 8, 24, 72][Math.floor(rand() * 4)]!
			const tc = [{ concept: c.id, weight: 1, teamRelevance: c.teamRelevance }]
			const input = () => ({
				...baseInput({
					taskId: `t${n}`,
					concepts: tc,
					deadline: { hoursUntilDue: due, estimatedWorkHours: 4 },
					budget: { remainingMinutes: budget },
				}),
				...engineInputs(ledger, tc, at),
			})
			let d = decide(input())
			const probed = d.modifiers.includes("PROBE_FIRST")
			if (probed) {
				record({ kind: "probe", concept: c.id, at, correct: bern(c.trueSkill) })
				d = decide(input())
			}
			const s = c.trueSkill
			if (d.mode === "TEACH") {
				record({ kind: "prediction", concept: c.id, at: at + 1, correct: bern(s), mode: "TEACH" })
				const rungs = Math.min(4, Math.max(0, Math.round((1 - s) * 4 + (rand() - 0.5))))
				record({
					kind: "hint",
					concept: c.id,
					at: at + 2,
					rungsUsed: rungs,
					maxRungs: 4,
					solved: bern(s + 0.4),
					mode: "TEACH",
				})
				record({ kind: "check_question", concept: c.id, at: at + 3, correct: bern(s + 0.1), mode: "TEACH" })
				c.trueSkill = s + 0.1 * (1 - s)
			} else if (d.mode === "GUIDE") {
				const rungs = Math.min(3, Math.max(0, Math.round((1 - s) * 3 + (rand() - 0.5))))
				record({
					kind: "hint",
					concept: c.id,
					at: at + 1,
					rungsUsed: rungs,
					maxRungs: 3,
					solved: bern(s + 0.3),
					mode: "GUIDE",
				})
				record({ kind: "own_code_tests", concept: c.id, at: at + 2, passed: bern(s + 0.1), mode: "GUIDE" })
				c.trueSkill = s + 0.05 * (1 - s)
			} else {
				record({ kind: "delegated", concept: c.id, at: at + 1, mode: "DO" })
				if (d.modifiers.includes("EXPLAIN_BACK_REQUIRED"))
					record({
						kind: "explain_back",
						concept: c.id,
						at: at + 2,
						score: Math.min(1, Math.max(0, s + (rand() - 0.5) * 0.3)),
						mode: "DO",
					})
			}
			budget = Math.max(0, budget - d.estLearningMinutes)
			const snap = snapshot(ledger, c.id, at + 10)
			tasks.push({
				n: n++,
				day,
				concept: c.id,
				mode: d.mode,
				modifiers: d.modifiers,
				trueSkill: c.trueSkill,
				estimate: snap?.mastery ?? NaN,
				evidence: snap?.evidence ?? 0,
				probed,
			})
		}
	}
	return { tasks, concepts, log, ledger }
}
