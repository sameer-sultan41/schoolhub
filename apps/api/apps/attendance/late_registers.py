"""Late registers: a locked day's unmarked students, marked once a second person agrees (§5.5).

Past the lock window `:bulk-mark` refuses the day. The teacher sends the marks here with a
reason; approving runs every check marking runs, then writes the rows (ADR-0081).
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import IntegrityError, transaction
from django.http import Http404
from django.utils import timezone

from apps.attendance import services
from apps.attendance.models import CorrectionStatus, LateRegister, StudentAttendance
from apps.attendance.serializers import BulkMarkEntrySerializer
from core.api.exceptions import Conflict, DomainRuleViolation

if TYPE_CHECKING:
    import datetime
    import uuid

    from apps.school_organization.models import AcademicSession, Section
    from apps.timetable.models import Period

DAY_STILL_OPEN = "This day is still open; submit the register instead."
ALREADY_WAITING = "This register is already waiting for approval."
STUDENTS_ALREADY_MARKED = (
    "Some of these students already have a record for this day. Reload the register; a saved "
    "record is changed through a correction request."
)
MARKED_SINCE_SENT = (
    "Some of these students were marked after this register was sent. Reject it so it can be "
    "sent again."
)
OWN_REGISTER = "Someone else must decide a register you sent (§11)."


def _assert_can_be_written(
    *,
    section: Section,
    session: AcademicSession,
    on_date: datetime.date,
    period: Period | None,
    entries: list[dict],
    lessons: dict | None,
    already_marked: str,
) -> None:
    """The checks sending and approving share; a saved row is never overwritten."""
    student_ids = services.assert_register_entries(
        section=section,
        session=session,
        on_date=on_date,
        period=period,
        entries=entries,
        lessons=lessons,
    )
    existing = services.lock_existing_rows(student_ids=student_ids, on_date=on_date, period=period)
    services.assert_not_on_leave(entries=entries, existing=existing, period=period, on_date=on_date)
    if existing:
        raise Conflict(already_marked)


@transaction.atomic
def request_late_register(
    *,
    section: Section,
    session: AcademicSession,
    on_date: datetime.date,
    period: Period | None,
    entries: list[dict],
    reason: str,
    actor_id: uuid.UUID,
    lessons: dict | None = None,
) -> LateRegister:
    """Keep the marks for an approver. Nothing is written to `student_attendance`."""
    _assert_can_be_written(
        section=section,
        session=session,
        on_date=on_date,
        period=period,
        entries=entries,
        lessons=lessons,
        already_marked=STUDENTS_ALREADY_MARKED,
    )
    if not services.is_locked(on_date):
        raise DomainRuleViolation({"attendance_date": DAY_STILL_OPEN})
    try:
        with transaction.atomic():
            return LateRegister.objects.create(
                tenant_id=section.tenant_id,
                section=section,
                academic_session=session,
                period=period,
                attendance_date=on_date,
                entries=BulkMarkEntrySerializer(entries, many=True).data,
                reason=reason,
                requested_by=actor_id,
                created_by=actor_id,
                updated_by=actor_id,
            )
    except IntegrityError as exc:
        # `late_registers_one_pending`: another request for the same register got there first.
        raise Conflict(ALREADY_WAITING) from exc


def _lock_pending(late_register: LateRegister) -> LateRegister:
    """The request, locked, so that two decisions cannot both find it pending."""
    locked = LateRegister.objects.select_for_update().get(pk=late_register.pk)
    if locked.status != CorrectionStatus.PENDING:
        raise Conflict(f"This register was already {locked.status}.")
    return locked


@transaction.atomic
def decide_late_register(
    *, late_register: LateRegister, approve: bool, reviewer_id: uuid.UUID, note: str | None = None
) -> tuple[LateRegister, list[StudentAttendance]]:
    """Save the marks as the sender's, or turn the request down; returns the rows written.

    An approval that fails a check saves nothing and leaves the request pending. A rejection
    runs none of them, so a request that no longer fits can still be closed. No guardian is
    alerted: the day is long past.
    """
    request = _lock_pending(late_register)
    if request.requested_by == reviewer_id:
        raise DomainRuleViolation({"reviewed_by": OWN_REGISTER})

    rows = _write_register(request) if approve else []
    request.status = CorrectionStatus.APPROVED if approve else CorrectionStatus.REJECTED
    request.reviewed_by = reviewer_id
    request.reviewed_at = timezone.now()
    request.review_note = note
    request.updated_by = reviewer_id
    request.save(
        update_fields=[
            "status",
            "reviewed_by",
            "reviewed_at",
            "review_note",
            "updated_by",
            "updated_at",
        ]
    )
    return request, rows


def _write_register(request: LateRegister) -> list[StudentAttendance]:
    stored = BulkMarkEntrySerializer(data=request.entries, many=True)
    stored.is_valid(raise_exception=True)
    entries = stored.validated_data
    _assert_can_be_written(
        section=request.section,
        session=request.academic_session,
        on_date=request.attendance_date,
        period=request.period,
        entries=entries,
        lessons=None,
        already_marked=MARKED_SINCE_SENT,
    )
    rows, _, _ = services.apply_register(
        entries=entries,
        existing={},
        section=request.section,
        session=request.academic_session,
        on_date=request.attendance_date,
        period=request.period,
        actor_id=request.requested_by,
    )
    try:
        with transaction.atomic():
            return StudentAttendance.objects.bulk_create(rows)
    except IntegrityError as exc:
        raise Conflict(MARKED_SINCE_SENT) from exc


@transaction.atomic
def cancel_late_register(*, late_register: LateRegister, actor_id: uuid.UUID) -> LateRegister:
    """The sender takes a waiting request back, which frees the register to be sent again."""
    request = _lock_pending(late_register)
    if request.requested_by != actor_id:
        raise Http404
    request.status = CorrectionStatus.CANCELLED
    request.updated_by = actor_id
    request.save(update_fields=["status", "updated_by", "updated_at"])
    return request
