# Plan: Spot Code as a thin client over a Spot backend

Status: planned, not built. First written 2026-12-08 after the security review of the core; rewritten the same day
with the target architecture the project owner described.

## The target in one paragraph

The engineer types a prompt and has their files in the editor. **Everything else runs on the Spot backend**: the agent
loop, the LLM calls and the tool-call planning, the learning decision (Teach / Partial / Do), the team rules, the skill
ledger, the quizzes and their grading, the budget and the audit log. The editor extension is a thin client. It sends the
prompt, answers the questions Spot asks, shows what Spot says, and **does the things only the machine with the files can
do**: reads a file when asked, applies an edit, runs a command (after approval), and reports back. File changes
therefore "come to the front end and are implemented in the front end", which is how Claude Code works from the
user's point of view.

```
 Engineer's machine (thin client)              Spot backend (everything else)
 ┌──────────────────────────────┐              ┌─────────────────────────────────────┐
 │ VS Code / CLI / web          │  prompt,     │ Session service (auth, tokens)      │
 │  - chat UI, approvals        │  answers,    │ Agent loop  ──►  LLM provider(s)    │
 │  - tool executor:            │  tool results│   │  system prompt built here       │
 │      read / search / list    │ ───────────► │   ▼                                 │
 │      apply edit (diff)       │              │ Learning engine (learning-core)     │
 │      run command (approved)  │ ◄─────────── │   rules · ledger · risk · budget    │
 │  - sends file changes +      │  say, ask,   │ Enforcement (level, stub guard)     │
 │    who made them             │  tool_request│ Quizzes + grading · audit log       │
 └──────────────────────────────┘  level card  └─────────────────────────────────────┘
```

What stays on the client: the prompt the engineer types, the files, the UI, and the execution of tools on local files.
What is never trusted from the client: the rules, the level, the evidence, the model keys.

## Why this shape (what it fixes)

Most findings in the 2026-12-08 review exist because enforcement and data live next to the thing being constrained:

