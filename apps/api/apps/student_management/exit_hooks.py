"""Where other modules take part in a student leaving, without this app importing them (ADR-0013).

A module registers from its `AppConfig.ready()`. The student's row is locked while these run.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Callable
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from apps.student_management.models import Student

_clearance_checks: list[Callable[[Student], list[str]]] = []
_exit_handlers: list[Callable[..., None]] = []


def register_clearance_check(fn: Callable[[Student], list[str]]) -> None:
    """`fn` returns what the student still owes, one phrase each with no final full stop."""
    if fn not in _clearance_checks:
        _clearance_checks.append(fn)


def register_exit_handler(fn: Callable[..., None]) -> None:
    """`fn(student_id=…, actor_id=…, left_on=…)` runs inside the transaction that ends the
    student's stay. `left_on` is the leaving date as typed, or None for today. Nothing has checked
    it: it can be in the future, or years before the student enrolled."""
    if fn not in _exit_handlers:
        _exit_handlers.append(fn)


def registered_blockers(student: Student) -> list[str]:
    return [blocker for check in _clearance_checks for blocker in check(student)]


def run_exit_handlers(
    *, student_id: uuid.UUID, actor_id: uuid.UUID, left_on: datetime.date | None = None
) -> None:
    for handler in _exit_handlers:
        handler(student_id=student_id, actor_id=actor_id, left_on=left_on)
