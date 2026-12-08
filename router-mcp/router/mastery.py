"""Skill scores: fading with time and updating from evidence."""
from datetime import datetime


def clamp(x):
    return max(0.0, min(1.0, x))


def effective(m, last_seen, now, half_life_days):
    """Score after fading: halves every `half_life_days` since the skill was last used."""
    if m is None:
        return 0.0
    if not last_seen:
        return m
    days = max(0.0, (now - datetime.fromisoformat(last_seen)).total_seconds() / 86400)
    return m * 0.5 ** (days / half_life_days)


def evidence_delta(mode, wrote_solo, tests_passed, deltas):
    """What the engineer did, not what they were shown. Returns (delta, kind)."""
    if wrote_solo and tests_passed:
        return deltas["solo"], "solo"
    if mode == "partial" and tests_passed:
        return deltas["hinted"], "hinted"
    if mode == "teach":
        return deltas["taught"], "taught"
    return 0.0, None  # Do mode: the AI did the work, so no evidence and no refresh
