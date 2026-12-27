"""What a school year still has unfinished before a step that cannot be undone (ADR-0064).

Closing a session and executing a promotion batch both ask here. A module with year-end work of
its own registers a close check from its `AppConfig.ready()`, so this app imports none of them
(ADR-0013).
"""

from __future__ import annotations

import datetime
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from django.db import models

from apps.school_organization.models import AcademicSession
from core.api.exceptions import DomainRuleViolation

#: Exams or classes named in one item; the rest are only counted.
MAX_NAMES = 5

ACKNOWLEDGE_FIELD = "acknowledge_unfinished"
UNACKNOWLEDGED_MESSAGE = (
    "This school year still has unfinished work. Review what is listed, then confirm that you "
    "want to continue anyway."
)


class UnfinishedCode(models.TextChoices):
    SESSION_NOT_ENDED = "session_not_ended", "The session has not ended"
    UNPUBLISHED_RESULTS = "unpublished_results", "Exams with unpublished results"
    PENDING_PROMOTIONS = "pending_promotions", "Promotion batches not executed"
    STUDENTS_NOT_PROMOTED = "students_not_promoted", "Students still enrolled in the session"


@dataclass(frozen=True)
class UnfinishedWork:
    code: UnfinishedCode
    count: int
    names: tuple[str, ...] = ()
    #: Only for `session_not_ended`.
    ends_on: datetime.date | None = None


CloseCheck = Callable[[AcademicSession], list[UnfinishedWork]]
_close_checks: list[CloseCheck] = []


def register_close_check(fn: CloseCheck) -> None:
    """`fn` returns what its module still has open in the session; nothing if its flag is off."""
    if fn not in _close_checks:
        _close_checks.append(fn)


def unfinished_before_close(session: AcademicSession) -> list[UnfinishedWork]:
    return [item for check in _close_checks for item in check(session)]


def assert_acknowledged(unfinished: Sequence[UnfinishedWork], *, acknowledged: bool) -> None:
    if not unfinished or acknowledged:
        return
    raise DomainRuleViolation(
        {ACKNOWLEDGE_FIELD: UNACKNOWLEDGED_MESSAGE},
        meta={
            "unfinished": [
                {
                    "code": item.code.value,
                    "count": item.count,
                    "names": list(item.names),
                    "ends_on": item.ends_on.isoformat() if item.ends_on else None,
                }
                for item in unfinished
            ]
        },
    )


def audit_summary(unfinished: Sequence[UnfinishedWork]) -> list[dict[str, str | int]]:
    """What was acknowledged, for the audit row: codes and counts, never names."""
    return [{"code": item.code.value, "count": item.count} for item in unfinished]
