// Local learner store: one folder per engineer, plain JSON / JSON Lines so people can read what is kept about them.
import * as fs from "fs"
import * as os from "os"
import * as path from "path"

import { INITIAL_PACE, type Extra, type LedgerEvent, type Level, type PaceState, type SkillId } from "@spot-code/learning-core"

export interface DecisionRecord {
	at: number
	taskId: string
	description: string
	level: Level
	extras: Extra[]
	reason: string
	decidingSkill: SkillId
	centralSkills: SkillId[]
	extraLearningHours: number
	/** Hours if the AI did it, and the engineer's pace used for extraLearningHours (older records lack both). */
	aiHours?: number
	pace?: number
	/** Set when the outcome was recorded (and the budget charged), so it happens once. */
	outcomeRecordedAt?: number
	/** The engineer's explain-back, in their words. */
	explanation?: string
}

export function dataRoot(): string {
	return process.env.SPOT_DATA_DIR || path.join(os.homedir(), ".spot-code")
}

export function engineerId(raw: string | undefined): string {
	const id = (raw ?? "me").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "")
	return id || "me"
}

export class EngineerStore {
	readonly dir: string

	constructor(engineer: string, root = dataRoot()) {
		this.dir = path.join(root, "engineers", engineerId(engineer))
	}

	private file(name: string) {
		return path.join(this.dir, name)
	}

	private readJsonl<T>(name: string): T[] {
		let text = ""
		try {
			text = fs.readFileSync(this.file(name), "utf8")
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
				// skip a corrupt line rather than losing the log
			}
		}
		return out
	}

	private writeJsonl(name: string, items: unknown[]) {
		fs.mkdirSync(this.dir, { recursive: true })
		fs.writeFileSync(this.file(name), items.map((i) => JSON.stringify(i)).join("\n") + (items.length ? "\n" : ""), "utf8")
	}

	private appendJsonl(name: string, items: unknown[]) {
		if (!items.length) return
		fs.mkdirSync(this.dir, { recursive: true })
		fs.appendFileSync(this.file(name), items.map((i) => JSON.stringify(i)).join("\n") + "\n", "utf8")
	}

	events(): LedgerEvent[] {
		return this.readJsonl<LedgerEvent>("ledger.jsonl")
	}

	appendEvents(events: LedgerEvent[]) {
		this.appendJsonl("ledger.jsonl", events)
	}

	decisions(): DecisionRecord[] {
		return this.readJsonl<DecisionRecord>("decisions.jsonl")
	}

	appendDecision(d: DecisionRecord) {
		this.appendJsonl("decisions.jsonl", [d])
	}

	/** Mark a task's latest decision as having its outcome recorded. Returns that decision, or undefined. */
	markOutcome(taskId: string, at: number, explanation?: string): DecisionRecord | undefined {
		const all = this.decisions()
		const idx = all.map((d) => d.taskId).lastIndexOf(taskId)
		if (idx < 0) return undefined
		const d = all[idx]!
		if (d.outcomeRecordedAt !== undefined) return { ...d }
		all[idx] = { ...d, outcomeRecordedAt: at, ...(explanation ? { explanation } : {}) }
		this.writeJsonl("decisions.jsonl", all)
		return d
	}

	/** How fast this engineer learns compared with the estimate; 1 until finished tasks say otherwise. */
	pace(): PaceState {
		try {
			const p = JSON.parse(fs.readFileSync(this.file("pace.json"), "utf8"))
			if (typeof p?.pace === "number" && p.pace > 0)
				return { pace: p.pace, observations: typeof p.observations === "number" ? p.observations : 0, updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : null }
		} catch {
			// no file yet, or unreadable: start from typical
		}
		return { ...INITIAL_PACE }
	}

	setPace(state: PaceState) {
		fs.mkdirSync(this.dir, { recursive: true })
		fs.writeFileSync(this.file("pace.json"), JSON.stringify(state, null, 2), "utf8")
	}

	spentHours(week: string): number {
		try {
			const b = JSON.parse(fs.readFileSync(this.file("budget.json"), "utf8"))
			return b?.week === week && typeof b.spentHours === "number" ? b.spentHours : 0
		} catch {
			return 0
		}
	}

	addSpentHours(week: string, hours: number) {
		if (!(hours > 0)) return
		fs.mkdirSync(this.dir, { recursive: true })
		const spentHours = Math.round((this.spentHours(week) + hours) * 100) / 100
		fs.writeFileSync(this.file("budget.json"), JSON.stringify({ week, spentHours }, null, 2), "utf8")
	}
}
