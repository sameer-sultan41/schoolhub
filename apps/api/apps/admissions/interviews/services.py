"""Business rules for interviews (module doc §7.1, §11, §12; D8).

Scheduling moves the application `under_review → interview_scheduled`; a result or a
cancellation moves it back. Every move goes through `assert_transition`. A new time is
never an edit: `reschedule_interview` marks the old row `rescheduled` and books a new
one that points at it, so the history stays.

Double-booking. An interviewer may not hold two overlapping bookings (any status but
`canceled` and `rescheduled`). The check locks the interviewer's `staff` row first
(`FOR NO KEY UPDATE`, which still lets other tables' foreign-key checks through), so two
concurrent bookings for one interviewer run one after the other and the second sees the
first. An exclusion constraint on a `tstzrange` would need `btree_gist`, which the
database does not install (`infra/postgres/init/01-extensions.sql`).

Locks are taken in one order everywhere: application, then interview, then staff.
"""

from __future__ import annotations

import datetime
import logging
import uuid
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.admissions import notifications
from apps.admissions.applications.state import assert_transition
from apps.admissions.contacts import assert_staff_user
from apps.admissions.models import (
    Application,
    ApplicationStatus,
    Interview,
    InterviewStatus,
)
from apps.admissions.tasks import notify_interview_scheduled
from apps.admissions.views import FEATURE
from apps.staff_management.models import EmploymentStatus, Staff
from core.api.exceptions import DomainRuleViolation
from core.tenancy.features import is_feature_enabled
from core.tenancy.models import Tenant

logger = logging.getLogger(__name__)

#: The longest booking `duration_minutes` accepts; bounds the overlap search.
MAX_DURATION_MINUTES = 480
MIN_DURATION_MINUTES = 5
#: Bookings that occupy their interviewer's time.
BOOKED_STATUSES = (InterviewStatus.SCHEDULED, InterviewStatus.COMPLETED, InterviewStatus.NO_SHOW)
#: What `record_result` may set.
RESULT_STATUSES = (InterviewStatus.COMPLETED, InterviewStatus.NO_SHOW)

NOT_AN_INTERVIEWER = "Not an active staff user of this school."


def _locked_application(application_id: uuid.UUID) -> Application:
    return (
        Application.objects.select_for_update(of=("self",))
        .select_related("tenant")
        .get(pk=application_id)
    )


def _locked_interview(interview_id: uuid.UUID) -> Interview:
    return Interview.objects.select_for_update(of=("self",)).get(pk=interview_id)


def _locked_interviewer(staff: Staff, *, tenant_id: uuid.UUID) -> Staff:
    """The interviewer's row under `FOR NO KEY UPDATE`; 400 unless an active staff user.

    Active means a live staff record in `active` employment with a portal account that
    is itself active (`contacts.assert_staff_user`, as enquiry and lead owners are).
    """
    locked = (
        Staff.objects.select_for_update(of=("self",), no_key=True)
        .filter(
            pk=staff.pk,
            tenant_id=tenant_id,
            deleted_at__isnull=True,
            employment_status=EmploymentStatus.ACTIVE,
            user_id__isnull=False,
        )
        .first()
    )
    if locked is None:
        raise ValidationError({"interviewer_id": NOT_AN_INTERVIEWER})
    assert_staff_user(locked.user_id, tenant_id=tenant_id, field="interviewer_id")
    return locked


def _assert_slot(
    *, scheduled_at: datetime.datetime, duration_minutes: int, interviewer: Staff
) -> None:
    """400 on `scheduled_at` for a past time or an overlap with the interviewer's bookings.

    Call with the interviewer locked. Candidates start at most `MAX_DURATION_MINUTES`
    before this slot, so the scan stays on the `(tenant, interviewer, scheduled_at)` index;
    the overlap itself is checked here on those few rows.
    """
    if scheduled_at <= timezone.now():
        raise ValidationError({"scheduled_at": "Choose a time in the future."})
    ends_at = scheduled_at + datetime.timedelta(minutes=duration_minutes)
    candidates = Interview.objects.alive().filter(
        interviewer=interviewer,
        status__in=BOOKED_STATUSES,
        scheduled_at__lt=ends_at,
        scheduled_at__gt=scheduled_at - datetime.timedelta(minutes=MAX_DURATION_MINUTES),
    )
    for booked in candidates.only("scheduled_at", "duration_minutes"):
        if booked.scheduled_at + datetime.timedelta(minutes=booked.duration_minutes) > (
            scheduled_at
        ):
            raise ValidationError(
                {"scheduled_at": "The interviewer already has an interview at that time."}
            )


