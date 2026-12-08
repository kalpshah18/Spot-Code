import type { TeamRules } from "./rules.js"

const HOUR = 3600_000
const DAY = 24 * HOUR

/** Working hours between two instants, counting only the team's working days and hours, in its time zone. */
export function workingHoursBetween(startMs: number, endMs: number, rules: TeamRules): number {
	if (!(endMs > startMs)) return 0
	const offset = rules.utcOffsetMinutes * 60_000
	// Walk calendar days in the team's local time.
	const firstLocalDay = Math.floor((startMs + offset) / DAY)
	const lastLocalDay = Math.floor((endMs + offset) / DAY)
	let total = 0
	for (let day = firstLocalDay; day <= lastLocalDay; day++) {
		const weekday = (new Date(day * DAY).getUTCDay() + 7) % 7
		if (!rules.workingDays.includes(weekday)) continue
		const open = day * DAY + rules.workdayStartHour * HOUR - offset
		const close = open + rules.workingHoursPerDay * HOUR
		const overlap = Math.min(close, endMs) - Math.max(open, startMs)
		if (overlap > 0) total += overlap / HOUR
	}
	return total
}

/** Hours actually usable for the task before the deadline (working hours × usable fraction); null = no deadline. */
export function usableHours(nowMs: number, deadlineMs: number | null, rules: TeamRules): number | null {
	if (deadlineMs === null) return null
	return workingHoursBetween(nowMs, deadlineMs, rules) * rules.usableFraction
}

/** The weekly learning budget in hours, e.g. 20% of a 40-hour week = 8 hours. */
export function weeklyBudgetHours(rules: TeamRules): number {
	return (rules.workingHoursPerDay * rules.workingDays.length * rules.learningBudgetPercent) / 100
}

export type HoursSource = "ticket" | "model" | "size"

/** Hours if the AI does the task: the ticket's estimate, else the model's guess, else the S/M/L size. */
export function aiHoursEstimate(
	input: { ticketEstimateHours?: number; modelGuessHours?: number; size?: "S" | "M" | "L" },
	rules: TeamRules,
): { hours: number; source: HoursSource } {
	if (input.ticketEstimateHours !== undefined && input.ticketEstimateHours > 0) return { hours: input.ticketEstimateHours, source: "ticket" }
	if (input.modelGuessHours !== undefined && input.modelGuessHours > 0) return { hours: input.modelGuessHours, source: "model" }
	return { hours: rules.sizeHours[input.size ?? "M"], source: "size" }
}

/** ISO week key in the team's time zone, e.g. "2026-W50". Budgets reset each Monday. */
export function isoWeekKey(epochMs: number, rules: TeamRules): string {
	const local = new Date(epochMs + rules.utcOffsetMinutes * 60_000)
	const d = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()))
	const dayNum = d.getUTCDay() || 7
	d.setUTCDate(d.getUTCDate() + 4 - dayNum)
	const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1)
	const week = Math.ceil(((d.getTime() - yearStart) / DAY + 1) / 7)
	return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`
}
