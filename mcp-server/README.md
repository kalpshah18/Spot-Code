# Spot Code MCP server

Spot Code's learning engine as an [MCP](https://modelcontextprotocol.io) server. Spot Code (the Roo Code fork in
`../roo-code`) starts it over stdio; any other MCP client can use it the same way. The engine itself is
`../packages/learning-core`, used unchanged.

## Tools

| Tool | What it does |
|---|---|
| `spot_decide` | Teach / Partial / Do for a task (the routing tree in `../packages/learning-core/src/tree.ts`), with a one-line reason, every step, hours, risk breakdown and what would change it. The model supplies the description, 1-3 skills from the team's list, files, deadline and estimate; the server computes risk (paths, labels, git history, tests, coverage), skill scores, usable time and budget. |
| `spot_record` | What the engineer showed: quiz and check answers, hints, explain-back score, own tests. `taskCompleted: true` charges the learning budget once, records AI-done work for Do tasks, and updates the engineer's learning pace (below). |
| `spot_profile` | Skill scores with the number of observations behind them, this week's budget, learning pace, recent decisions. |
| `spot_info` | Status and version. |

Data is local, one folder per engineer under `$SPOT_DATA_DIR` (default `~/.spot-code`). Team rules: `.spot/rules.json`
in the repository, merged over the defaults in `../packages/learning-core/src/rules.ts`.

## Learning pace

The Teach / Partial hours assume a typical engineer. Each engineer has a pace (1 = typical, 1.5 = learning takes half as
long again), kept in `pace.json` in their data folder and passed to the routing tree, so their extra learning hours (and
so what fits the deadline and budget) match how they actually work.

When a Teach or Partial task is completed for the first time, the server compares the learning it took with the
estimate at pace 1 and moves the pace 20% of the way towards it (`pace = 0.8·pace + 0.2·observed`, kept in
[0.5, 2]). The learning it took is `learningHours` if the client sends it; otherwise it is timed: working hours from
the decision to completion × the usable fraction − the AI's hours. Tasks with under 0.25h of estimated learning, or
that took less than half the lowest pace or more than twice the highest (left open, abandoned), are skipped. Do tasks
never change it. Rules: `paceAlpha` (0 turns it off), `paceMin`, `paceMax`, `paceMinLearningHours`.

## Demo

    node scripts/demo.mjs            # in this folder, after pnpm build

Starts the built server over stdio (as Spot Code does), creates a small shop repo with real git history, and walks one
new engineer through: quiz then Teach, growth to Partial, a risky payments bug (Partial with review and explain-back),
a production incident (Do with review), and mastery (Do). Only the engineer's answers are scripted; every decision,
score, risk point and hour is computed by the server. `../tools/spot-e2e/live-decide.cjs` runs the same kind of task
live in Spot Code with the local model.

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
                                "alwaysAllow": ["spot_info", "spot_profile"],
                                "disabledTools": ["spot_decide", "spot_record"] } } }

After `pnpm build`, reload the window (or restart code-server) so Spot Code restarts the server.
`../tools/spot-e2e/mcp-check.cjs` checks the connection live; `live-decide.cjs` runs a real task decision live.

## Enforcement lives in Spot Code

A live test of the server on its own (2026-12-08) showed why: the local model called `spot_decide` correctly, then
answered both quizzes itself through `spot_record` and wrote the whole fix although the level was Partial. So:

- Spot Code calls `spot_info`, `spot_decide` and `spot_record` itself, for every top-level task
  (`../roo-code/src/core/spot/`). The model only tags the task (skills from the team's list, files from the repo).
- `spot_decide` and `spot_record` are hidden from the model (`disabledTools` in the MCP settings) and refused if it
  calls them anyway. The model can still read `spot_profile`.
- Spot Code enforces the level: TEACH is read-only for the agent and needs a change by the engineer before it can end;
  PARTIAL needs real `TODO(you)` stubs in place of code, which only the engineer may fill; DO with explain-back asks
  the engineer to explain before approving (stored, not graded yet).

## What MCP can and cannot do here

Spot Code's MCP client (Roo 3.53) offers servers no capabilities: a server cannot ask the user questions
(elicitation), call the model (sampling), remove the agent's tools or stop it from finishing, and its
`instructions` are not added to the prompt. So every call happens because the model chose to make it, with
arguments the model chose. Anything that must be enforced needs a hook in the client.
