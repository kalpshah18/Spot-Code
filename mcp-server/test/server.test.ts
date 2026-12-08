import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { describe, expect, it } from "vitest"

import { createSpotServer, SERVER_VERSION } from "../src/server.js"

async function connected() {
	const [clientT, serverT] = InMemoryTransport.createLinkedPair()
	await createSpotServer().connect(serverT)
	const client = new Client({ name: "test", version: "0" })
	await client.connect(clientT)
	return client
}

const text = (r: any) => JSON.parse(r.content[0].text)

describe("spot MCP server", () => {
	it("lists its tools with input schemas", async () => {
		const client = await connected()
		const { tools } = await client.listTools()
		expect(tools.map((t) => t.name).sort()).toEqual(["spot_decide", "spot_info"])
		const decideTool = tools.find((t) => t.name === "spot_decide")!
		expect(Object.keys((decideTool.inputSchema as any).properties)).toEqual(
			expect.arrayContaining(["concepts", "skills", "risk", "deadline", "remainingBudgetMinutes"]),
		)
	})

	it("spot_info reports status", async () => {
		const client = await connected()
		expect(text(await client.callTool({ name: "spot_info", arguments: {} }))).toMatchObject({
			status: "ok",
			version: SERVER_VERSION,
		})
	})

	it("spot_decide teaches a beginner with time and budget", async () => {
		const client = await connected()
		const d = text(
			await client.callTool({
				name: "spot_decide",
				arguments: {
					concepts: [{ concept: "sql-queries", weight: 1, teamRelevance: 0.9 }],
					skills: { "sql-queries": { mastery: 0.2, evidence: 5 } },
					familiarity: 0.3,
					deadline: { hoursUntilDue: 72, estimatedWorkHours: 4 },
					remainingBudgetMinutes: 100,
				},
			}),
		)
		expect(d.mode).toBe("TEACH")
		expect(d.modifiers).toContain("PREDICT_FIRST")
		expect(d.reasons.length).toBeGreaterThan(0)
	})

	it("spot_decide does the work when the deadline is critical", async () => {
		const client = await connected()
		const d = text(
			await client.callTool({
				name: "spot_decide",
				arguments: {
					concepts: [{ concept: "auth" }],
					risk: 0.85,
					deadline: { hoursUntilDue: 4.5, estimatedWorkHours: 4 },
				},
			}),
		)
		expect(d.mode).toBe("DO")
		expect(d.modifiers).toContain("EXPLAIN_BACK_REQUIRED")
	})

	it("accepts numbers sent as strings (seen live from a local model)", async () => {
		const client = await connected()
		const d = text(
			await client.callTool({
				name: "spot_decide",
				arguments: {
					concepts: [{ concept: "sql-queries", weight: "1", teamRelevance: "0.9" }],
					skills: { "sql-queries": { mastery: "0.2", evidence: "5" } },
					familiarity: "0.3",
					risk: "0.2",
					deadline: { hoursUntilDue: "72", estimatedWorkHours: "4" },
				},
			}),
		)
		expect(d.mode).toBe("TEACH")
	})

	it("still rejects values that are not numbers", async () => {
		const client = await connected()
		await expect(
			client.callTool({ name: "spot_decide", arguments: { concepts: [], risk: "high" } }),
		).rejects.toThrow(/Invalid arguments/)
	})

	it("rejects invalid input instead of guessing", async () => {
		const client = await connected()
		await expect(client.callTool({ name: "spot_decide", arguments: { concepts: [], risk: 3 } })).rejects.toThrow(
			/Invalid arguments for tool spot_decide/,
		)
	})
})
