// Spot Code: what the sessions sidebar shows about the chat in the editor area.
import type { SpotSessionsSnapshot } from "@roo-code/types"
import { TaskStatus } from "@roo-code/types"

import type { Task } from "../task/Task"

export function buildSessionsSnapshot(chatOpen: boolean, task: Task | undefined): SpotSessionsSnapshot {
	if (!task) return { chatOpen }

	const usage = task.getTokenUsage()
	let contextWindow = 0
	try {
		contextWindow = task.api.getModel().info.contextWindow ?? 0
	} catch {
		// No model configured yet: the sidebar shows no context bar.
	}

	let mode = ""
	try {
		mode = task.taskMode
	} catch {
		// The mode is not ready yet (the task is still starting).
	}

	const status = task.taskStatus
	const decision = task.getSpotState()?.decision

	return {
		chatOpen,
		current: {
			taskId: task.taskId,
			title: task.metadata?.task ?? "",
			mode,
			status: status === TaskStatus.Interactive ? "waiting" : status === TaskStatus.Running ? "running" : "idle",
			tokensIn: usage.totalTokensIn,
			tokensOut: usage.totalTokensOut,
			cacheReads: usage.totalCacheReads ?? 0,
			cacheWrites: usage.totalCacheWrites ?? 0,
			totalCost: usage.totalCost,
			contextTokens: usage.contextTokens,
			contextWindow,
			spot: decision ? { level: decision.level, reason: decision.reason, extras: decision.extras } : undefined,
		},
	}
}