| Review finding | How the backend answers it |
|---|---|
| Rules read from the repo (#10) | Rules are stored server-side by the team lead; neither the repo nor the agent can edit them |
| Fail-open if Spot is down (#1-3) | There is no "run without Spot": no backend, no agent. The level is session state on the server, so resume cannot lose it |
| `spot_record` trusts its caller (#28), editable ledger (#29), no locking (#30) | One writer (the server), authenticated, transactional. Evidence has provenance (who, which task, which decision) |
| Model sets safety inputs (#5, #6) | The server calls the model, validates the tags, and can run its own checks on the diff (see "Risk from actual edits") |
| PARTIAL stub guard bypassed by commands (#11, #12) | The server sees every proposed edit as a diff before the client does, and never sends a command request in PARTIAL |
| Task text / file names injected into the system prompt (#7, #8) | The system prompt is built only on the server from structured fields; client text is always data |
| Explain-back accepts anything (#19), quiz can be faked (#20, #28) | Quizzes are generated and graded on the server; the answer key never reaches the client before the engineer answers |
| Auto-approve defaults (#35) | Approval policy is set by the team (server), the client only enforces and shows it |

It does **not** fix by itself: the model putting the full solution in chat during TEACH (#15) (needs an output check, see
below), and a local user lying about who typed what (see "Evidence of the engineer's own work").

## Protocol (client ⇄ backend)

One long-lived session over WebSocket (or SSE down + HTTPS up). Every message has a session id, a monotonically increasing
sequence number and an idempotency key, so a dropped connection resumes without repeating a tool call.

Client → server:
- `task.start { prompt, attachments, workspace: { id, git: { branch, dirty paths }, file list (paths only) } }`
- `answer { askId, text | choice }` (to the deadline question, quiz, follow-ups, explain-back)
- `tool.result { callId, ok, output | error }` and `tool.denied { callId }` (engineer refused)
- `workspace.changed { paths, hashes, source: "engineer" | "agent-applied" }` (see evidence section)
- `cancel`, `resume { lastSeq }`

Server → client:
- `say { markdown }` (assistant text, level card, notices), `ask { askId, question, suggestions }`
- `tool.request { callId, tool: read_file | list_files | search | apply_edit | run_command, args, needsApproval }`
- `level { TEACH | PARTIAL | DO, extras, reason, capabilities }` where `capabilities` is the list of tools the session may use. The
  client uses it as a second, local deny list (defense in depth), not as the source of truth
- `done { summary }`

Tool execution contract: the client may only act on `tool.request`s of the current session, validates paths stay inside
the workspace, shows edits and commands for approval according to the team policy, and returns the real result. The server
treats every `tool.result` as untrusted text (it can contain a prompt injection from a file).

## What runs where

| Piece | Today | Target |
|---|---|---|
| Agent loop, system prompt, tool-call planning | In the extension (Roo core) | Backend |
| LLM calls and provider keys | Extension, user's key / local Ollama | Backend (see "Models and keys") |
| Task tagging (skills, files) | Extension asks the model | Backend |
| Decision tree, risk, rules | MCP server on the machine | Backend, same `learning-core` code |
| Ledger, budget, decisions, explanations | `~/.spot-code` files | Backend database |
| Level enforcement, stub guard, completion rules | Extension hooks | Backend (authoritative) + client deny list |
| Quizzes, grading, explain-back scoring | Not built | Backend |
| Reading/writing files, running commands | Extension | Client (the only place that can) |
| Approvals UI, chat UI | Extension | Client |

## Design details worth deciding early

### Risk from actual edits becomes simple
The backend receives every edit as a diff and every `workspace.changed`, so it can run the tripwire and migration checks on
the real changes at the time they are made, not only on files predicted before the task. The end-of-task check added on
2026-12-08 (`spot_check_edits`) is the local stand-in for this.

### Evidence of the engineer's own work
TEACH and PARTIAL depend on knowing the engineer wrote the code. The client reports changes with a `source`. A local user can
fake that, so the backend should not rely on it alone:
- Edits the agent applied are known (the server sent them), so everything else in the diff is attributed to the engineer.
- Stub fills (PARTIAL) are checked by the server against the stub's location and the server's copy of the skeleton.
- Optional: the engineer's tests run in a server-side sandbox on a pushed branch; probes (short quizzes) about their own code.
- Accept that a determined engineer can paste in AI output elsewhere. The goal is learning evidence for honest use, not anti-cheating.

### Output check for TEACH
The model can still write the full solution as chat text. The backend can run a cheap second pass on assistant messages in
TEACH ("does this contain a complete solution to the task?") and replace it with a hint. This needs its own measurement
before it ships (false blocks of legitimate explanations).

### Models and keys
Open tension: the project today runs on local Qwen via Ollama, and a hosted backend cannot reach `localhost`.
Options:
1. **Backend-managed models** (Spot pays or the team brings its key into the backend vault). Simplest, strongest enforcement.
2. **Client-bridged LLM**: the backend sends `llm.request { messages }` to the client, which calls the user's own provider
   (including local Ollama) and returns the completion. Keeps keys on the machine, costs a round trip, and the prompt is
   still assembled and checked on the server. Treat the returned text as untrusted.
3. **Self-hosted backend** (same machine or the team's server) for people who want local models and the architecture.
Recommend building the protocol so 1 and 2 are the same code path with a different "LLM provider" behind the session.

### Privacy and data minimisation
Code leaves the machine, so say exactly what:
- Only files the agent asks to read (plus the path list) are sent; never the whole repo.
- Client-side ignore list (`.spotignore`, `.env`, key files) and secret redaction before anything is sent.
- Show the engineer what was sent for the current task (the "data visibility" panel already on the roadmap).
- Retention limits, encryption in transit and at rest, per-team data residency, deletion on request.
- Task text and explanations are personal data about a person's skills: the engineer can read and export their own data;
  the team lead sees what the team policy allows (aggregates by default).

### Security of the service
- Sign-in (device-code or OAuth), short-lived session tokens scoped to one task, refresh on resume.
- The client never receives rules, other engineers' data, the quiz answer keys, or system prompts.
- Rate limits and size caps per session and per engineer; cap tool-call loops and cost per task.
- Command execution stays behind client-side approval; the default policy asks, the team may relax it per command pattern.
- Defaults are conservative. Auto-approve of everything (today's shipped settings) is not a default.
- Audit log of decisions, tool requests, approvals and overrides (including "just do it"), append-only.
- Prompt injection: file and tool output is always wrapped as data; the model gets no ability to change the level, rules or
  the evidence store (there is no such tool).

### Availability and failure behaviour
Fail closed, as already implemented in the extension: if the backend is unreachable, the task does not start and the client
says so. A running task survives a reconnect by `resume { lastSeq }`. An optional later "offline read-only" mode is a product
decision, not a default.

### Latency
Each tool call costs a round trip. Mitigations: the model's parallel tool calls are sent as one `tool.request` batch,
common reads are prefetched (the task's tagged files), responses are streamed, and large outputs are truncated on the
client before being sent.

### Alternative considered: backend runs the workspace too
Claude Code on the web keeps a copy of the repo in a cloud sandbox, so tools run next to the model and the client only sees
results and diffs. Pros: no tool round trips, strong sandbox, same environment for everyone. Cons: the engineer's local
environment, services and secrets are not there; the repo has to be pushed or synced; much heavier to run. Keep it as a later
second mode. The thin-client protocol above also fits it (the "tool executor" is then in the cloud).

## Phases

0. **Local hardening (done 2026-12-08 on `spot-mcp`)**: fail closed, PARTIAL has no commands, escaped prompt text, tripwire
   substring match, end-of-task edit check, level saved with the task.
1. **Interim, before any backend**: load rules from a path outside the working tree and show which rules file was used on
   the decision card.
2. **Define the protocol** above as a typed package (`packages/spot-protocol`), with a fake server and a fake client for tests.
3. **Headless agent service**: run the agent loop without VS Code. Roo Code's repository already contains a CLI app with
   its own agent client (`roo-code/apps/cli/src/agent`); check whether its loop can run as the service and be driven over
   the protocol, before writing a new one. (Not verified yet.)
4. **Move decisions and data**: expose `learning-core` + store behind the service with a database; authenticated writes only;
   migrate `~/.spot-code` with an import.
5. **Move the LLM calls and the system prompt** to the service (models option 1 first, option 2 for local models).
6. **Thin client**: strip the extension's agent loop, keep chat UI, approvals and the tool executor; speak the protocol.
7. **Server-side quizzes, grading, output check, actual-edit risk** (the things that were impossible to do honestly locally).
8. **Teams**: SSO, team rules with versions and approvals, budgets, dashboards, audit export.
9. **Other clients**: CLI, web, JetBrains, and Spot as a remote MCP server for other tools, over the same protocol.

## How we will know it works

- The same decision for the same facts as today (replay the existing `learning-core` tests against the service).
- Tamper tests: edit the repo's `.spot/rules.json`, the local ledger, and the client's reported `source`; the level and scores
  must not change.
- Kill the service mid-task: no file changes after the cut, and a resume continues without repeating a tool call.
- Latency budget per tool round trip, measured, with a target agreed before building phase 6.
- A data-visibility check: the list of files sent equals the files the agent read.

## Open questions

- Where the backend runs, who operates it, and who pays for model usage.
- Whether local-model users are a first-class case (option 2/3) or a legacy mode.
- Whether quiz and explain-back grading needs a stronger model than the one writing the code.
- Legal and policy: employer data rules for sending code to a hosted service; retention defaults.
- Whether the learning data should ever be visible to managers, and in what form.
