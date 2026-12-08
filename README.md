# coding-agent

A Copilot-style coding agent that runs on local Qwen and teaches while it builds.

Browser VS Code (code-server, a VS Code fork) + [Roo Code](https://github.com/RooCodeInc/Roo-Code) preinstalled and pointed
at Ollama (`qwen3-coder:30b`). `roo-settings.json` holds the provider profile and the teaching instructions.

## Run
    ollama pull qwen3-coder:30b
    echo 'PASSWORD=choose-one' > .env
    docker compose up -d --build      # http://127.0.0.1:8480 (tunnel/VPN it yourself)

Open Roo Code in the activity bar and start a new task.

`roo-code/` (gitignored) is an optional local clone of upstream Roo Code, for when we want to modify the extension itself.
