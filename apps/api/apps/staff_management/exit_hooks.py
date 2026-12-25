"""Where other modules take part in a staff member leaving, without this app importing them
(ADR-0013).

A module registers from its `AppConfig.ready()`. The staff row is locked while these run.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from apps.staff_management.models import Staff

_clearance_checks: list[Callable[[Staff], list[str]]] = []
_exit_handlers: list[Callable[..., None]] = []


def register_clearance_check(fn: Callable[[Staff], list[str]]) -> None:
    """`fn` returns what the staff member still owes, in full sentences."""
    if fn not in _clearance_checks:
        _clearance_checks.append(fn)


def register_exit_handler(fn: Callable[..., None]) -> None:
    """`fn(user_id=…, actor_id=…)` runs inside the transaction that ends the employment."""
    if fn not in _exit_handlers:
        _exit_handlers.append(fn)


def registered_blockers(staff: Staff) -> list[str]:
    return [blocker for check in _clearance_checks for blocker in check(staff)]


def run_exit_handlers(*, user_id: uuid.UUID | None, actor_id: uuid.UUID) -> None:
    """Nothing runs for a staff member with no account: handlers know people by account."""
    if user_id is None:
        return
    for handler in _exit_handlers:
        handler(user_id=user_id, actor_id=actor_id)
