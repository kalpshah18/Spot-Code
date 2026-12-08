// Entry point: serve Spot Code's learning engine over stdio (how Spot Code and most MCP clients start local servers).
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"

import { createSpotServer } from "./server.js"

async function main() {
	const server = createSpotServer()
	await server.connect(new StdioServerTransport())
	// stdout carries the protocol; log to stderr only.
	console.error("[spot-mcp] ready on stdio")
}

main().catch((e) => {
	console.error("[spot-mcp] failed to start:", e)
	process.exit(1)
})
