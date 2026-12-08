"""Risk detection: tripwires first, then points. Unclear signals round up."""
from fnmatch import fnmatch

LEVELS = ["low", "medium", "high"]


def _norm(path):
    return path.replace("\\", "/").lstrip("./")


def _matches(path, patterns):
    p = _norm(path)
    return any(fnmatch(p, pat) or fnmatch(p, "*/" + pat) for pat in patterns)


def score(files, labels, is_hotfix, llm_flags, file_stats, cfg):
    """Returns (level, reasons, points). points is None when a tripwire decided it."""
    files = files or []
    labels = labels or []
    crit = cfg["critical_paths"]
    reasons = []

    # Tripwires: any one means high
    high_files = [f for f in files if _matches(f, crit.get("high", []))]
    if high_files:
        reasons.append("tripwire: critical path " + ", ".join(high_files))
    high_labels = {x.lower() for x in cfg["label_rules_high"]}
    hit_labels = [l for l in labels if l.lower() in high_labels]
    if hit_labels:
        reasons.append("tripwire: ticket label " + ", ".join(hit_labels))
    if is_hotfix:
        reasons.append("tripwire: production hotfix")
    cats = llm_flags.get("high_categories") or []
    if cats:
        reasons.append("tripwire: change type " + ", ".join(cats))
    if reasons:
        return "high", reasons, None

    # Points
    pts_cfg = cfg["risk_points"]
    pts = 0
    medium_files = [f for f in files if _matches(f, crit.get("medium", []))]
    if medium_files:
        pts += pts_cfg["medium_path"]
        reasons.append(f"+{pts_cfg['medium_path']} medium-critical path " + ", ".join(medium_files))
    flags = llm_flags.get("medium_flags") or []
    if flags:
        pts += pts_cfg["llm_medium_flag"]
        reasons.append(f"+{pts_cfg['llm_medium_flag']} change type " + ", ".join(flags))
    hotspots = [f for f in files if (s := file_stats.get(f)) and s["bugfix_commits_90d"] >= cfg["hotspot_threshold"]]
    if hotspots:
        pts += pts_cfg["hotspot"]
        reasons.append(f"+{pts_cfg['hotspot']} bug hotspot " + ", ".join(hotspots))
    low_cov = [
        f for f in files
        if (s := file_stats.get(f)) and s["coverage_pct"] is not None and s["coverage_pct"] < cfg["coverage_floor"]
    ]
    if low_cov:
        pts += pts_cfg["low_coverage"]
        reasons.append(f"+{pts_cfg['low_coverage']} low test coverage " + ", ".join(low_cov))
    rollback = llm_flags.get("easy_rollback")
    if rollback is not True:
        pts += pts_cfg["no_rollback"]
        why = "not easy to roll back" if rollback is False else "rollback unknown, rounded up"
        reasons.append(f"+{pts_cfg['no_rollback']} {why}")

    th = cfg["risk_thresholds"]
    level = "high" if pts >= th["high"] else "medium" if pts >= th["medium"] else "low"
    return level, reasons, pts


SAFEGUARDS = {
    "high": ["human_review_before_merge"],
    "medium": ["tests_must_pass", "ai_reviews_engineer_code"],
    "low": [],
}
