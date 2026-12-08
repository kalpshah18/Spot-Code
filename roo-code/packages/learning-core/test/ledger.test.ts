import { describe, expect, it } from "vitest"
import {
	DAY_MS,
	DEFAULT_LEDGER_POLICY as P,
	applyEvent,
	decide,
	dueReprobes,
	emptyLedger,
	engineInputs,
	replay,
	snapshot,
	timeline,
	type LedgerEvent,
} from "../src/index.js"
import { baseInput } from "./fixtures.js"

const T0 = Date.UTC(2026, 0, 5)
let n = 0
const ev = (e: Omit<LedgerEvent, "id"> & Record<string, unknown>): LedgerEvent =>
	({ id: `e${++n}`, ...e }) as LedgerEvent
const probe = (concept: string, at: number, correct: boolean) => ev({ kind: "probe", concept, at, correct })

describe("ledger", () => {
	it("an unseen concept has no snapshot and is left out of engine inputs (engine treats it as unknown)", () => {
		const s = emptyLedger()
		expect(snapshot(s, "sql-joins", T0)).toBeUndefined()
		expect(engineInputs(s, [{ concept: "sql-joins", weight: 1, teamRelevance: 1 }], T0).skills).toEqual({})
	})

	it("estimates mastery as a weighted average with a weak prior", () => {
		// prior 0.3 with strength 2 -> alpha 0.6, beta 1.4; three correct probes (weight 1) -> 3.6 / 5.0
		const s = replay([probe("sql", T0, true), probe("sql", T0, true), probe("sql", T0, true)])
		const snap = snapshot(s, "sql", T0)!
		expect(snap.mastery).toBeCloseTo(0.72, 6)
		expect(snap.evidence).toBeCloseTo(3, 6)
	})

	it("scores the hint ladder: fewer rungs used = more mastery shown", () => {
		const at = T0
		const m = (rungs: number, solved = true) =>
			snapshot(replay([ev({ kind: "hint", concept: "c", at, rungsUsed: rungs, maxRungs: 4, solved })]), "c", at)!
				.mastery
		expect(m(0)).toBeGreaterThan(m(2))
		expect(m(2)).toBeGreaterThan(m(4))
		expect(m(4)).toBeGreaterThan(m(4, false))
		// 2 of 4 rungs -> observation 0.6: (0.6 + 0.6) / 3
		expect(m(2)).toBeCloseTo(0.4, 6)
	})

	it("evidence fades by half every stability period, moving mastery back towards the prior", () => {
		const s = replay([probe("sql", T0, true), probe("sql", T0, true), probe("sql", T0, true)])
		const later = snapshot(s, "sql", T0 + P.initialStabilityDays * DAY_MS)!
		expect(later.retention).toBeCloseTo(0.5, 6)
		expect(later.evidence).toBeCloseTo(1.5, 6)
		// alpha = 0.6 + 3*0.5, beta = 1.4 + 0 -> 2.1 / 3.5
		expect(later.mastery).toBeCloseTo(0.6, 6)
	})

	it("stability doubles after a success one half-life later, is unchanged right away, halves on a failure", () => {
		const S = P.initialStabilityDays
		const base = [probe("c", T0, true)]
		expect(replay([...base, probe("c", T0, true)]).concepts.c!.stabilityDays).toBeCloseTo(S, 6)
		expect(replay([...base, probe("c", T0 + S * DAY_MS, true)]).concepts.c!.stabilityDays).toBeCloseTo(2 * S, 6)
		expect(replay([...base, probe("c", T0 + DAY_MS, false)]).concepts.c!.stabilityDays).toBeCloseTo(S / 2, 6)
	})

	it("delegation streak counts AI-done work and resets only when the engineer practises", () => {
		const d = (i: number) => ev({ kind: "delegated", concept: "c", at: T0 + i })
		let s = replay([d(1), d(2), d(3)])
		expect(s.concepts.c!.delegationStreak).toBe(3)
		s = applyEvent(s, ev({ kind: "explain_back", concept: "c", at: T0 + 4, score: 0.9 }))
		expect(s.concepts.c!.delegationStreak).toBe(3)
		s = applyEvent(s, ev({ kind: "hint", concept: "c", at: T0 + 5, rungsUsed: 1, maxRungs: 3, solved: true }))
		expect(s.concepts.c!.delegationStreak).toBe(0)
	})

	it("schedules a re-probe once a learned concept has faded, not before, and not for concepts never learned", () => {
		const learned = [1, 2, 3, 4, 5].map((i) => probe("known", T0 + i, true))
		const weak = [1, 2, 3].map((i) => probe("weak", T0 + i, false))
		const s = replay([...learned, ...weak])
		expect(dueReprobes(s, T0 + DAY_MS)).toEqual([])
		const due = dueReprobes(s, T0 + 10 * DAY_MS)
		expect(due.map((d) => d.concept)).toEqual(["known"])
		expect(due[0]!.retention).toBeLessThan(P.reprobeRetention)
	})

	it("ignores duplicate event ids, rejects out-of-order application, and replays in any order", () => {
		const a = probe("c", T0, true)
		const b = probe("c", T0 + DAY_MS, false)
		const once = applyEvent(applyEvent(emptyLedger(), a), a)
		expect(once.concepts.c!.observations).toBe(1)
		expect(() => applyEvent(applyEvent(emptyLedger(), b), a)).toThrow(RangeError)
		expect(replay([b, a])).toEqual(replay([a, b]))
	})

	it("rejects malformed events", () => {
		expect(() => replay([ev({ kind: "explain_back", concept: "c", at: T0, score: 1.5 })])).toThrow(RangeError)
		expect(() =>
			replay([ev({ kind: "hint", concept: "c", at: T0, rungsUsed: 5, maxRungs: 3, solved: true })]),
		).toThrow(RangeError)
	})

	it("gives the engine the mode last used on the task's main concept", () => {
		const s = replay([
			ev({ kind: "delegated", concept: "main", at: T0 }),
			ev({ kind: "prediction", concept: "side", at: T0, correct: true, mode: "TEACH" }),
		])
		const inputs = engineInputs(
			s,
			[
				{ concept: "side", weight: 0.3, teamRelevance: 1 },
				{ concept: "main", weight: 0.7, teamRelevance: 1 },
			],
			T0,
		)
		expect(inputs.previousMode).toBe("DO")
	})

	it("records when a concept was last probed and passes it to the engine", () => {
		const s = replay([
			probe("c", T0, true),
			ev({ kind: "hint", concept: "c", at: T0 + DAY_MS, rungsUsed: 0, maxRungs: 3, solved: true }),
		])
		expect(snapshot(s, "c", T0 + 3 * DAY_MS)!.daysSinceProbe).toBeCloseTo(3, 6)
		expect(
			engineInputs(s, [{ concept: "c", weight: 1, teamRelevance: 1 }], T0 + 3 * DAY_MS).skills.c!.daysSinceProbe,
		).toBeCloseTo(3, 6)
		expect(
			snapshot(replay([ev({ kind: "delegated", concept: "d", at: T0 })]), "d", T0)!.daysSinceProbe,
		).toBeUndefined()
	})

	it("timeline records mastery after each event: the data behind a growth chart", () => {
		const events = [probe("c", T0, false), probe("c", T0 + DAY_MS, true), probe("c", T0 + 2 * DAY_MS, true)]
		const t = timeline(events, "c")
		expect(t).toHaveLength(3)
		expect(t[2]!.mastery).toBeGreaterThan(t[0]!.mastery)
	})
})

