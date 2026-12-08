// Spot Code: connects the learning flow to a Roo task (its chat UI, model, MCP hub and workspace).
import { execFile } from "child_process"
import { createHash } from "crypto"
import * as fs from "fs"
import * as path from "path"
import { promisify } from "util"
import * as vscode from "vscode"

import { Package } from "../../shared/package"
import { getTaskDirectoryPath } from "../../utils/storage"
import type { Task } from "../task/Task"
import type { SpotHost } from "./hook"
import { SPOT_SERVER, type SpotTaskState } from "./levels"

const run = promisify(execFile)

export function spotSettings() {
	const config = vscode.workspace.getConfiguration(Package.name)
	return {
		enabled: config.get<boolean>("learning.enabled", true),
		engineer: config.get<string>("learning.engineer", "me") || "me",
	}
}

export function spotLayoutSettings() {
	return { autoOpenChat: vscode.workspace.getConfiguration(Package.name).get<boolean>("layout.autoOpenChat", true) }
}

async function listWorkspaceFiles(cwd: string): Promise<string[]> {
	try {
		const { stdout } = await run("git", ["-C", cwd, "ls-files"], { maxBuffer: 8 * 1024 * 1024, timeout: 10_000 })
		return stdout.split("\n").filter(Boolean).slice(0, 2000)
	} catch {
		// Not a git repository: a bounded walk.
		const out: string[] = []
		const walk = (dir: string, depth: number) => {
			if (depth > 4 || out.length >= 500) return
			for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
				if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "dist" || e.name === "build")
					continue
				const p = path.join(dir, e.name)
				if (e.isDirectory()) walk(p, depth + 1)
				else out.push(path.relative(cwd, p))
				if (out.length >= 500) return
			}
		}
		try {
			walk(cwd, 0)
		} catch {}
		return out
	}
}

/**
 * A fingerprint of the working tree: git status plus the diff of tracked files, or file sizes and times outside git.
 * TEACH compares it with the start of the task to see whether the engineer has written anything.
 */
export async function workspaceFingerprint(cwd: string): Promise<string> {
	const hash = createHash("sha256")
	try {
		const opts = { maxBuffer: 32 * 1024 * 1024, timeout: 15_000 }
		hash.update((await run("git", ["-C", cwd, "status", "--porcelain=v1", "-uall"], opts)).stdout)
		hash.update((await run("git", ["-C", cwd, "diff"], opts)).stdout)
		// Untracked files' contents too, so an engineer's new file that is edited again still counts.
		for (const line of (await run("git", ["-C", cwd, "ls-files", "--others", "--exclude-standard"], opts)).stdout
			.split("\n")
			.filter(Boolean)
			.slice(0, 200))
			hash.update(line + ":" + (readWorkspaceFile(cwd, line) ?? ""))
	} catch {
		for (const f of await listWorkspaceFiles(cwd)) {
			try {
				const st = fs.statSync(path.resolve(cwd, f))
				hash.update(`${f}:${st.size}:${st.mtimeMs}\n`)
			} catch {}
		}
	}
	return hash.digest("hex")
}

/** Paths git reports as changed or untracked right now (relative); undefined outside a git repository. */
export async function workspaceChangedFiles(cwd: string): Promise<string[] | undefined> {
	try {
		const { stdout } = await run("git", ["-C", cwd, "status", "--porcelain=v1", "-uall", "-z"], {
			maxBuffer: 32 * 1024 * 1024,
			timeout: 15_000,
		})
		const out: string[] = []
		const parts = stdout.split("\0").filter(Boolean)
		for (let i = 0; i < parts.length; i++) {
			const code = parts[i]!.slice(0, 2)
			out.push(parts[i]!.slice(3))
			if (code.includes("R") || code.includes("C")) i++ // the next entry is the original name
		}
		return out
	} catch {
		return undefined
	}
}

/** Reads a workspace file for the PARTIAL stub checks; undefined if it doesn't exist. */
export function readWorkspaceFile(cwd: string, file: string): string | undefined {
	try {
		return fs.readFileSync(path.resolve(cwd, file), "utf8")
	} catch {
		return undefined
	}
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
		complete: typeof api.completePrompt === "function" ? (p) => api.completePrompt!(p) : undefined,
		async callSpot(tool, args) {
			const hub = provider.getMcpHub()
			if (!hub) throw new Error("MCP is not available")
			const res = await hub.callTool(SPOT_SERVER, tool, args)
			const text = (res.content ?? []).map((c: any) => (c?.type === "text" ? c.text : "")).join("\n")
			if (res.isError) throw new Error(text || `${tool} failed`)
			return text
		},
		listFiles: () => listWorkspaceFiles(task.cwd),
		changedFiles: () => workspaceChangedFiles(task.cwd),
		cwd: task.cwd,
		taskId: task.taskId,
		engineer: spotSettings().engineer,
		log: (m) => provider.log(m),
	}
}

const SPOT_STATE_FILE = "spot-state.json"

/** The level is saved with the task, so resuming a task from history keeps its restrictions. */
export async function saveSpotState(globalStoragePath: string, taskId: string, state: SpotTaskState): Promise<void> {
	const dir = await getTaskDirectoryPath(globalStoragePath, taskId)
	await fs.promises.writeFile(path.join(dir, SPOT_STATE_FILE), JSON.stringify(state), "utf8")
}

/** undefined if the task has no saved level, or the file is unreadable or has no valid level. */
export async function loadSpotState(globalStoragePath: string, taskId: string): Promise<SpotTaskState | undefined> {
	try {
		const dir = await getTaskDirectoryPath(globalStoragePath, taskId)
		const state = JSON.parse(await fs.promises.readFile(path.join(dir, SPOT_STATE_FILE), "utf8")) as SpotTaskState
		return ["TEACH", "PARTIAL", "DO"].includes(state?.decision?.level) && Array.isArray(state.stubFiles) ? state : undefined
	} catch {
		return undefined
	}
}
