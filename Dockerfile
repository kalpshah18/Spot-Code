# Browser VS Code (code-server, a VS Code fork) with Spot Code installed and pointed at local Ollama.
# Build the extension first (see README): it is copied from roo-code/bin/.
FROM codercom/code-server:latest
USER root
# The agent needs a ripgrep binary where VS Code would bundle one.
RUN apt-get update && apt-get install -y --no-install-recommends ripgrep python3 python3-pip python3-venv git nodejs npm \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /usr/lib/code-server/lib/vscode/node_modules/@vscode/ripgrep/bin \
 && ln -s "$(command -v rg)" /usr/lib/code-server/lib/vscode/node_modules/@vscode/ripgrep/bin/rg
USER coder
COPY --chown=coder:coder roo-code/bin/spot-code-*.vsix /tmp/
RUN code-server --install-extension /tmp/spot-code-*.vsix && rm /tmp/spot-code-*.vsix
COPY --chown=coder:coder spot-code-settings.json /home/coder/spot-code-settings.json
COPY --chown=coder:coder vscode-settings.json /home/coder/.local/share/code-server/User/settings.json
