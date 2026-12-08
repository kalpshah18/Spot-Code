# Adaptive router (MCP server)

Decides, per task, whether the coding assistant should **Teach**, give **Partial** help, or **Do** the work,
based on the engineer's skill scores, the deadline, the team's learning budget and the task's risk.
Roo Code calls it over MCP; all routing logic lives here, so the Roo fork only needs config.

## Setup

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python -m pytest tests      # 18 tests, no Ollama needed
.\.venv\Scripts\python demo.py              # prints the five demo scenarios
.\.venv\Scripts\python smoke_test.py        # starts the server over stdio and calls decide_mode
```

On Windows, if the import fails with "The filename or extension is too long", create the venv in a short path
(for example `C:\venvs\router`).

Ollama is optional. With it running (`ollama pull qwen2.5-coder:7b`), topic tagging, hour estimates, risk
classification and quick-check questions use the LLM. Without it, or with `ROUTER_LLM=off`, keyword fallbacks
are used. Every response says which source was used in `sources`.

## Hooking it into Roo Code

Add the server to Roo's MCP settings (project file `.roo/mcp.json`, or the global MCP settings from Roo's MCP panel):

```json
{
  "mcpServers": {
    "adaptive-router": {
      "command": "C:\\path\\to\\.venv\\Scripts\\python.exe",
      "args": ["C:\\path\\to\\routing-mcp\\server.py"],
      "env": { "ROUTER_DB": "C:\\path\\to\\router.db" }
    }
  }
}
```

The server's instructions tell the agent the workflow: call `decide_mode` first, switch to the returned
`roo_mode`, follow `agent_instructions`, and call `log_outcome` at the end. `roo_modes` in the config maps
teach / partial / do to Roo mode slugs (defaults: `teach`, `partial`, `code`). `roomodes.example.json` is a
starting point for the two custom modes; check the field names against your Roo version.

For a live demo, seed a database with the demo engineer (`junior-1`):

```powershell
.\.venv\Scripts\python demo.py --seed router.db
```

## Tools

| Tool | When | What it does |
| --- | --- | --- |
| `decide_mode` | Start of a task | Tags skills, estimates hours, scores risk, runs the decision tree. Returns the mode, a one-line reason, safeguards and the learning budget left. |
| `answer_quick_check` | If `decide_mode` returned `awaiting_quick_check` | Records the engineer's answer; a correct one adds +0.1 and usually leads to Do. |
| `check_progress` | About halfway through the planned hours | If the engineer is behind, steps down one level and saves a learning card. |
| `recheck_risk` | Before commit | Scores risk again on the files actually changed; only ever raises it. |
| `log_outcome` | End of a task | Updates skill scores (+0.1 taught, +0.2 with hints, +0.3 solo), pace multipliers, budget and learning cards. |
| `report_bug` | A bug is traced back later | Lowers that skill's score by 0.15. |
| `get_profile` | Any time | Skill scores, pace, budget, open learning cards, recent tasks. |

## Files

| File | Contents |
| --- | --- |
| `server.py` | MCP tools (thin wrappers) |
| `router/decide.py` | The decision tree, as a pure function |
| `router/engine.py` | Full flow: tag, estimate, risk, decide, and the updates after a task |
| `router/risk.py` | Tripwires and points |
| `router/timeest.py` | Baseline hours, hours per mode, working hours left, pace calibration |
| `router/mastery.py` | Score fading and evidence |
| `router/llm.py` | Ollama calls with JSON output, plus keyword fallbacks |
| `router/store.py` | SQLite learner store |
| `router/config.py` | Defaults; override any of them in `team_config.json` |

## Choices made where the spec was open

- The mid-task check runs after 50% of the **planned hours for the mode**, not 50% of usable time,
  and counts the engineer as behind if progress is under 0.6x what the elapsed time implies.
- A skill with no record starts from the engineer's average in the same area (e.g. frontend), else 0.
- Learning budget resets every Monday. Open tasks reserve their planned learning hours; finished ones count actual hours.
- Do mode records no skill evidence and does not refresh "last used", because the AI did the work.
