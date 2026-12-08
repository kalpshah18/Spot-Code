// Spot Code MCP server. Exposes the learning engine to MCP clients (Spot Code first, any MCP agent later).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { decide, resolvePolicy, type DecisionInput } from "@spot-code/learning-core"
import { z } from "zod"

export const SERVER_NAME = "spot"
export const SERVER_VERSION = "0.1.0"

// Local models often send numbers as strings ("0.2"); accept those, still reject anything that is not a number.
const num = () => z.coerce.number().refine(Number.isFinite, "must be a number")
const unit = num().pipe(z.number().min(0).max(1))

/** Tool input for spot_decide: the engine's DecisionInput, with sensible defaults for what a caller may not know. */
export const decideInputShape = {
	taskId: z.string().default("task"),
	concepts: z
		.array(
			z.object({
				concept: z.string().min(1).describe("Concept id, e.g. sql-queries"),
				weight: unit.default(1).describe("How central the concept is to this task, 0..1"),
				teamRelevance: unit.default(0.7).describe("How much the team relies on this concept, 0..1"),
			}),
		)
		.describe("The task's concepts"),
	skills: z
		.record(
			z.string(),
			z.object({
				mastery: unit,
				evidence: num().pipe(z.number().min(0)),
				delegationStreak: num().pipe(z.number().int().min(0)).default(0),
				daysSinceProbe: num().pipe(z.number().min(0)).optional(),
			}),
		)
		.default({})
		.describe("What is known about the engineer per concept; leave a concept out if nothing is known"),
	familiarity: unit.default(0.5).describe("Engineer's familiarity with this part of the codebase, 0..1"),
	risk: unit.default(0.2).describe("Risk of the change, 0..1"),
	riskTags: z.array(z.string()).default([]),
	deadline: z
		.object({ hoursUntilDue: num(), estimatedWorkHours: num().pipe(z.number().min(0)) })
		.nullable()
		.default(null)
		.describe("null if unknown"),
	remainingBudgetMinutes: num().pipe(z.number().min(0)).default(120).describe("Learning minutes left this week"),
}

export function createSpotServer(): McpServer {
	const server = new McpServer(
		{ name: SERVER_NAME, version: SERVER_VERSION },
		{
			instructions:
				"Spot Code's learning engine. spot_decide says whether the engineer should learn by doing this task (TEACH), do its core with help (GUIDE), or let the agent do it (DO), and why.",
		},
	)

	server.tool(
		"spot_info",
		"Status of the Spot Code learning server: version and what it can do.",
		{},
		async () => ({
			content: [
				{
					type: "text",
					text: JSON.stringify(
						{
							name: SERVER_NAME,
							version: SERVER_VERSION,
							status: "ok",
							tools: ["spot_info", "spot_decide"],
							about: "Decides per task whether to teach, guide or do the work, from deadline, risk, skill and learning budget.",
						},
						null,
						2,
					),
				},
			],
		}),
	)

	server.tool(
		"spot_decide",
		"Decide how much of a task the engineer should do themselves: TEACH, GUIDE or DO, with the reasons and what would change the decision. Deterministic: the same input always gives the same answer.",
		decideInputShape,
		async (args) => {
			const input: DecisionInput = {
				taskId: args.taskId,
				concepts: args.concepts,
				skills: args.skills,
				familiarity: args.familiarity,
				risk: args.risk,
				riskTags: args.riskTags,
				deadline: args.deadline,
				budget: { remainingMinutes: args.remainingBudgetMinutes },
				provenance: { concepts: "observed", risk: "observed", familiarity: "observed" },
			}
			try {
				const d = decide(input, resolvePolicy())
				const summary = {
					mode: d.mode,
					modifiers: d.modifiers,
					focusConcepts: d.focusConcepts,
					estLearningMinutes: d.estLearningMinutes,
					confidence: d.confidence,
					reasons: d.reasons,
					counterfactuals: d.counterfactuals,
				}
				return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }] }
			} catch (e) {
				return { isError: true, content: [{ type: "text", text: `Invalid input: ${(e as Error).message}` }] }
			}
		},
	)

	return server
}
