"""Time estimation: baseline hours, hours per mode, working hours left, pace calibration."""
from datetime import datetime, time, timedelta


def baseline(ticket_hours, llm_hours, size, size_defaults):
    """Hours to finish if the AI does it. First available source wins."""
    if ticket_hours is not None and ticket_hours > 0:
        return float(ticket_hours), "ticket"
    if llm_hours is not None and llm_hours > 0:
        return float(llm_hours), "llm"
    if size and size.upper() in size_defaults:
        return float(size_defaults[size.upper()]), "size"
    return float(size_defaults["M"]), "size (default M)"


def mode_times(t_do, m, k_teach, k_partial):
    gap = 1.0 - m
    return {
        "teach": t_do * (1 + k_teach * gap),
        "partial": t_do * (1 + k_partial * gap),
        "do": t_do,
    }


def to_local_naive(dt):
    return dt.astimezone().replace(tzinfo=None) if dt.tzinfo else dt


def working_hours(now, deadline, start_hour=9, end_hour=17, workdays=(0, 1, 2, 3, 4)):
    """Working hours between now and the deadline, counting only working days and hours."""
    now, deadline = to_local_naive(now), to_local_naive(deadline)
    if deadline <= now:
        return 0.0
    total = 0.0
    day = now.date()
    while day <= deadline.date():
        if day.weekday() in workdays:
            start = max(datetime.combine(day, time(start_hour)), now)
            end = min(datetime.combine(day, time(end_hour)), deadline)
            if end > start:
                total += (end - start).total_seconds() / 3600
        day += timedelta(days=1)
    return total


def calibrate(k_old, t_actual, t_do, m, alpha):
    """Move the pace multiplier toward the one that would have predicted the real hours."""
    if t_do <= 0 or m >= 1.0 or t_actual is None:
        return k_old
    k_obs = (t_actual / t_do - 1) / (1 - m)
    k_obs = max(0.0, min(10.0, k_obs))
    return (1 - alpha) * k_old + alpha * k_obs
