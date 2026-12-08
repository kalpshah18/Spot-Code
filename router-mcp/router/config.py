"""Team config: defaults from the design spec, optionally overridden by a JSON file."""
import copy
import json
import os

DEFAULTS = {
    # Learning budget and mastery cut-offs
    "learning_budget_pct": 0.20,          # share of weekly working hours allowed for learning
    "theta_low": 0.4,                     # below this: Teach
    "theta_high": 0.75,                   # at or above this: Do
    "check_band": [0.65, 0.75],           # ask one quick-check question in this band
    # Time
    "time_buffer": 0.7,                   # usable time = working hours left x 0.7
    "k_teach_default": 3.0,               # cold-start pace multipliers
    "k_partial_default": 1.5,
    "size_defaults_hours": {"S": 1, "M": 4, "L": 8},
    "weekly_working_hours": 40,
    "workday_start_hour": 9,
    "workday_end_hour": 17,
    "workdays": [0, 1, 2, 3, 4],          # Monday..Friday
    "calibration_alpha": 0.2,
    # Mastery evidence
    "mastery_deltas": {"taught": 0.10, "hinted": 0.20, "solo": 0.30, "quick_check": 0.10, "bug": -0.15},
    "decay_half_life_days": 90,
    # Mid-task re-check (pace threshold is still an open design item)
    "recheck_point": 0.5,                 # check once this share of the planned hours has passed
    "behind_ratio": 0.6,                  # behind if progress < 0.6 x the expected progress
    # Risk
    "critical_paths": {
        "high": ["payments/*", "auth/*", "migrations/*", "infra/*"],
        "medium": ["api/public/*"],
    },
    "label_rules_high": ["incident", "security", "p0"],
    "risk_points": {"medium_path": 2, "llm_medium_flag": 2, "hotspot": 1, "low_coverage": 1, "no_rollback": 1},
    "risk_thresholds": {"medium": 2, "high": 4},
    "hotspot_threshold": 3,
    "coverage_floor": 0.5,
    # Skill list: id, parent area, and keywords for the no-LLM fallback tagger
    "topic_taxonomy": [
        {"id": "general", "area": "general", "keywords": []},
        {"id": "forms", "area": "frontend", "keywords": ["form", "validation", "input field", "signup"]},
        {"id": "ui-components", "area": "frontend", "keywords": ["component", "button", "modal", "ui"]},
        {"id": "css-layout", "area": "frontend", "keywords": ["css", "layout", "responsive", "style"]},
        {"id": "state-management", "area": "frontend", "keywords": ["state", "redux", "store", "context"]},
        {"id": "rest-endpoints", "area": "backend", "keywords": ["endpoint", "rest", "route", "api"]},
        {"id": "auth", "area": "backend", "keywords": ["auth", "login", "jwt", "token", "permission", "session"]},
        {"id": "payments", "area": "backend", "keywords": ["payment", "refund", "charge", "invoice", "billing"]},
        {"id": "sql-queries", "area": "data", "keywords": ["sql", "query", "report", "join"]},
        {"id": "db-migrations", "area": "data", "keywords": ["migration", "schema", "column"]},
        {"id": "testing", "area": "quality", "keywords": ["test", "unit test", "coverage", "mock"]},
        {"id": "caching", "area": "backend", "keywords": ["cache", "redis"]},
        {"id": "background-jobs", "area": "backend", "keywords": ["job", "queue", "worker", "cron"]},
        {"id": "logging-monitoring", "area": "ops", "keywords": ["log", "metric", "alert", "monitor"]},
        {"id": "ci-cd", "area": "ops", "keywords": ["pipeline", "deploy", "ci", "build"]},
    ],
    # Names of the Roo Code modes to switch to
    "roo_modes": {"teach": "teach", "partial": "partial", "do": "code"},
    # Local LLM through Ollama
    "llm": {"enabled": True, "url": "http://localhost:11434", "model": "qwen2.5-coder:7b", "timeout_s": 60},
}


def _merge(base, over):
    for key, value in over.items():
        if isinstance(value, dict) and isinstance(base.get(key), dict):
            _merge(base[key], value)
        else:
            base[key] = value


def load_config(path=None):
    cfg = copy.deepcopy(DEFAULTS)
    path = path or os.environ.get("ROUTER_CONFIG")
    if path and os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            _merge(cfg, json.load(f))
    if os.environ.get("ROUTER_LLM", "").lower() in ("off", "0", "false"):
        cfg["llm"]["enabled"] = False
    return cfg
