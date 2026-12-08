import fc from "fast-check"
import { describe, expect, it } from "vitest"
import {
	DAY_MS,
	DEFAULT_LEDGER_POLICY as P,
	PRACTICE_KINDS,
	applyEvent,
	replay,
	snapshot,
	sortEvents,
	type LedgerEvent,
} from "../src/index.js"

const T0 = Date.UTC(2026, 0, 5)
const concepts = ["a", "b"] as const

const bodyArb: fc.Arbitrary<Record<string, unknown>> = fc.oneof(
	fc.record({ kind: fc.constant("prediction"), correct: fc.boolean() }),
	fc.record({ kind: fc.constant("check_question"), correct: fc.boolean() }),
	fc.record({ kind: fc.constant("probe"), correct: fc.boolean() }),
	fc.record({ kind: fc.constant("own_code_tests"), passed: fc.boolean() }),
	fc.record({ kind: fc.constant("explain_back"), score: fc.double({ min: 0, max: 1, noNaN: true }) }),
	fc.record({ kind: fc.constant("delegated") }),
	fc.integer({ min: 1, max: 5 }).chain((max) =>
		fc.record({
			kind: fc.constant("hint"),
			maxRungs: fc.constant(max),
			rungsUsed: fc.integer({ min: 0, max }),
			solved: fc.boolean(),
		}),
	),
)

/** Events with unique ids and non-decreasing times (gaps of 0..30 days). */
const logArb: fc.Arbitrary<LedgerEvent[]> = fc
	.array(fc.tuple(bodyArb, fc.constantFrom(...concepts), fc.double({ min: 0, max: 30, noNaN: true })), {
		maxLength: 40,
	})
	.map((items) => {
		let t = T0
		return items.map(([body, concept, gapDays], i) => {
			t += Math.round(gapDays * DAY_MS)
			return { ...body, id: `e${i}`, concept, at: t } as LedgerEvent
		})
	})

const RUNS = { numRuns: 1000 }
const lastAt = (log: LedgerEvent[]) => (log.length ? log[log.length - 1]!.at : T0)

describe("ledger properties", () => {
	it("keeps every number in range", () => {
		fc.assert(
			fc.property(logArb, fc.double({ min: 0, max: 400, noNaN: true }), (log, laterDays) => {
				const s = replay(log)
				for (const c of concepts) {
					const snap = snapshot(s, c, lastAt(log) + laterDays * DAY_MS)
					if (!snap) continue
					expect(snap.mastery).toBeGreaterThan(0)
					expect(snap.mastery).toBeLessThan(1)
					expect(snap.evidence).toBeGreaterThanOrEqual(0)
					expect(snap.retention).toBeGreaterThan(0)
					expect(snap.retention).toBeLessThanOrEqual(1)
					expect(snap.stabilityDays).toBeGreaterThanOrEqual(P.minStabilityDays)
					expect(snap.stabilityDays).toBeLessThanOrEqual(P.maxStabilityDays)
				}
			}),
			RUNS,
		)
	})

	it("replay does not depend on the order events are supplied in", () => {
		fc.assert(
			fc.property(
				logArb.chain((log) => fc.tuple(fc.constant(log), fc.shuffledSubarray(log, { minLength: log.length }))),
				([log, shuffled]) => {
					expect(replay(shuffled)).toEqual(replay(log))
				},
			),
			RUNS,
		)
	})

	it("time without practice only fades evidence and moves mastery towards the prior", () => {
		fc.assert(
			fc.property(
				logArb,
				fc.double({ min: 0, max: 100, noNaN: true }),
				fc.double({ min: 0, max: 100, noNaN: true }),
				(log, d1, extra) => {
					const s = replay(log)
					for (const c of concepts) {
						const t1 = snapshot(s, c, lastAt(log) + d1 * DAY_MS)
						const t2 = snapshot(s, c, lastAt(log) + (d1 + extra) * DAY_MS)
						if (!t1 || !t2) continue
						expect(t2.evidence).toBeLessThanOrEqual(t1.evidence + 1e-12)
						expect(Math.abs(t2.mastery - P.priorMastery)).toBeLessThanOrEqual(
							Math.abs(t1.mastery - P.priorMastery) + 1e-12,
						)
					}
				},
			),
			RUNS,
		)
	})

	it("a correct answer never lowers mastery and a wrong one never raises it", () => {
		fc.assert(
			fc.property(
				logArb,
				fc.constantFrom(...concepts),
				fc.double({ min: 0, max: 30, noNaN: true }),
				(log, c, gap) => {
					const at = lastAt(log) + gap * DAY_MS
					const s = replay(log)
					const base = snapshot(s, c, at)?.mastery ?? P.priorMastery
					const right = snapshot(
						applyEvent(s, { id: "x", kind: "probe", concept: c, at, correct: true }),
						c,
						at,
					)!.mastery
					const wrong = snapshot(
						applyEvent(s, { id: "x", kind: "probe", concept: c, at, correct: false }),
						c,
						at,
					)!.mastery
					expect(right).toBeGreaterThanOrEqual(base - 1e-12)
					expect(wrong).toBeLessThanOrEqual(base + 1e-12)
				},
			),
			RUNS,
		)
	})

	it("the delegation streak equals the AI-done events since the engineer last practised", () => {
		fc.assert(
			fc.property(logArb, (log) => {
				const s = replay(log)
				for (const c of concepts) {
					let expected = 0
					for (const e of sortEvents(log).filter((e) => e.concept === c)) {
						if (e.kind === "delegated") expected += 1
						else if (PRACTICE_KINDS.has(e.kind)) expected = 0
					}
					expect(s.concepts[c]?.delegationStreak ?? 0).toBe(expected)
				}
			}),
			RUNS,
		)
	})
})
