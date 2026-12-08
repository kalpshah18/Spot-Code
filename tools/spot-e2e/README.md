# Spot Code end-to-end scenarios

Drives the real extension in code-server with headless Chrome against the local model, with a scripted engineer.
These are live runs (the model's replies vary), not unit tests.

| Scenario | Task | Engineer's deadline answer | What it checks |
|---|---|---|---|
| `teach` | write `queries.sql` (SQL join) | This week | TEACH: agent is read-only, asks first, reviews the engineer's own file; check question afterwards |
| `hotfix` | fix `is_session_valid` in `auth.py` | Urgent | DO with explain-back: agent fixes it, engineer must explain, explanation is graded |
| `justdoit` | add a README for the schema | Just do it | override: DO, labelled as the engineer's choice |

Setup (once): copy `fixture/` into a folder code-server has trusted, e.g.

    docker exec vscode mkdir -p /home/coder-test/spot-e2e
    docker cp fixture/. vscode:/home/coder-test/spot-e2e/

Run (needs the root dependencies installed in `roo-code/`, the `vscode` container and the password in `~/gate/pass.txt`):

    node run.cjs teach      # or hotfix, justdoit

Output (screenshots, transcript) goes to `out2-<scenario>/`. Note that every run writes real decisions, ledger events
and budget usage into Spot's local data (`~/.local/share/code-server/User/globalStorage/spot-code.spot-code/spot/`).