def _assert_duration(duration_minutes: int) -> None:
    if not MIN_DURATION_MINUTES <= duration_minutes <= MAX_DURATION_MINUTES:
        raise ValidationError(
            {
                "duration_minutes": (
                    f"Between {MIN_DURATION_MINUTES} and {MAX_DURATION_MINUTES} minutes."
                )
            }
        )


def _move(application: Application, to: str, actor_id: uuid.UUID | None) -> None:
    assert_transition(application, to)
    application.status = to
    application.updated_by = actor_id
    application.save(update_fields=["status", "updated_by", "updated_at"])


def _announce(interview: Interview) -> None:
    tenant_id, interview_id = str(interview.tenant_id), str(interview.pk)
    transaction.on_commit(
        lambda: notify_interview_scheduled.delay(tenant_id=tenant_id, interview_id=interview_id)
    )


def _book(
    *,
    application: Application,
    scheduled_at: datetime.datetime,
    interviewer: Staff,
    duration_minutes: int,
    mode: str,
    location: str,
    actor_id: uuid.UUID | None,
    rescheduled_from: Interview | None = None,
) -> Interview:
    _assert_duration(duration_minutes)
    interviewer = _locked_interviewer(interviewer, tenant_id=application.tenant_id)
    _assert_slot(
        scheduled_at=scheduled_at, duration_minutes=duration_minutes, interviewer=interviewer
    )
    interview = Interview.objects.create(
        tenant_id=application.tenant_id,
        application=application,
        scheduled_at=scheduled_at,
        duration_minutes=duration_minutes,
        mode=mode,
        location=(location or "").strip(),
        interviewer=interviewer,
        status=InterviewStatus.SCHEDULED,
        rescheduled_from=rescheduled_from,
        created_by=actor_id,
        updated_by=actor_id,
    )
    _announce(interview)
    return interview


@transaction.atomic
def schedule_interview(
    *,
    application: Application,
    scheduled_at: datetime.datetime,
    interviewer: Staff,
    duration_minutes: int,
    mode: str,
    location: str,
    actor_id: uuid.UUID | None,
) -> Interview:
    """Book an interview; the application moves `under_review → interview_scheduled`.

    Only from `under_review` (D8), so an application holds one booking at a time; a new
    time for it is `reschedule_interview`. The applicant and the interviewer are told
    after commit.
    """
    application = _locked_application(application.pk)
    assert_transition(application, ApplicationStatus.INTERVIEW_SCHEDULED)
    interview = _book(
        application=application,
        scheduled_at=scheduled_at,
        interviewer=interviewer,
        duration_minutes=duration_minutes,
        mode=mode,
        location=location,
        actor_id=actor_id,
    )
    _move(application, ApplicationStatus.INTERVIEW_SCHEDULED, actor_id)
    return interview


def _assert_scheduled(interview: Interview) -> None:
    if interview.status != InterviewStatus.SCHEDULED:
        raise DomainRuleViolation(f"This interview is {interview.status}; it can no longer change.")


@transaction.atomic
def reschedule_interview(
    *,
    interview: Interview,
    scheduled_at: datetime.datetime,
    actor_id: uuid.UUID | None,
    interviewer: Staff | None = None,
    duration_minutes: int | None = None,
    mode: str | None = None,
    location: str | None = None,
) -> Interview:
    """The old row becomes `rescheduled`; a new booking replaces it and points back at it.

    Anything not given is carried over. The application stays `interview_scheduled`;
    one that has moved on (withdrawn, say) cannot be rescheduled for (409).
    """
    application = _locked_application(interview.application_id)
    old = _locked_interview(interview.pk)
    _assert_scheduled(old)
    if application.status != ApplicationStatus.INTERVIEW_SCHEDULED:
        assert_transition(application, ApplicationStatus.INTERVIEW_SCHEDULED)
    old.status = InterviewStatus.RESCHEDULED
    old.updated_by = actor_id
    old.save(update_fields=["status", "updated_by", "updated_at"])
    if duration_minutes is None:
        duration_minutes = old.duration_minutes
    return _book(
        application=application,
        scheduled_at=scheduled_at,
        interviewer=interviewer or old.interviewer,
        duration_minutes=duration_minutes,
        mode=mode or old.mode,
        location=old.location if location is None else location,
        actor_id=actor_id,
        rescheduled_from=old,
    )


