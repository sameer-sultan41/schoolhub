"""The per-account limit on wrong passwords at sign-in (ADR-0084).

Only `IdentifierBackend` counts here, on a row it holds locked, so guesses are counted one by one.
The count and the last failure's time are on `users`, because production Redis evicts keys; the end
of a lock is worked out from the two. No lock is permanent, and no answer tells of one.
"""

from __future__ import annotations

from datetime import datetime, timedelta

from django.conf import settings

from core.rbac.models import User

# Both far past the longest lock: the doubling stays a small number, and the count fits its column.
_MAX_DOUBLINGS = 16
MAX_COUNTED_ATTEMPTS = 1000


def is_locked(user: User, now: datetime) -> bool:
    """Whether ``user``'s row, as read, is under a lock at ``now``."""
    if user.password_last_failed_at is None:
        return False
    return now < user.password_last_failed_at + _lock_length(user.password_failed_attempts)


def record_failure(user: User, now: datetime) -> bool:
    """Count one wrong password on an unlocked account; True when it starts a lock."""
    last = user.password_last_failed_at
    quiet = timedelta(seconds=settings.PASSWORD_FAILURE_RESET_SECONDS)
    earlier = 0 if last is None or now - last >= quiet else user.password_failed_attempts
    attempts = min(earlier + 1, MAX_COUNTED_ATTEMPTS)
    _store(user, attempts, now)
    return attempts >= settings.PASSWORD_MAX_FAILED_ATTEMPTS


def clear(user: User) -> None:
    """End any lock and forget the count. Always writes: ``user`` may have been read earlier."""
    _store(user, 0, None)


def _store(user: User, attempts: int, last_failed_at: datetime | None) -> None:
    User.objects.filter(pk=user.pk).update(
        password_failed_attempts=attempts, password_last_failed_at=last_failed_at
    )
    user.password_failed_attempts = attempts
    user.password_last_failed_at = last_failed_at


def _lock_length(attempts: int) -> timedelta:
    beyond = attempts - settings.PASSWORD_MAX_FAILED_ATTEMPTS
    if beyond < 0:
        return timedelta(0)
    seconds = settings.PASSWORD_LOCKOUT_SECONDS * 2 ** min(beyond, _MAX_DOUBLINGS)
    return timedelta(seconds=min(seconds, settings.PASSWORD_LOCKOUT_MAX_SECONDS))
