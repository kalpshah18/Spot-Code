import time


def is_session_valid(session: dict) -> bool:
    """A session is valid until its expires_at timestamp (seconds since the epoch)."""
    return session["expires_at"] < time.time()
