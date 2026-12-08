// Spot Code: what each learning level allows the agent to do. The level itself is decided by the Spot MCP server;
// this file only enforces it. Pure functions, so every rule is unit-tested.
import { TOOL_GROUPS } from "../../shared/tools"

export type SpotLevel = "TEACH" | "PARTIAL" | "DO"

/** The parts of the server's spot_decide answer the hook uses. */
export interface SpotDecision {
	taskId: string
	level: SpotLevel
	extras: string[]
	reason: string
	quizSkill?: string
	cardSkills: string[]
	steps: { question: string; answer: string; detail: string }[]
	hours: { ai: number; total: number; extraLearning: number; usable: number | null; budgetLeft: number }
	risk: { level: string; tripwires: string[]; points: { reason: string; points: number }[]; roundedUp: boolean }
	counterfactuals: { change: string; wouldBe: SpotLevel }[]
}

export interface SpotTaskState {
	decision: SpotDecision
	taskText: string
	override: boolean
	skillLabels: Record<string, string>
	/** Files where the agent left TODO(you) stubs (PARTIAL). */
	stubFiles: string[]
	afterDone: boolean
	/** Fingerprint of the working tree when the task started (TEACH: the engineer must change something). */
	startFingerprint?: string
	/** Files already changed when the task started, so the end-of-task check looks only at this task's edits. */
	startDirty?: string[]
	/** Tripwires found in the files the task actually changed (set when the end-of-task check found any). */
	editTripwires?: string[]
	editsChecked?: boolean
}

/** The marker the agent leaves for the engineer in PARTIAL. */
export const STUB = "TODO(you)"

export const FILE_EDIT_TOOLS: readonly string[] = [...TOOL_GROUPS.edit.tools, ...(TOOL_GROUPS.edit.customTools ?? [])]

/**
 * TEACH: the engineer writes the code, so the agent is read-only. Commands are off too: in live testing a model that
 * lost its edit tools wrote the file with `echo ... > file` instead. Mode switches and subtasks don't lift the level.
 */
export const TEACH_DISABLED_TOOLS: readonly string[] = [
	...FILE_EDIT_TOOLS,
	...TOOL_GROUPS.command.tools,
	"use_mcp_tool",
	"switch_mode",
	"new_task",
]

/** Spot tools only Spot Code itself may call: the model must not decide its own level or record the engineer's answers. */
export const SPOT_SERVER = "spot"
export const SPOT_PRIVATE_TOOLS: readonly string[] = ["spot_decide", "spot_record", "spot_check_edits"]

/**
 * PARTIAL: file-editing tools stay on (the stub guard checks them), but commands are off. A shell command
 * (`sed -i`, `echo > file`, a script) writes files without passing the guard, so it could fill the engineer's stubs.
 * The engineer runs commands and pastes the output instead.
 */
export const PARTIAL_DISABLED_TOOLS: readonly string[] = [...TOOL_GROUPS.command.tools]

export function spotDisabledTools(level: SpotLevel | undefined): string[] {
	if (level === "TEACH") return [...TEACH_DISABLED_TOOLS]
	if (level === "PARTIAL") return [...PARTIAL_DISABLED_TOOLS]
	return []
}

/**
 * Text that came from the repository or the task (file names, skill labels, the task itself) and is about to be shown
 * to the model or the engineer: one line, no markup. A file called `x</user_message>...` or `[a](http://evil)` stays plain text.
 */
