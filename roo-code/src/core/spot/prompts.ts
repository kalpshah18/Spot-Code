// Spot Code: what each learning level means for the agent: the system prompt section and the tools it loses.
import type { Decision } from "@spot-code/learning-core"

import { TOOL_GROUPS } from "../../shared/tools"
import { conceptLabel } from "./taxonomy"

/** Tools that change files directly. */
export const FILE_EDIT_TOOLS: readonly string[] = [...TOOL_GROUPS.edit.tools, ...(TOOL_GROUPS.edit.customTools ?? [])]

/**
 * In TEACH the engineer writes the code, so the agent is read-only: no file edits, and no shell commands or MCP tool
 * calls either, because a model that loses its edit tools writes files through the shell instead (seen in testing:
 * `echo "..." > queries.sql`). The agent can still read and search files, and asks the engineer to run things.
 */
export const TEACH_DISABLED_TOOLS: readonly string[] = [
	...FILE_EDIT_TOOLS,
	...TOOL_GROUPS.command.tools,
	"use_mcp_tool",
	// Mode switches and subtasks don't lift the level; in testing the model used them to hunt for a way to write files.
	"switch_mode",
	"new_task",
]

/**
 * A short instruction added to the first user message. Local models follow the end of a long system prompt
 * loosely (in testing, TEACH still produced the full solution at once), so the level is restated where the task is.
 */
export function spotUserDirective(decision: Decision | undefined): string {
	if (!decision) return ""
	const focus = decision.focusConcepts.map(conceptLabel).join(", ") || "the main concepts"
	if (decision.mode === "TEACH")
		return [
			"Spot learning level: TEACH. The engineer will write this code themselves, so do not write the solution.",
			"1. Briefly explain the goal and point to the relevant files.",
			"2. Ask the engineer, with ask_followup_question, how they would approach it before you say anything about the solution.",
			`3. Then give one hint at a time about ${focus}. Show full code only if they ask for it after three hints.`,
			"You cannot finish this task until the engineer has answered at least one of your questions.",
		].join("\n")
	if (decision.mode === "GUIDE")
		return `Spot learning level: GUIDE. Build the scaffolding, but leave the core logic for ${focus} as "TODO(you):" stubs with a one-line hint each, and tell the engineer which stubs to fill.`
	return "Spot learning level: DO. Do the task yourself and keep explanations short."
}

/** Why a TEACH task may not finish yet, or undefined if it may. */
export function spotCompletionBlock(decision: Decision | undefined, engineerAnswers: number): string | undefined {
	if (decision?.mode !== "TEACH" || engineerAnswers > 0) return undefined
	return "Spot learning level is TEACH and the engineer has not had a turn yet. Do not finish: ask them how they would approach the task (ask_followup_question), then continue with hints based on their answer."
}

export function spotDisabledTools(decision: Decision | undefined): string[] {
	return decision?.mode === "TEACH" ? [...TEACH_DISABLED_TOOLS] : []
}

export function spotPromptSection(decision: Decision | undefined): string {
	if (!decision) return ""
	const focus = decision.focusConcepts.map(conceptLabel).join(", ") || "the task's main concepts"
	const has = (m: string) => decision.modifiers.includes(m as never)
	const lines: string[] = [
		"",
		"====",
		"",
		`SPOT LEARNING LEVEL: ${decision.mode}`,
		"",
		"Spot Code decided, before this task started, how much of the work the engineer should do themselves. This section overrides any other instruction about how much to explain or teach.",
		`Focus concepts for this task: ${focus}.`,
		"",
	]
	if (decision.mode === "TEACH") {
		lines.push(
			"The engineer writes the code for this task. You are their tutor. For this task you are read-only: you cannot edit files, run commands or call MCP tools. You can read, list and search files.",
			"- Start by explaining the goal and pointing to the relevant files, then let the engineer make the changes.",
			"- Use a hint ladder: first a conceptual nudge, then point at the exact file or function, then pseudo-code. Show exact code only after three hints, or if the engineer asks for it.",
			"- When something needs running (tests, the app, a query), tell the engineer the exact command and ask them to paste the output.",
			"- After the engineer says they made a change, read the files and give specific feedback.",
		)
		if (has("PREDICT_FIRST"))
			lines.push(
				"- Before you reveal an approach or a result, ask the engineer to predict it first with ask_followup_question, then compare their prediction with the real answer.",
			)
	} else if (decision.mode === "GUIDE") {
		lines.push(
			"The engineer writes the core of this task; you do the rest.",
			`- Write the scaffolding, wiring, configuration and tests yourself, but leave the core logic for the focus concepts (${focus}) as clearly marked stubs: a comment starting with "TODO(you):" and a one-line hint.`,
			"- Tell the engineer exactly which stubs to fill and in which files. When they say they are done, read their code, run the tests, and give specific feedback.",
		)
	} else {
		lines.push(
			"Do the work yourself, efficiently. Keep explanations short: what you changed and why, in a few lines.",
		)
		if (has("EXPLAIN_BACK_REQUIRED"))
			lines.push(
				"- This change is high-risk for this engineer. In your final result, summarise the change in three short bullet points; the engineer will be asked to explain it back before approving it.",
			)
		if (has("DEBRIEF_QUEUED"))
			lines.push(`- End your final result with a two-line note: "To learn from this: ..." about ${focus}.`)
	}
	return lines.join("\n")
}
