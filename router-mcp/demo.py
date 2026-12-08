"""Demo data and scenarios.

python demo.py                 run the five demo scenarios on a throwaway database and print the decisions
python demo.py --seed router.db   reset router.db and fill it with the demo engineer (for a live Roo Code demo)
Add --llm to use Ollama instead of the keyword fallbacks.
"""
import argparse
import json
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from router.config import load_config  # noqa: E402
from router.engine import Router  # noqa: E402
from router.llm import LLM  # noqa: E402
from router.store import Store  # noqa: E402

ENGINEER = "junior-1"

# Two months into the job: new to forms and payments, halfway on REST, strong on SQL, nearly there on testing
SKILLS = {"forms": 0.1, "rest-endpoints": 0.5, "payments": 0.2, "sql-queries": 0.8, "testing": 0.7}
FILE_STATS = {"payments/refunds.py": (4, 0.35), "api/orders/routes.py": (1, 0.72)}


def seed(store, cfg, now):
    store.engineer(ENGINEER, cfg)
    for topic, m in SKILLS.items():
        store.upsert_mastery(ENGINEER, topic, m, now.isoformat())
    for path, (bugs, cov) in FILE_STATS.items():
        store.set_file_stat(path, bugs, cov)


def scenarios(now):
    day = now.date()
    at = lambda d, h: datetime.combine(day + timedelta(days=d), datetime.min.time()).replace(hour=h).isoformat()
    return [
        ("Low risk, new skill, lots of time", dict(
            task="Add input validation to the signup form", files=["frontend/signup/SignupForm.tsx"],
            ticket_estimate_hours=1.5, deadline=at(4, 17))),
        ("Medium risk, halfway skill, due today", dict(
            task="Add a new REST endpoint for order history", files=["api/orders/routes.py"],
            ticket_estimate_hours=2, deadline=at(0, 17))),
        ("Production incident on payments", dict(
            task="Fix refund double-charge bug in production", files=["payments/refunds.py"],
            labels=["incident"], is_hotfix=True, ticket_estimate_hours=1, deadline=at(0, 12))),
        ("Mastered skill", dict(
            task="Write a SQL query for the monthly report", files=["reports/monthly.sql"],
            ticket_estimate_hours=1, deadline=at(1, 17))),
        ("Nearly mastered skill: quick check", dict(
            task="Add unit tests for the cart total", files=["tests/test_cart.py"],
            ticket_estimate_hours=1, deadline=at(2, 17))),
    ]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", metavar="DB", help="reset this database file and fill it with demo data")
    ap.add_argument("--llm", action="store_true", help="use Ollama instead of keyword fallbacks")
    args = ap.parse_args()
    if not args.llm:
        os.environ["ROUTER_LLM"] = "off"
    cfg = load_config(str(Path(__file__).resolve().parent / "team_config.json"))

    if args.seed:
        if os.path.exists(args.seed):
            os.remove(args.seed)
        seed(Store(args.seed), cfg, datetime.now())
        print(f"Seeded {args.seed} with engineer '{ENGINEER}': {json.dumps(SKILLS)}")
        return

    monday_9am = datetime(2026, 12, 7, 9, 0)
    store = Store(":memory:")
    seed(store, cfg, monday_9am)
    router = Router(store, cfg, LLM(cfg), now=lambda: monday_9am)
    for title, kwargs in scenarios(monday_9am):
        r = router.decide_mode(ENGINEER, **kwargs)
        print(f"\n== {title}: {kwargs['task']}")
        print(f"   mode: {r['mode'] or r['status']}   risk: {r['risk_level']}   skills: {r['skills']}")
        if r.get("question"):
            print(f"   question: {r['question']}")
        print(f"   reason: {r['reason']}")
        if r["safeguards"]:
            print(f"   safeguards: {', '.join(r['safeguards'])}")
        print(f"   learning budget left: {r['learning_budget_left_hours']}h of {r['learning_budget_week_hours']}h")


if __name__ == "__main__":
    main()