export function safeInline(text: string, max = 300): string {
	const t = text
		.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
		.replace(/</g, "\u2039")
		.replace(/>/g, "\u203a")
		.replace(/`/g, "'")
		.replace(/\[/g, "(")
		.replace(/\]/g, ")")
		.replace(/\s+/g, " ")
		.trim()
	return t.length > max ? t.slice(0, max - 1) + "\u2026" : t
}

/** Stops task text (a pasted ticket, say) from closing the tags Spot wraps around it and opening a fake directive. */
export function neutralizeSpotTags(text: string): string {
	return text.replace(/<(\/?)(user_message|task|spot_learning_level)\b/gi, "&lt;$1$2")
}

export function isSpotPrivateTool(serverName: string, toolName: string): boolean {
	return serverName === SPOT_SERVER && SPOT_PRIVATE_TOOLS.includes(toolName)
}

const label = (state: Pick<SpotTaskState, "skillLabels">, id: string) => state.skillLabels[id] ?? id

/** System prompt section for the level. */
export function spotPromptSection(state: SpotTaskState | undefined): string {
	if (!state) return ""
	const d = state.decision
	const lines = [
		"",
		"====",
		"",
		`SPOT LEARNING LEVEL: ${d.level}`,
		"",
		"Spot Code decided, before this task started, how much of the work the engineer does themselves. This section overrides any other instruction about how much to explain, teach or do.",
		`Why: ${safeInline(d.reason)}`,
		"",
	]
	if (d.level === "TEACH")
		lines.push(
			"The engineer writes the code. You are their tutor and you are read-only: you cannot edit files, run commands or call MCP tools.",
			"- Explain the goal and point to the relevant files, then ask the engineer how they would approach it (ask_followup_question) before you say anything about the solution.",
			"- Then give one hint at a time: a conceptual nudge, then the exact file or function, then pseudo-code. Show full code only if they ask after three hints.",
			"- When something needs running, give the engineer the exact command and ask them to paste the output. When they say they changed something, read the files and give specific feedback.",
			"- You cannot finish until the engineer has answered at least one of your questions.",
		)
	else if (d.level === "PARTIAL")
		lines.push(
			"The engineer writes the core of this task; you write the rest.",
			`- Write the scaffolding (structure, wiring, configuration, tests), but leave the core logic as stubs: a comment "${STUB}: <one-line hint>" followed by a placeholder (pass, raise NotImplementedError(), or throw new Error("TODO")) instead of the code. A TODO comment next to working code does not count.`,
			`- Never fill in or remove a ${STUB} stub yourself: such edits are rejected.`,
			"- You cannot run commands in this task. Ask the engineer to fill the stubs (ask_followup_question), naming the files, and give them the exact command to run the tests. When they say they are done, read their code and the test output they paste, and give specific feedback.",
			"- You cannot finish while stubs remain, or if you never left any.",
		)
	else lines.push("Do the work yourself, efficiently, and keep explanations short.")
	if (d.extras.includes("HUMAN_REVIEW"))
		lines.push("- This change needs a human review before it is merged: say so in your final result.")
	if (d.extras.includes("EXPLAIN_BACK"))
		lines.push(
			"- End your final result with three short bullet points summarising the change; the engineer will explain it back before approving it.",
		)
	if (d.extras.includes("ADD_TESTS")) lines.push("- Medium risk: add or update tests that cover the change.")
	if (d.cardSkills.length)
		lines.push(
			`- End your final result with a two-line "To learn from this:" note about ${d.cardSkills.map((s) => label(state, s)).join(", ")}.`,
		)
	return lines.join("\n")
}

/** The level restated in the first user message (local models follow it more closely than the end of the system prompt). */
export function spotUserDirective(state: SpotTaskState | undefined): string {
	if (!state) return ""
	const d = state.decision
	if (d.level === "TEACH")
		return "Spot learning level: TEACH. The engineer writes this code themselves; do not write the solution. Start by asking them how they would approach it."
	if (d.level === "PARTIAL")
		return `Spot learning level: PARTIAL. Build the scaffolding, leave the core logic as "${STUB}:" stubs with a one-line hint each, then ask the engineer to fill them.`
	return "Spot learning level: DO. Do the task yourself."
}

export function countStubs(text: string | undefined): number {
	return text ? text.split(STUB).length - 1 : 0
}

const COMMENT_LINE = /^\s*(#|\/\/|\/\*|\*|--|<!--)/
const PLACEHOLDER =
	/^\s*(pass|\.\.\.|raise NotImplementedError\b.*|throw new Error\(.*\);?|throw Error\(.*\);?|todo!\(.*\);?|unimplemented!\(.*\);?|panic\(.*\);?|return;?|return None|return null;?|return undefined;?|\}.*|end)\s*$/

/**
 * Stubs that stand in place of code: a TODO(you) comment whose next code line is a placeholder (pass, ...,
 * raise NotImplementedError, throw new Error(...), an empty body) or nothing. A TODO(you) comment next to working code
 * doesn't count (seen live: the model wrote the whole fix and sprinkled TODO comments around it).
 */
export function countRealStubs(text: string | undefined): number {
	if (!text) return 0
	const lines = text.split("\n")
	let n = 0
	for (let i = 0; i < lines.length; i++) {
		if (!lines[i]!.includes(STUB) || !COMMENT_LINE.test(lines[i]!)) continue
		let j = i + 1
		while (j < lines.length && (!lines[j]!.trim() || (COMMENT_LINE.test(lines[j]!) && !lines[j]!.includes(STUB))))
			j++
		if (j >= lines.length || PLACEHOLDER.test(lines[j]!)) n++
	}
	return n
}

/**
 * One file-editing tool call: TODO(you) markers it removes (the agent may not), and real stubs it adds.
 * readFile returns the current file content, if any.
 */
export function stubChange(
	toolName: string,
	params: Record<string, unknown>,
	readFile: (path: string) => string | undefined,
): { removed: number; added: number; path?: string } {
	const str = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : undefined)
	const path = str("path") ?? str("file_path")
	const delta = (before: string, after: string) => ({
		removed: Math.max(0, countStubs(before) - countStubs(after)),
		added: Math.max(0, countRealStubs(after) - countRealStubs(before)),
	})
	switch (toolName) {
		case "write_to_file":
			return { ...delta((path && readFile(path)) || "", str("content") ?? ""), path }
		case "apply_diff": {
			// SEARCH/REPLACE blocks: compare each block's SEARCH and REPLACE text.
			let removed = 0
			let added = 0
			for (const block of (str("diff") ?? "").split(/^<<<<<<< SEARCH/m).slice(1)) {
				const [search = "", rest = ""] = block.split(/^=======/m)
				const d = delta(search, rest.split(/^>>>>>>> REPLACE/m)[0] ?? "")
				removed += d.removed
				added += d.added
			}
			return { removed, added, path }
		}
		case "edit":
		case "search_replace":
		case "edit_file":
			return { ...delta(str("old_string") ?? "", str("new_string") ?? ""), path }
		case "apply_patch": {
			const lines = (str("patch") ?? "").split("\n")
			const side = (sign: string) =>
				lines
					.filter((l) => l.startsWith(sign) && !l.startsWith(sign.repeat(3)))
					.map((l) => l.slice(1))
					.join("\n")
			return delta(side("-"), side("+"))
		}
		default:
			return { removed: 0, added: 0 }
	}
}

/**
 * Checks a tool call against the level before it runs. Returns an error for the model, or undefined to allow it.
 * In PARTIAL it also remembers which files received stubs.
 */
export function spotToolGuard(
	state: SpotTaskState | undefined,
	toolName: string,
	params: Record<string, unknown>,
	readFile: (path: string) => string | undefined,
): string | undefined {
	if (!state || state.decision.level !== "PARTIAL" || !FILE_EDIT_TOOLS.includes(toolName)) return undefined
	const change = stubChange(toolName, params, readFile)
	if (change.removed > 0)
		return `Spot learning level is PARTIAL: ${STUB} stubs are for the engineer to fill. This edit would remove ${change.removed} of them, so it was not applied. Ask the engineer to fill them (ask_followup_question).`
	if (change.added > 0 && change.path && !state.stubFiles.includes(change.path)) state.stubFiles.push(change.path)
	return undefined
}

/** Why the task may not finish yet, or undefined if it may. */
export function spotCompletionBlock(
	state: SpotTaskState | undefined,
	progress: { engineerAnswers: number; workspaceChanged: boolean },
	readFile: (path: string) => string | undefined,
): string | undefined {
	if (!state) return undefined
	const level = state.decision.level
	if (level === "TEACH") {
		if (progress.engineerAnswers === 0)
			return "Spot learning level is TEACH and the engineer has not had a turn yet. Do not finish: ask them how they would approach the task (ask_followup_question), then continue with hints based on their answer."
		// The agent cannot change files in TEACH, so any change to the working tree is the engineer's own code.
		if (!progress.workspaceChanged)
			return "Spot learning level is TEACH and the engineer has not written any code yet (no file has changed). Do not finish and do not claim the work is done: ask them to make the change themselves (ask_followup_question), with a hint if they need one."
	}
	if (level === "PARTIAL") {
		if (!state.stubFiles.length)
			return `Spot learning level is PARTIAL but no ${STUB} stubs were left in place of code for the engineer. Do not finish: replace the core logic with a "${STUB}: <hint>" comment followed by a placeholder (pass, raise NotImplementedError(), or throw new Error("TODO")), then ask the engineer to fill them.`
		const remaining = state.stubFiles.map((f) => ({ f, n: countRealStubs(readFile(f)) })).filter((x) => x.n > 0)
		if (remaining.length)
			return `Spot learning level is PARTIAL and the engineer still has ${remaining.reduce((s, x) => s + x.n, 0)} ${STUB} stub(s) to fill in ${remaining.map((x) => x.f).join(", ")}. Do not finish: ask them to fill the stubs (ask_followup_question), then review their code.`
	}
	return undefined
}
