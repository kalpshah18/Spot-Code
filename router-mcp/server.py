"""MCP server that Roo Code calls to decide Teach, Partial or Do for each task.

Run:  python server.py        (stdio transport, which is what Roo Code uses)
Env:  ROUTER_DB      path to the SQLite file   (default: router.db next to this file)
      ROUTER_CONFIG  path to a team config JSON (default: team_config.json next to this file, if present)
      ROUTER_LLM=off use keyword fallbacks instead of Ollama
"""
import os
import sys
import threading
from pathlib import Path
from typing import Optional

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from mcp.server import MCPServer  # noqa: E402

from router.config import load_config  # noqa: E402
from router.engine import Router  # noqa: E402
from router.llm import LLM  # noqa: E402
from router.store import Store  # noqa: E402

INSTRUCTIONS = """Adaptive router for a coding assistant that teaches while it helps.
Workflow for every task:
1. Before starting, call decide_mode. Switch to the returned roo_mode and follow agent_instructions.
   Tell the engineer the mode and the reason in one line.
2. If status is awaiting_quick_check, ask the engineer the question, judge the answer,
   and call answer_quick_check with correct=true or false.
3. About halfway through the planned hours, call check_progress. If it steps down, switch modes.
4. Before committing, call recheck_risk with the changed files and apply merge_safeguards.
5. When the task is done, call log_outcome with what really happened."""


def build_router():
    cfg_path = os.environ.get("ROUTER_CONFIG") or str(HERE / "team_config.json")
    cfg = load_config(cfg_path)
    db_path = os.environ.get("ROUTER_DB") or str(HERE / "router.db")
    return Router(Store(db_path), cfg, LLM(cfg))


router = build_router()
_lock = threading.Lock()  # one tool call at a time: keeps SQLite and budget maths consistent
mcp = MCPServer("adaptive-router", instructions=INSTRUCTIONS)


def _call(method, *args):
    with _lock:
        return getattr(router, method)(*args)


@mcp.tool()
def decide_mode(
    engineer_id: str,
    task: str,
    deadline: str,
    files: Optional[list[str]] = None,
    labels: Optional[list[str]] = None,
    ticket_estimate_hours: Optional[float] = None,
    size: Optional[str] = None,
    is_hotfix: bool = False,
) -> dict:
    """Decide Teach, Partial or Do for a new task.

    deadline: ISO date-time, e.g. 2026-12-11T17:00. files: paths the task will likely touch.
    labels: ticket labels such as incident or security. size: S, M or L if there is no estimate.
    """
    return _call("decide_mode", engineer_id, task, deadline, files, labels, ticket_estimate_hours, size, is_hotfix)


@mcp.tool()
def answer_quick_check(task_id: int, correct: bool) -> dict:
    """Record whether the engineer answered the quick-check question correctly, and get the final mode."""
    return _call("answer_quick_check", task_id, correct)


@mcp.tool()
def check_progress(task_id: int, hours_elapsed: float, progress: float) -> dict:
    """Mid-task check. progress is the share of the task done (0 to 1). Steps down a level if behind."""
    return _call("check_progress", task_id, hours_elapsed, progress)


@mcp.tool()
def recheck_risk(task_id: int, changed_files: list[str], diff_summary: str = "") -> dict:
    """Before merge: score risk again on the files actually changed. Returns the safeguards to apply."""
    return _call("recheck_risk", task_id, changed_files, diff_summary)


@mcp.tool()
def log_outcome(
    task_id: int, actual_hours: float, hints_used: int = 0, wrote_solo: bool = False, tests_passed: bool = False
) -> dict:
    """After the task: update skill scores, pace multipliers, learning budget and learning cards."""
    return _call("log_outcome", task_id, actual_hours, hints_used, wrote_solo, tests_passed)


@mcp.tool()
def report_bug(engineer_id: str, skill: str) -> dict:
    """A bug was later traced to this engineer's code on this skill: lowers the score."""
    return _call("report_bug", engineer_id, skill)


@mcp.tool()
def get_profile(engineer_id: str) -> dict:
    """Skill scores, pace, learning budget, open learning cards and recent tasks for one engineer."""
    return _call("get_profile", engineer_id)


if __name__ == "__main__":
    mcp.run("stdio")
