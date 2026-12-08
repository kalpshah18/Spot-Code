# Browser VS Code (code-server, a VS Code fork) with Roo Code preinstalled and pointed at local Ollama.
FROM codercom/code-server:latest
USER root
# Roo Code needs a ripgrep binary where VS Code would bundle one.
RUN apt-get update && apt-get install -y --no-install-recommends ripgrep python3 python3-pip python3-venv git \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /usr/lib/code-server/lib/vscode/node_modules/@vscode/ripgrep/bin \
 && ln -s "$(command -v rg)" /usr/lib/code-server/lib/vscode/node_modules/@vscode/ripgrep/bin/rg
USER coder
RUN code-server --install-extension RooVeterinaryInc.roo-cline
COPY --chown=coder:coder roo-settings.json /home/coder/roo-settings.json
COPY --chown=coder:coder vscode-settings.json /home/coder/.local/share/code-server/User/settings.json
