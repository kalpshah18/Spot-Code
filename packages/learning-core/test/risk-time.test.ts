import { describe, expect, it } from "vitest"
import {
	DEFAULT_RULES as R,
	aiHoursEstimate,
	assessRisk,
	editTripwires,
	isoWeekKey,
	resolveRules,
	usableHours,
	weeklyBudgetHours,
	workingHoursBetween,
} from "../src/index.js"

const H = 3600_000
/** A local (IST, +05:30) wall-clock time as epoch ms. */
const ist = (y: number, mo: number, d: number, h: number, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) - 330 * 60_000

describe("risk check", () => {
	const known = { publicApiChange: false, canRollBack: true }
	const clean = (path: string) => ({ path, bugFixCommits: 0, hasTests: true })

	it("tripwires: risky paths and labels make it high on their own", () => {
		expect(assessRisk({ files: ["src/auth/session.ts"], labels: [], fileStats: [clean("src/auth/session.ts")], ...known }, R).level).toBe("high")
		expect(assessRisk({ files: ["src/ui/nav.css"], labels: ["Hotfix"], fileStats: [clean("src/ui/nav.css")], ...known }, R).level).toBe("high")
	})

	it("tripwires match as case-insensitive substrings, not only word starts", () => {
		const high = (f: string) => assessRisk({ files: [f], labels: [], fileStats: [clean(f)], ...known }, R).level === "high"
		for (const f of ["src/getAuthToken.ts", "src/StripePaymentService.ts", "src/integrations/openai-codex/oauth.ts", "app/PAYMENTS/Charge.py"])
			expect(high(f), f).toBe(true)
		expect(high("src/ui/nav.css")).toBe(false)
	})

	it("editTripwires checks the files that were actually changed", () => {
		expect(editTripwires(["src/ui/nav.css", "db/migrations/001_add_col.sql", "lib/LoginForm.tsx"], R)).toEqual([
			"db/migrations/001_add_col.sql is a schema migration",
			"lib/LoginForm.tsx is login code",
		])
		expect(editTripwires(["README.md"], R)).toEqual([])
	})

	it("points: public API +2, buggy file +1, low coverage +1, no rollback +1", () => {
		const r = assessRisk(
			{
				files: ["api/orders.py"],
				labels: [],
				fileStats: [{ path: "api/orders.py", bugFixCommits: 3, hasTests: false }],
				publicApiChange: true,
				canRollBack: false,
			},
			R,
		)
		expect(r.total).toBe(5)
		expect(r.level).toBe("high")
		expect(r.points.map((p) => p.reason)).toEqual([
			"changes a public API",
			"buggy file: api/orders.py (3 fixes in 90 days)",
			"low test coverage: api/orders.py (no tests)",
			"no rollback plan",
		])
	})

	it("levels: 0-1 low, 2-3 medium, 4+ high", () => {
		const base = { files: ["lib/x.py"], labels: [], canRollBack: true }
		expect(assessRisk({ ...base, fileStats: [clean("lib/x.py")], publicApiChange: false }, R).level).toBe("low")
		expect(assessRisk({ ...base, fileStats: [clean("lib/x.py")], publicApiChange: true }, R).level).toBe("medium")
	})

	it("unsure rounds up one level, but only when the unknowns could change the level", () => {
		// 1 known point (buggy file); public API unknown (+2) could make it 3 = medium: round up.
		const up = assessRisk({ files: ["lib/x.py"], labels: [], fileStats: [{ path: "lib/x.py", bugFixCommits: 2, hasTests: true }], canRollBack: true }, R)
		expect(up).toMatchObject({ level: "medium", roundedUp: true })
		// Already 4 known points: unknowns cannot make it worse than high, nothing to round.
		const high = assessRisk({ files: ["lib/x.py"], labels: [], fileStats: [{ path: "lib/x.py", bugFixCommits: 2, hasTests: false }], publicApiChange: true }, R)
		expect(high).toMatchObject({ level: "high", roundedUp: false })
	})

	it("a schema migration counts as hard to roll back unless stated otherwise", () => {
		const r = assessRisk({ files: ["db/migrations/0042_add_index.sql"], labels: [], fileStats: [clean("db/migrations/0042_add_index.sql")], publicApiChange: false }, R)
		expect(r.points.map((p) => p.reason)).toContain("schema migration: no easy rollback")
	})
})

describe("time", () => {
	it("counts working hours only, in the team's time zone", () => {
		expect(workingHoursBetween(ist(2026, 12, 7, 9), ist(2026, 12, 7, 17), R)).toBeCloseTo(8, 6) // Monday
		expect(workingHoursBetween(ist(2026, 12, 11, 15), ist(2026, 12, 14, 11), R)).toBeCloseTo(4, 6) // Fri 15:00 to Mon 11:00
		expect(workingHoursBetween(ist(2026, 12, 12, 9), ist(2026, 12, 13, 20), R)).toBe(0) // weekend
		expect(workingHoursBetween(ist(2026, 12, 7, 20), ist(2026, 12, 8, 10), R)).toBeCloseTo(1, 6) // evening to 10:00
	})

	it("usable time is 70% of working time; no deadline is null", () => {
		expect(usableHours(ist(2026, 12, 7, 9), ist(2026, 12, 7, 17), R)).toBeCloseTo(5.6, 6)
		expect(usableHours(ist(2026, 12, 7, 9), null, R)).toBeNull()
	})

	it("budget: 20% of a 40-hour week is 8 hours", () => {
		expect(weeklyBudgetHours(R)).toBe(8)
		expect(weeklyBudgetHours(resolveRules({ learningBudgetPercent: 10 }))).toBe(4)
	})

	it("AI hours: ticket estimate, else the model's guess, else the size", () => {
		expect(aiHoursEstimate({ ticketEstimateHours: 5, modelGuessHours: 2, size: "S" }, R)).toEqual({ hours: 5, source: "ticket" })
		expect(aiHoursEstimate({ modelGuessHours: 2, size: "S" }, R)).toEqual({ hours: 2, source: "model" })
		expect(aiHoursEstimate({ size: "L" }, R)).toEqual({ hours: 8, source: "size" })
		expect(aiHoursEstimate({}, R)).toEqual({ hours: 3, source: "size" })
	})

	it("weeks start on Monday in the team's time zone", () => {
		expect(isoWeekKey(ist(2026, 12, 7, 0, 30), R)).toBe("2026-W50") // Monday 00:30 IST is still Sunday in UTC
		expect(isoWeekKey(ist(2026, 12, 6, 23, 30), R)).toBe("2026-W49")
	})

	it("rejects inconsistent team rules", () => {
		expect(() => resolveRules({ teachBelow: 0.8 })).toThrow(RangeError)
		expect(() => resolveRules({ workingDays: [7] })).toThrow(RangeError)
	})
})
