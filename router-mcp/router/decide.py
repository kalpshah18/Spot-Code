"""The decision tree. Pure function: no database, no LLM, easy to test."""
from .risk import SAFEGUARDS
from .timeest import mode_times

ORDER = ["teach", "partial", "do"]


def _h(x):
    return f"{x:.2f}".rstrip("0").rstrip(".") + "h"


def decide(m, risk_level, t_do, k_teach, k_partial, usable_hours, budget_left, cfg, quick_check=None):
    """
    m            weakest skill's effective score (0..1)
    quick_check  None = not asked yet, True/False = the engineer's answer
    Returns a dict with mode, ideal_mode, learning_cost, learning_card, path (reasons), etc.
    """
    th_lo, th_hi = cfg["theta_low"], cfg["theta_high"]
    band_lo = cfg["check_band"][0]
    path = []
    out = {
        "needs_quick_check": False,
        "safeguards": SAFEGUARDS[risk_level],
        "warning": None,
    }

    def finish(mode, ideal, m_used):
        times = mode_times(t_do, m_used, k_teach, k_partial)
        forced = mode == "do" and m_used < th_hi
        out.update(
            mode=mode,
            ideal_mode=ideal,
            m_used=round(m_used, 3),
            hours={k: round(v, 2) for k, v in times.items()},
            learning_cost=round(times[mode] - t_do, 2),
            learning_card=forced,
            path=path,
        )
        if mode == "do" and t_do > usable_hours:
            out["warning"] = f"Even Do mode ({_h(t_do)}) is over the usable time ({_h(usable_hours)}): flag the deadline."
        return out

    # Step 1: risk gate
    if risk_level == "high":
        path.append("Step 1: high risk, so the AI does it with an explanation and a human reviews before merge.")
        if m < th_hi:
            path.append(f"Skill score {m:.2f} is below {th_hi}, so a learning card is saved for later.")
        return finish("do", "do", m)

    # Step 2: mastered? (with the quick-check band just below the cut-off)
    if band_lo <= m < th_hi:
        if quick_check is None:
            out.update(needs_quick_check=True, mode=None, path=path, m_used=round(m, 3))
            path.append(f"Step 2: skill score {m:.2f} is just under {th_hi}; ask one quick-check question first.")
            return out
        if quick_check:
            m = min(1.0, m + cfg["mastery_deltas"]["quick_check"])
            path.append(f"Quick check passed: score rises to {m:.2f}.")
        else:
            path.append("Quick check missed: stays in a learning mode.")
    if m >= th_hi:
        path.append(f"Step 2: skill score {m:.2f} is at or above {th_hi}, so it is already mastered; the AI does it.")
        return finish("do", "do", m)

    # Step 3: the mode with the most learning that the score allows
    ideal = "teach" if m < th_lo else "partial"
    path.append(
        f"Step 3: skill score {m:.2f} is "
        + (f"below {th_lo}, so the ideal mode is Teach." if ideal == "teach" else f"between {th_lo} and {th_hi}, so the ideal mode is Partial.")
    )

    # Step 4: step down until it fits the deadline and the learning budget
    times = mode_times(t_do, m, k_teach, k_partial)
    for mode in ORDER[ORDER.index(ideal):]:
        cost = times[mode] - t_do
        fits_time = times[mode] <= usable_hours + 1e-9
        fits_budget = cost <= budget_left + 1e-9
        if mode == "do" or (fits_time and fits_budget):
            if mode == "do" and ideal != "do":
                path.append("Step 4: only Do fits; a learning card is saved for later.")
            else:
                path.append(
                    f"Step 4: {mode.title()} takes {_h(times[mode])} (usable {_h(usable_hours)}) and uses "
                    f"{_h(cost)} of learning budget ({_h(budget_left)} left): it fits."
                )
            return finish(mode, ideal, m)
        why = []
        if not fits_time:
            why.append(f"{_h(times[mode])} is over the usable {_h(usable_hours)}")
        if not fits_budget:
            why.append(f"{_h(cost)} of learning is over the {_h(budget_left)} budget left")
        path.append(f"Step 4: {mode.title()} does not fit ({'; '.join(why)}), so step down one level.")
