# Spot Code

A Copilot-style coding agent that runs on local Qwen (Ollama) and teaches while it builds. For each task it decides whether to
teach, guide or just do the work, from the deadline, the risk, the engineer's skill and a team-set learning budget.

## Layout

| Path | What it is |
|---|---|
| `roo-code/` | The VS Code extension: a fork of [Roo Code](https://github.com/RooCodeInc/Roo-Code) (Apache-2.0) v3.53.0, renamed to Spot Code. Imported as a squashed `git subtree` from upstream `b867ec9`. |
| `roo-code/packages/learning-core/` | The decision engine (TEACH / GUIDE / DO) and skill ledger. Plain TypeScript, no VS Code dependency. See its README. |
| `roo-code/src/core/spot/` | Connects the engine to the agent: deadline question, probes, decision card, per-level tools and prompt, check questions, local data. |
| `tools/spot-e2e/` | Live end-to-end scenarios (TEACH, hotfix with explain-back, just do it) driven in headless Chrome. |
| `spot-code-settings.json` | Provider profile (Ollama, `qwen3-coder:30b`, 64K context), auto-approval, and agent instructions, auto-imported on startup. |
| `Dockerfile`, `docker-compose.yml` | Browser VS Code (code-server) with Spot Code installed. |

## Build the extension

Needs Node 20.19.2 and pnpm 10.8.1; the simplest way is the Node container:

    docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp/home -v "$PWD/roo-code":/work -w /work node:20.19.2-bookworm \
      bash -lc 'mkdir -p $HOME/bin && corepack enable --install-directory $HOME/bin && PATH=$HOME/bin:$PATH && pnpm install --frozen-lockfile && pnpm vsix'
    # -> roo-code/bin/spot-code-<version>.vsix

## Run

    ollama pull qwen3-coder:30b
    echo 'PASSWORD=choose-one' > .env
    docker compose up -d --build      # http://127.0.0.1:8480 (tunnel/VPN it yourself)

Open Spot Code in the activity bar and start a new task.

## Upstream

Roo Code's maintainers announced v3.53.0 as its final release. To pull a later upstream ref anyway:

    git subtree pull --prefix=roo-code --squash https://github.com/RooCodeInc/Roo-Code.git <ref>
