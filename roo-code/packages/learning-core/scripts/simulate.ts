// Prints a closed-loop run of engine + ledger against a toy learner (see test/sim.ts). Run: pnpm simulate [seed]
import { simulate } from "../test/sim.js"

const seed = Number(process.argv[2] ?? 42)
const { tasks } = simulate({ seed })
const pad = (s: string | number, w: number) => String(s).padEnd(w)
console.log(
	pad("task", 5) +
		pad("day", 4) +
		pad("concept", 14) +
		pad("mode", 7) +
		pad("probe", 6) +
		pad("modifiers", 42) +
		pad("true", 6) +
		pad("est", 6) +
		"evid",
)
for (const t of tasks)
	console.log(
		pad(t.n, 5) +
			pad(t.day, 4) +
			pad(t.concept, 14) +
			pad(t.mode, 7) +
			pad(t.probed ? "yes" : "", 6) +
			pad(t.modifiers.join(",") || "-", 42) +
			pad(t.trueSkill.toFixed(2), 6) +
			pad(Number.isNaN(t.estimate) ? "-" : t.estimate.toFixed(2), 6) +
			t.evidence.toFixed(1),
	)
const byWeek = [0, 1, 2, 3].map((w) => tasks.filter((t) => Math.floor(t.day / 7) === w))
console.log("\nmodes per week:")
for (const [i, wk] of byWeek.entries())
	console.log(
		`  week ${i + 1}: ` +
			["TEACH", "GUIDE", "DO"].map((m) => `${m} ${wk.filter((t) => t.mode === m).length}`).join("  "),
	)
const last = byWeek[3]!.filter((t) => !Number.isNaN(t.estimate))
const mae = last.reduce((s, t) => s + Math.abs(t.estimate - t.trueSkill), 0) / Math.max(1, last.length)
console.log(`probes asked: ${tasks.filter((t) => t.probed).length} of ${tasks.length} tasks`)
console.log(`mean |estimate - true skill| in week 4: ${mae.toFixed(3)}`)
