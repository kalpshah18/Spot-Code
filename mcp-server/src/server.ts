// Spot Code MCP server: the routing tree, the learner store and the engineer's profile, for any MCP client.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { DEFAULT_SKILLS } from "@spot-code/learning-core"
import { z } from "zod"

import { loadRules } from "./repo.js"
import { checkEdits, decideTask, profile, recordOutcome } from "./spot.js"

export const SERVER_NAME = "spot"
export const SERVER_VERSION = "0.3.0"

// Local models often send numbers and booleans as strings; accept those, still reject anything else.
const num = () => z.coerce.number().refine(Number.isFinite, "must be a number")
const bool = () => z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")])
const SKILL_LIST = DEFAULT_SKILLS.map((s) => s.id).join(", ")

// The JSON is always the last content block, on its own. The summary line (which quotes file names from the repository)
// is a separate block before it, so nothing in it can be mistaken for part of the JSON.
const json = (value: unknown, lead?: string) => ({
	content: [
		...(lead ? [{ type: "text" as const, text: lead }] : []),
		{ type: "text" as const, text: JSON.stringify(value, null, 2) },
	],
})
const failure = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: (e as Error).message }] })

export function createSpotServer(): McpServer {
	const server = new McpServer(
		{ name: SERVER_NAME, version: SERVER_VERSION },
		{
			instructions:
				"Spot Code decides per task whether the engineer learns by doing it (TEACH), writes its core on an AI skeleton (PARTIAL), or lets the AI do it (DO). Call spot_decide before starting a task, follow the level, and call spot_record afterwards with what the engineer showed.",
		},
	)

	server.tool(
		"spot_info",
		"Status and version of the Spot Code learning server, and the team's skill list for a repository.",
		{ repoPath: z.string().optional() },
		async (args) => {
			try {
				const { rules, source } = loadRules(args.repoPath)
				return json({
					name: SERVER_NAME,
					version: SERVER_VERSION,
					status: "ok",
					tools: ["spot_info", "spot_decide", "spot_record", "spot_profile", "spot_check_edits"],
					rules: source,
					skills: rules.skills,
				})
			} catch (e) {
				return failure(e)
			}
		},
	)

	server.tool(
		"spot_decide",
		`Decide whether the engineer should do this task themselves (TEACH), write its core on an AI skeleton (PARTIAL), or let the AI do it (DO), with a one-line reason. Tag the task with 1-3 skills from this list only: ${SKILL_LIST}. Mark a skill central if the task is mainly about it. Risk, skill scores, usable time and budget are computed by the server.`,
		{
			engineer: z.string().optional().describe("Engineer id; default 'me'"),
			repoPath: z.string().optional().describe("Absolute path of the repository, for git history and team rules"),
			task: z.object({
				id: z.string().optional(),
				description: z.string().min(1),
				skills: z
					.array(z.object({ skill: z.string(), central: bool().optional() }))
					.min(1)
					.describe("1-3 skills from the team's list"),
				deadline: z
					.union([z.number(), z.string()])
					.optional()
					.describe('ISO date-time, a number of working hours left, or "none"'),
				ticketEstimateHours: num().optional(),
				aiHoursGuess: num().optional().describe("Your guess of the hours if the AI does it"),
				size: z.enum(["S", "M", "L"]).optional(),
				labels: z.array(z.string()).optional(),
				files: z.array(z.string()).optional().describe("Files the change will touch, relative to the repository"),
				publicApiChange: bool().optional(),
				canRollBack: bool().optional(),
			}),
		},
		async (args) => {
			try {
				const r = decideTask(args)
				const d = r.decision
				return json(
					{
						level: d.level,
						extras: d.extras,
						reason: d.reason,
						quizSkill: d.quizSkill,
						cardSkills: d.cardSkills,
						steps: d.steps,
						hours: d.hours,
						risk: { level: d.risk.level, tripwires: d.risk.tripwires, points: d.risk.points, unknown: d.risk.unknown, roundedUp: d.risk.roundedUp },
						counterfactuals: d.counterfactuals,
						taskId: d.taskId,
						inputs: r.inputs,
					},
					r.summary,
				)
			} catch (e) {
				return failure(e)
			}
		},
	)

	server.tool(
		"spot_record",
		"Record what the engineer showed: quiz and check answers, hints used, explain-back score, own code tests. Only record answers the engineer actually gave you; never answer for them. When the task is finished, call it with taskId and taskCompleted: true, which charges the learning budget once.",
		{
			engineer: z.string().optional(),
			repoPath: z.string().optional(),
			taskId: z.string().optional(),
			events: z.array(
				z.discriminatedUnion("kind", [
					z.object({ kind: z.enum(["quiz", "check", "prediction"]), skill: z.string(), correct: bool() }),
					z.object({ kind: z.literal("explain_back"), skill: z.string(), score: num().pipe(z.number().min(0).max(1)) }),
					z.object({ kind: z.literal("hint"), skill: z.string(), rungsUsed: num().pipe(z.number().int().min(0)), maxRungs: num().pipe(z.number().int().min(1)), solved: bool() }),
					z.object({ kind: z.literal("own_code_tests"), skill: z.string(), passed: bool() }),
				]),
			),
			taskCompleted: bool().optional(),
			explanation: z.string().max(5000).optional().describe("The engineer's own explain-back text, stored with the task"),
			learningHours: num().pipe(z.number().min(0)).optional(),
		},
		async (args) => {
			try {
				return json(recordOutcome(args))
			} catch (e) {
				return failure(e)
			}
		},
	)

	server.tool(
		"spot_check_edits",
		"Check the files a task actually changed against the team's tripwires (payments, auth, migrations, ...). Read-only. Spot Code calls it when a task ends, because the risk check before the task only knows the files that were predicted.",
		{ repoPath: z.string().optional(), files: z.array(z.string()).max(500) },
		async (args) => {
			try {
				return json(checkEdits(args))
			} catch (e) {
				return failure(e)
			}
		},
	)

	server.tool(
		"spot_profile",
		"The engineer's skill scores (with the evidence behind them), learning budget for this week, and recent decisions. Everything is stored locally.",
		{ engineer: z.string().optional(), repoPath: z.string().optional() },
		async (args) => {
			try {
				return json(profile(args))
			} catch (e) {
				return failure(e)
			}
		},
	)

	return server
}