describe("ledger + engine", () => {
	const concepts = [{ concept: "sql-joins", weight: 1, teamRelevance: 0.9 }]

	it("a well-evidenced skill needs no probe; after weeks without practice the engine asks to probe again", () => {
		const s = replay([1, 2, 3, 4, 5, 6].map((i) => probe("sql-joins", T0 + i, true)))
		const fresh = decide({ ...baseInput({ concepts }), ...engineInputs(s, concepts, T0 + DAY_MS) })
		const faded = decide({ ...baseInput({ concepts }), ...engineInputs(s, concepts, T0 + 60 * DAY_MS) })
		expect(fresh.modifiers).not.toContain("PROBE_FIRST")
		expect(faded.modifiers).toContain("PROBE_FIRST")
	})

	it("repeated delegation raises the learning value the engine sees, and never lowers how much it teaches", () => {
		const learned = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => probe("sql-joins", T0 + i, true))
		const delegated = [1, 2, 3, 4].map((i) => ev({ kind: "delegated", concept: "sql-joins", at: T0 + 100 + i }))
		const before = replay(learned)
		const after = replay([...learned, ...delegated])
		const now = T0 + DAY_MS
		const strip = (x: ReturnType<typeof engineInputs>) => ({ skills: x.skills }) // compare without hysteresis
		const d0 = decide({ ...baseInput({ concepts }), ...strip(engineInputs(before, concepts, now)) })
		const d1 = decide({ ...baseInput({ concepts }), ...strip(engineInputs(after, concepts, now)) })
		expect(d1.learningValue).toBeGreaterThan(d0.learningValue)
		const rank = { TEACH: 2, GUIDE: 1, DO: 0 }
		expect(rank[d1.mode]).toBeGreaterThanOrEqual(rank[d0.mode])
	})
})
