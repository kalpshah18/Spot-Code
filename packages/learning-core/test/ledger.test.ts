import { describe, expect, it } from "vitest"
import {
	DAY_MS,
	DEFAULT_LEDGER_POLICY as P,
	applyEvent,
	decideTree,
	DEFAULT_RULES,
	assessRisk,
	dueReprobes,
	emptyLedger,
	skillFacts,
	replay,
	snapshot,
	timeline,
	type LedgerEvent,
} from "../src/index.js"

const T0 = Date.UTC(2026, 0, 5)
let n = 0
const ev = (e: Omit<LedgerEvent, "id"> & Record<string, unknown>): LedgerEvent => ({ id: `e${++n}`, ...e }) as LedgerEvent
const probe = (concept: string, at: number, correct: boolean) => ev({ kind: "probe", concept, at, correct })

describe("ledger", () => {
	it("an unseen concept has no snapshot and is left out of engine inputs (engine treats it as unknown)", () => {
		const s = emptyLedger()
		expect(snapshot(s, "sql-joins", T0)).toBeUndefined()
		expect(skillFacts(s, [{ skill: "sql-joins", central: true }], T0).skills).toEqual([{ skill: "sql-joins", central: true }])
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
			snapshot(replay([ev({ kind: "hint", concept: "c", at, rungsUsed: rungs, maxRungs: 4, solved })]), "c", at)!.mastery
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
		const due = dueReprobes(s, T0 + 0.8 * P.initialStabilityDays * DAY_MS)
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
		expect(() => replay([ev({ kind: "hint", concept: "c", at: T0, rungsUsed: 5, maxRungs: 3, solved: true })])).toThrow(RangeError)
	})

	it("gives the tree the level last used on the task's weakest central skill", () => {
		const s = replay([ev({ kind: "delegated", concept: "main", at: T0 }), ev({ kind: "prediction", concept: "side", at: T0, correct: true, mode: "TEACH" })])
		const facts = skillFacts(s, [{ skill: "side", central: false }, { skill: "main", central: true }], T0)
		expect(facts.previousLevel).toBe("DO")
		// A skill with only AI-done work has no score: the engineer has shown nothing yet.
		expect(facts.skills.find((k) => k.skill === "main")!.score).toBeUndefined()
		expect(facts.skills.find((k) => k.skill === "side")!.score).toBeGreaterThan(0)
	})

	it("passes the days since the last quiz to the tree", () => {
		const s = replay([probe("c", T0, true), ev({ kind: "hint", concept: "c", at: T0 + DAY_MS, rungsUsed: 0, maxRungs: 3, solved: true })])
		expect(skillFacts(s, [{ skill: "c", central: true }], T0 + 3 * DAY_MS).skills[0]!.daysSinceQuiz).toBeCloseTo(3, 6)
	})

	it("timeline records mastery after each event: the data behind a growth chart", () => {
		const events = [probe("c", T0, false), probe("c", T0 + DAY_MS, true), probe("c", T0 + 2 * DAY_MS, true)]
		const t = timeline(events, "c")
		expect(t).toHaveLength(3)
		expect(t[2]!.mastery).toBeGreaterThan(t[0]!.mastery)
	})
})

describe("ledger + tree", () => {
	const lowRisk = assessRisk({ files: ["reports/sales.sql"], labels: [], fileStats: [{ path: "reports/sales.sql", bugFixCommits: 0, hasTests: true }], publicApiChange: false, canRollBack: true }, DEFAULT_RULES)
	const tags = [{ skill: "sql", central: true }]
	const decideAt = (events: LedgerEvent[], now: number) =>
		decideTree({ taskId: "t", ...skillFacts(replay(events), tags, now), aiHours: 3, usableHours: 20, budgetHoursLeft: 8, risk: lowRisk }, DEFAULT_RULES)

	it("no data on the skill: quiz first", () => {
		expect(decideAt([], T0).extras).toContain("QUIZ_FIRST")
	})

	it("change 2: AI-done work never refreshes a fading skill", () => {
		const learned = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => probe("sql", T0 + i, true))
		const later = T0 + 2 * P.initialStabilityDays * DAY_MS
		const delegatedSince = [10, 30, 60, 120].map((d) => ev({ kind: "delegated", concept: "sql", at: T0 + d * DAY_MS }))
		const a = snapshot(replay(learned), "sql", later)!
		const b = snapshot(replay([...learned, ...delegatedSince]), "sql", later)!
		expect(b.mastery).toBeCloseTo(a.mastery, 10)
		expect(b.retention).toBeCloseTo(a.retention, 10)
		expect(b.retention).toBeLessThan(0.3)
	})

	it("a mastered skill that fades without practice drops back from Do", () => {
		const learned = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => probe("sql", T0 + i, true))
		expect(decideAt(learned, T0 + DAY_MS).level).toBe("DO")
		expect(decideAt(learned, T0 + 3 * P.initialStabilityDays * DAY_MS).level).not.toBe("DO")
	})
})
