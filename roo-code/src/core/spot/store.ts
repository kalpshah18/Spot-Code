// Spot Code: local, append-only storage for the skill ledger, decisions and the learning budget.
// Everything lives in one folder on this machine (extension global storage /spot), as plain JSON / JSON Lines,
// so the engineer can read exactly what is recorded about them.
import * as fs from "fs/promises"
import * as path from "path"

import type { Decision, DecisionInput, LedgerEvent } from "@spot-code/learning-core"

export interface DecisionRecord {
	at: number
	cwd: string
	taskId: string
	taskText: string
	override: boolean
	input: DecisionInput
	decision: Pick<Decision, "mode" | "modifiers" | "focusConcepts" | "estLearningMinutes" | "reasons" | "confidence">
}

/** ISO-8601 week key, e.g. "2026-W50". Budgets reset every Monday. */
export function isoWeekKey(epochMs: number): string {
	const src = new Date(epochMs)
	const d = new Date(Date.UTC(src.getUTCFullYear(), src.getUTCMonth(), src.getUTCDate()))
	const dayNum = d.getUTCDay() || 7 // Monday = 1 ... Sunday = 7
	d.setUTCDate(d.getUTCDate() + 4 - dayNum) // the Thursday of this week decides the year
	const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1)
	const week = Math.ceil(((d.getTime() - yearStart) / 86400000 + 1) / 7)
	return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`
}

export class SpotStore {
	readonly dir: string
	private readonly ledgerFile: string
	private readonly decisionsFile: string
	private readonly budgetFile: string
	private readonly debriefFile: string

	constructor(dir: string) {
		this.dir = dir
		this.ledgerFile = path.join(dir, "ledger.jsonl")
		this.decisionsFile = path.join(dir, "decisions.jsonl")
		this.budgetFile = path.join(dir, "budget.json")
		this.debriefFile = path.join(dir, "debriefs.jsonl")
	}

	private async readJsonl<T>(file: string): Promise<T[]> {
		let text: string
		try {
			text = await fs.readFile(file, "utf8")
		} catch (e: any) {
			if (e?.code === "ENOENT") return []
			throw e
		}
		const out: T[] = []
		for (const line of text.split("\n")) {
			if (!line.trim()) continue
			try {
				out.push(JSON.parse(line) as T)
			} catch {
				// A corrupt line (e.g. a crash mid-write) is skipped rather than losing the whole log.
			}
		}
		return out
	}

	private async appendJsonl(file: string, items: unknown[]): Promise<void> {
		if (!items.length) return
		await fs.mkdir(this.dir, { recursive: true })
		await fs.appendFile(file, items.map((i) => JSON.stringify(i)).join("\n") + "\n", "utf8")
	}

	loadEvents(): Promise<LedgerEvent[]> {
		return this.readJsonl<LedgerEvent>(this.ledgerFile)
	}

	appendEvents(events: LedgerEvent[]): Promise<void> {
		return this.appendJsonl(this.ledgerFile, events)
	}

	loadDecisions(): Promise<DecisionRecord[]> {
		return this.readJsonl<DecisionRecord>(this.decisionsFile)
	}

	appendDecision(record: DecisionRecord): Promise<void> {
		return this.appendJsonl(this.decisionsFile, [record])
	}

	queueDebrief(item: { at: number; taskId: string; concepts: string[] }): Promise<void> {
		return this.appendJsonl(this.debriefFile, [item])
	}

	async spentMinutes(week: string): Promise<number> {
		try {
			const b = JSON.parse(await fs.readFile(this.budgetFile, "utf8"))
			return b?.week === week && typeof b.spentMinutes === "number" ? b.spentMinutes : 0
		} catch {
			return 0
		}
	}

	async addSpentMinutes(week: string, minutes: number): Promise<void> {
		if (!(minutes > 0)) return
		const spent = (await this.spentMinutes(week)) + minutes
		await fs.mkdir(this.dir, { recursive: true })
		await fs.writeFile(
			this.budgetFile,
			JSON.stringify({ week, spentMinutes: Math.round(spent * 10) / 10 }, null, 2),
			"utf8",
		)
	}
}
