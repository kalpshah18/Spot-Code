// Facts about the repository, read with git and the file system: per-file bug history, tests, coverage, team rules.
import { execFileSync } from "child_process"
import * as fs from "fs"
import * as path from "path"

import { resolveRules, type FileStat, type TeamRules } from "@spot-code/learning-core"

const BUG_FIX = /\b(fix(es|ed)?|bug(fix)?|hotfix|revert|regression)\b/i

function git(repo: string, args: string[]): string | undefined {
	try {
		return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15_000 })
	} catch {
		return undefined
	}
}

export function isGitRepo(repo: string | undefined): repo is string {
	return !!repo && fs.existsSync(repo) && git(repo, ["rev-parse", "--is-inside-work-tree"])?.trim() === "true"
}

/** Team rules from <repo>/.spot/rules.json, merged over the defaults. */
export function loadRules(repo: string | undefined): { rules: TeamRules; source: string } {
	if (repo) {
		const file = path.join(repo, ".spot", "rules.json")
		if (fs.existsSync(file)) return { rules: resolveRules(JSON.parse(fs.readFileSync(file, "utf8"))), source: file }
	}
	return { rules: resolveRules(), source: "defaults" }
}

/** Line coverage per file from an Istanbul-style coverage/coverage-summary.json, if the repo has one. */
function coverageReport(repo: string): Map<string, number> | undefined {
	const file = path.join(repo, "coverage", "coverage-summary.json")
	if (!fs.existsSync(file)) return undefined
	try {
		const data = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, { lines?: { pct?: number } }>
		const out = new Map<string, number>()
		for (const [k, v] of Object.entries(data)) {
			if (k === "total" || typeof v?.lines?.pct !== "number") continue
			out.set(path.isAbsolute(k) ? path.relative(repo, k) : k, v.lines.pct)
		}
		return out
	} catch {
		return undefined
	}
}

/**
 * Per-file facts for the risk check. Without a git repo every value stays unknown (and the risk check rounds up).
 * hasTests: a tracked test file named after the file or its folder (test_refund.py, refund.test.ts, test_reports.py).
 */
export function fileStats(repo: string | undefined, files: string[], rules: TeamRules, now = Date.now()): FileStat[] {
	if (!isGitRepo(repo)) return files.map((f) => ({ path: f }))
	const since = new Date(now - rules.buggyFileWindowDays * 86400_000).toISOString()
	const tracked = (git(repo, ["ls-files"]) ?? "").split("\n").filter(Boolean)
	const tests = tracked.filter((f) => /(^|\/)(tests?|__tests__|spec)\/|(^|[._/-])(test|spec)[._-]|[._-](test|spec)\.[a-z]+$/i.test(f))
	const coverage = coverageReport(repo)
	return files.map((f) => {
		const log = git(repo, ["log", `--since=${since}`, "--format=%s", "--", f])
		const stem = path.basename(f).replace(/\.[^.]+$/, "").toLowerCase()
		const folder = path.basename(path.dirname(f)).toLowerCase()
		const stat: FileStat = {
			path: f,
			...(log !== undefined ? { bugFixCommits: log.split("\n").filter((m) => BUG_FIX.test(m)).length } : {}),
			// A test named after the file (test_refund.py) or after its folder (test_reports.py for reports/revenue.sql).
			hasTests: tests.some((t) => t !== f && [stem, folder].some((k) => k && k !== "." && path.basename(t).toLowerCase().includes(k))),
		}
		const pct = coverage?.get(f)
		return pct !== undefined ? { ...stat, coveragePercent: pct } : stat
	})
}
