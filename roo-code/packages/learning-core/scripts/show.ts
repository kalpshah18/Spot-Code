// Prints the engine's decision for a few situations, to eyeball reasons and explanations.
// Run: pnpm show
import { decide } from "../src/index.js"
import { baseInput } from "../test/fixtures.js"

const cases = {
	"New engineer, no rush": baseInput(),
	"Same, due in 1h of slack": baseInput({ deadline: { hoursUntilDue: 5, estimatedWorkHours: 4 } }),
	"Skilled, but AI did it 4x in a row": baseInput({
		skills: { "sql-joins": { mastery: 0.85, evidence: 10, delegationStreak: 4 } },
	}),
	"Auth change, low skill, critical deadline": baseInput({
		concepts: [{ concept: "jwt-auth", weight: 1, teamRelevance: 0.9 }],
		skills: { "jwt-auth": { mastery: 0.3, evidence: 5, delegationStreak: 0 } },
		risk: 0.85,
		riskTags: ["auth"],
		deadline: { hoursUntilDue: 4.5, estimatedWorkHours: 4 },
	}),
	"Never seen this concept": baseInput({ skills: {} }),
}

for (const [name, input] of Object.entries(cases)) {
	const d = decide(input)
	console.log(`\n=== ${name}`)
	console.log(
		`${d.mode}${d.modifiers.length ? " + " + d.modifiers.join(", ") : ""}  (confidence ${d.confidence}, ~${d.estLearningMinutes} min now${d.deferredMinutes ? `, ${d.deferredMinutes} min later` : ""})`,
	)
	for (const r of d.reasons) console.log(`  - ${r}`)
	for (const c of d.counterfactuals) console.log(`  ↳ would be ${c.wouldBe} ${c.change}`)
}
