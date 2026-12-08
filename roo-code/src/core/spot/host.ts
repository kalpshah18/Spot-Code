// Spot Code: connects the learning flow to a Roo task (its chat UI, model and storage).
import * as crypto from "crypto"
import * as path from "path"
import * as vscode from "vscode"

import { Package } from "../../shared/package"
import type { Task } from "../task/Task"
import { SpotStore } from "./store"
import type { SpotHost } from "./spot"

const stores = new Map<string, SpotStore>()

export function spotSettings() {
	const config = vscode.workspace.getConfiguration(Package.name)
	return {
		enabled: config.get<boolean>("learning.enabled", true),
		weeklyBudgetMinutes: Math.max(0, config.get<number>("learning.weeklyBudgetMinutes", 120)),
	}
}

export function spotStoreFor(context: vscode.ExtensionContext): SpotStore {
	const dir = path.join(context.globalStorageUri.fsPath, "spot")
	let store = stores.get(dir)
	if (!store) stores.set(dir, (store = new SpotStore(dir)))
	return store
}

export function createTaskHost(task: Task): SpotHost | undefined {
	const provider = task.providerRef.deref()
	if (!provider) return undefined
	const api = task.api as unknown as { completePrompt?: (prompt: string) => Promise<string> }
	return {
		async ask(question, suggestions) {
			const { text } = await task.ask(
				"followup",
				JSON.stringify({ question, suggest: (suggestions ?? []).map((answer) => ({ answer })) }),
				false,
			)
			await task.say("user_feedback", text ?? "")
			return text ?? ""
		},
		async say(markdown) {
			await task.say("text", markdown)
		},
		complete: typeof api.completePrompt === "function" ? (prompt) => api.completePrompt!(prompt) : undefined,
		now: () => Date.now(),
		newId: () => crypto.randomUUID(),
		cwd: task.cwd,
		taskId: task.taskId,
		store: spotStoreFor(provider.context),
		weeklyBudgetMinutes: spotSettings().weeklyBudgetMinutes,
		log: (message) => provider.log(message),
	}
}
