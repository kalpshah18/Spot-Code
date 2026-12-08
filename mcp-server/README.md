# Spot Code MCP server

Spot Code's learning engine as an [MCP](https://modelcontextprotocol.io) server. Spot Code (the Roo Code fork in
`../roo-code`) starts it over stdio; any other MCP client can use it the same way. The engine itself is
`../packages/learning-core`, used unchanged.

## Tools

| Tool | What it does |
|---|---|
| `spot_info` | Status and version. |
| `spot_decide` | TEACH / GUIDE / DO for a task, from its concepts, the engineer's skill per concept, familiarity, risk, deadline and remaining learning budget. Returns the mode, modifiers, reasons and what would change the decision. Deterministic. |

Numeric arguments sent as strings (`"0.2"`) are accepted, because local models do this; anything that is not a
number is rejected.

## Develop

Plain Node, no Roo build needed (Node 20 / pnpm 10.8.1; on this workstation run inside `node:20.19.2-bookworm`):

    cd ../packages/learning-core && pnpm install
    cd ../../mcp-server && pnpm install
    pnpm test          # in-memory MCP client against the server
    pnpm typecheck
    pnpm build         # -> dist/spot-mcp.cjs, a single self-contained file (no node_modules needed to run it)

## Connect it to Spot Code

Spot Code reads global MCP servers from
`<code-server data>/User/globalStorage/spot-code.spot-code/settings/mcp_settings.json`
(see `mcp_settings.example.json`), or per project from `.roo/mcp.json`. On this setup the repo is mounted at
`/home/coder/coding-agent`, so the entry is:

    { "mcpServers": { "spot": { "command": "node", "args": ["/home/coder/coding-agent/mcp-server/dist/spot-mcp.cjs"],
                                "alwaysAllow": ["spot_info", "spot_decide"] } } }

After `pnpm build`, reload the window (or restart code-server) so Spot Code restarts the server.
`../tools/spot-e2e/mcp-check.cjs` checks the whole path live: Spot Code starts the server and the model calls both tools.

## What MCP can and cannot do here

Spot Code's MCP client (Roo 3.53) offers servers no capabilities: a server cannot ask the user questions
(elicitation), call the model (sampling), remove the agent's tools or stop it from finishing, and its
`instructions` are not added to the prompt. So every call happens because the model chose to make it, with
arguments the model chose. Anything that must be enforced needs a hook in the client.
