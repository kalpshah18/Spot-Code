from datetime import datetime, timedelta

import pytest

from demo import ENGINEER, scenarios, seed
from router.config import load_config
from router.decide import decide
from router.engine import Router
from router.llm import LLM
from router.mastery import effective
from router.store import Store
from router.timeest import calibrate, working_hours

CFG = load_config()
MONDAY = datetime(2026, 12, 7, 9, 0)


# Decision tree, with the numbers from the spec's worked examples
def test_spec_form_validation_is_teach():
    r = decide(0.1, "low", 1.5, 3.0, 1.5, 28, 8, CFG)
    assert r["mode"] == "teach"
    assert r["hours"]["teach"] == pytest.approx(5.55)
    assert r["learning_cost"] == pytest.approx(4.05)
    assert not r["learning_card"]


def test_spec_rest_endpoint_is_partial_with_medium_safeguards():
    r = decide(0.5, "medium", 2, 3.0, 1.5, 5.6, 2, CFG)
    assert r["ideal_mode"] == "partial"
    assert r["mode"] == "partial"
    assert r["learning_cost"] == pytest.approx(1.5)
    assert r["safeguards"] == ["tests_must_pass", "ai_reviews_engineer_code"]


def test_spec_payment_hotfix_is_do_with_review_and_card():
    r = decide(0.2, "high", 1, 3.0, 1.5, 2.1, 8, CFG)
    assert r["mode"] == "do"
    assert r["learning_card"]
    assert r["safeguards"] == ["human_review_before_merge"]


def test_high_risk_reviewed_even_when_mastered():
    r = decide(0.9, "high", 1, 3.0, 1.5, 10, 8, CFG)
    assert r["mode"] == "do" and not r["learning_card"]
    assert r["safeguards"] == ["human_review_before_merge"]


def test_budget_steps_down_to_do():
    r = decide(0.1, "low", 1.5, 3.0, 1.5, 28, 2, CFG)  # Teach needs 4.05h, Partial 2.03h, only 2h left
    assert r["mode"] == "do" and r["learning_card"]


def test_deadline_steps_down_to_partial():
    r = decide(0.1, "low", 1.5, 3.0, 1.5, 4, 8, CFG)  # Teach 5.55h does not fit 4h, Partial 3.53h does
    assert r["mode"] == "partial"


def test_quick_check_band():
    assert decide(0.7, "low", 1, 3.0, 1.5, 10, 8, CFG)["needs_quick_check"]
    assert decide(0.7, "low", 1, 3.0, 1.5, 10, 8, CFG, quick_check=True)["mode"] == "do"
    assert decide(0.7, "low", 1, 3.0, 1.5, 10, 8, CFG, quick_check=False)["mode"] == "partial"


# Time and mastery maths
def test_working_hours():
    assert working_hours(MONDAY, datetime(2026, 12, 11, 17)) == 40
    assert working_hours(datetime(2026, 12, 11, 15), datetime(2026, 12, 14, 11)) == 4  # Fri 15:00 to Mon 11:00


def test_decay_halves_in_90_days():
    assert effective(0.8, (MONDAY - timedelta(days=90)).isoformat(), MONDAY, 90) == pytest.approx(0.4)


def test_calibration():
    # Teach took 6h for a 1.5h task at score 0.1: observed k = 3.33, new k = 0.8*3 + 0.2*3.33
    assert calibrate(3.0, 6, 1.5, 0.1, 0.2) == pytest.approx(3.0667, abs=1e-3)


# Full flow through the router, keyword fallbacks instead of the LLM
@pytest.fixture
def router():
    store = Store(":memory:")
    seed(store, CFG, MONDAY)
    return Router(store, CFG, LLM(CFG), now=lambda: MONDAY)


def run_all(router):
    return [router.decide_mode(ENGINEER, **kw) for _, kw in scenarios(MONDAY)]


def test_demo_scenarios(router):
    forms, rest, refund, sql, tests = run_all(router)
    assert (forms["mode"], forms["risk_level"]) == ("teach", "low")
    assert (rest["mode"], rest["risk_level"]) == ("partial", "medium")
    assert (refund["mode"], refund["risk_level"], refund["learning_card"]) == ("do", "high", True)
    assert (sql["mode"], sql["learning_card"]) == ("do", False)
    assert tests["status"] == "awaiting_quick_check" and tests["question"]
    # Budget: 8h a week, Teach used 4.05h, Partial 1.5h
    assert rest["learning_budget_left_hours"] == pytest.approx(2.45)


def test_quick_check_then_do(router):
    *_, tests = run_all(router)
    r = router.answer_quick_check(tests["task_id"], correct=True)
    assert r["mode"] == "do"
    assert router.get_profile(ENGINEER)["skills"]["testing"]["score"] == pytest.approx(0.8)


def test_outcome_updates_score_pace_and_budget(router):
    forms, *_ = run_all(router)
    out = router.log_outcome(forms["task_id"], actual_hours=6, hints_used=5, wrote_solo=False, tests_passed=True)
    assert out["skills"]["forms"] == {"before": 0.1, "after": 0.2, "evidence": "taught"}
    assert out["pace"]["k_teach"]["after"] == pytest.approx(3.067, abs=1e-3)
    assert out["learning_hours_used"] == pytest.approx(4.5)


def test_solo_closes_learning_card(router):
    _, _, refund, *_ = run_all(router)
    assert router.get_profile(ENGINEER)["open_learning_cards"][0]["topic"] == "payments"
    later = router.decide_mode(ENGINEER, "Add a payment receipt email", (MONDAY + timedelta(days=7)).isoformat(),
                               files=["notifications/receipt.py"], ticket_estimate_hours=1)
    out = router.log_outcome(later["task_id"], actual_hours=1, wrote_solo=True, tests_passed=True)
    assert out["learning_cards_closed"] == ["payments"]


def test_progress_check_steps_down(router):
    _, rest, *_ = run_all(router)
    assert router.check_progress(rest["task_id"], hours_elapsed=1, progress=0.1)["action"] == "none"  # too early
    r = router.check_progress(rest["task_id"], hours_elapsed=2, progress=0.2)
    assert r["action"] == "stepped_down" and r["mode"] == "do"


def test_risk_recheck_escalates_on_diff(router):
    forms, *_ = run_all(router)
    r = router.recheck_risk(forms["task_id"], ["frontend/signup/SignupForm.tsx", "auth/session.py"])
    assert r["escalated"] and r["risk_level"] == "high"
    assert r["merge_safeguards"] == ["human_review_before_merge"]


def test_new_skill_starts_from_area_average(router):
    score, note = router.skill_score(ENGINEER, "ui-components")
    assert score == pytest.approx(0.1) and "frontend" in note


def test_bug_report_lowers_score(router):
    assert router.report_bug(ENGINEER, "sql-queries")["after"] == pytest.approx(0.65)
