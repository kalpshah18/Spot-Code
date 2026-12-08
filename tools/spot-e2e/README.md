# Spot Code live checks

Drive the real extension in code-server with headless Chrome against the local model. These are live runs (the
model's replies vary), not unit tests; they need the `vscode` container, the root dependencies installed in
`roo-code/`, and the code-server password in `~/gate/pass.txt`.

| Script | What it checks |
|---|---|
| `run-hook.cjs teach\|partial\|do` | The enforcement hook with a scripted engineer, in `/home/coder-test/shop`: TEACH (agent read-only, engineer writes the code), PARTIAL (real `TODO(you)` stubs only the engineer fills, explain-back), DO (urgent incident, explain-back). |
| `live-decide.cjs` | The model asks the Spot server for a decision on a real task. |
| `mcp-check.cjs` | Spot Code has the `spot` MCP server connected and the model can call it. |

The shop repository is created by `node ../../mcp-server/scripts/demo.mjs /home/coder-test/shop` (inside the
container). Reset it between runs with `git checkout . && git clean -fd`. Every run writes real decisions and budget
use to the engineer's Spot data (`~/.spot-code` in the container); move it aside after testing.