@transaction.atomic
def record_result(
    *,
    interview: Interview,
    status: str,
    score: Decimal | None,
    recommendation: str,
    remarks: str | None,
    actor_id: uuid.UUID | None,
) -> Interview:
    """`completed` (score and recommendation required) or `no_show` (neither taken).

    Only once the interview's time has come (422 before). The application returns
    `interview_scheduled → under_review`.
    """
    if status not in RESULT_STATUSES:
        raise ValidationError({"status": "Record `completed` or `no_show`."})
    recommendation = recommendation or ""
    errors: dict[str, str] = {}
    if status == InterviewStatus.COMPLETED:
        if score is None:
            errors["score"] = "A completed interview needs a score."
        if not recommendation:
            errors["recommendation"] = "A completed interview needs a recommendation."
    else:
        if score is not None:
            errors["score"] = "A no-show has no score."
        if recommendation:
            errors["recommendation"] = "A no-show has no recommendation."
    if errors:
        raise ValidationError(errors)

    application = _locked_application(interview.application_id)
    interview = _locked_interview(interview.pk)
    _assert_scheduled(interview)
    if interview.scheduled_at > timezone.now():
        raise DomainRuleViolation("A result can be recorded only once the interview has started.")
    _move(application, ApplicationStatus.UNDER_REVIEW, actor_id)
    interview.status = status
    interview.score = score
    interview.recommendation = recommendation
    if remarks is not None:
        interview.remarks = remarks
    interview.updated_by = actor_id
    interview.save()
    return interview


@transaction.atomic
def cancel_interview(*, interview: Interview, actor_id: uuid.UUID | None) -> Interview:
    """Cancel a booking; an application still waiting on it returns to `under_review`.

    An application that has already left `interview_scheduled` (withdrawn) keeps its
    status: the cancellation only frees the interviewer's time.
    """
    application = _locked_application(interview.application_id)
    interview = _locked_interview(interview.pk)
    _assert_scheduled(interview)
    if application.status == ApplicationStatus.INTERVIEW_SCHEDULED:
        _move(application, ApplicationStatus.UNDER_REVIEW, actor_id)
    interview.status = InterviewStatus.CANCELED
    interview.updated_by = actor_id
    interview.save(update_fields=["status", "updated_by", "updated_at"])
    return interview


def remind_interviews(tenant_id: uuid.UUID) -> int:
    """Remind the day before (§12): every booking on tomorrow's date in the school's timezone.

    The caller binds the tenant (`for_each_tenant`). The applicant (skipped without an email)
    and the interviewer get `admissions.interview-scheduled` again. `reminder_sent_at` is
    stamped in the same savepoint as the notification, so each booking is reminded once; a
    rescheduled interview is a new row and is reminded for its new day. Deduping on the
    notification source would not work: the booking announcement already carries it. Locked
    rows are skipped. A failing reminder is logged and not retried: by the next run its
    interview is no longer tomorrow's. A school with the module switched off is skipped.
    """
    if not is_feature_enabled(FEATURE, tenant_id=tenant_id):
        return 0
    tenant = Tenant.objects.get(pk=tenant_id)
    zone = ZoneInfo(tenant.timezone)
    tomorrow = tenant.local_date() + datetime.timedelta(days=1)
    start = datetime.datetime.combine(tomorrow, datetime.time.min, tzinfo=zone)
    end = datetime.datetime.combine(
        tomorrow + datetime.timedelta(days=1), datetime.time.min, tzinfo=zone
    )
    due = (
        Interview.objects.alive()
        .filter(
            tenant_id=tenant_id,
            status=InterviewStatus.SCHEDULED,
            reminder_sent_at__isnull=True,
            scheduled_at__gte=start,
            scheduled_at__lt=end,
            application__deleted_at__isnull=True,
        )
        .select_related("application__tenant", "interviewer")
        .select_for_update(of=("self",), skip_locked=True)
        .order_by("scheduled_at", "pk")
    )
    reminded = 0
    now = timezone.now()
    for interview in due:
        try:
            # A savepoint per booking: one failure rolls back only its own reminder.
            with transaction.atomic():
                notifications.notify_interview_scheduled(interview)
                interview.reminder_sent_at = now
                interview.save(update_fields=["reminder_sent_at", "updated_at"])
        except Exception:
            logger.exception("Interview reminder failed for interview %s", interview.pk)
            continue
        reminded += 1
    return reminded
