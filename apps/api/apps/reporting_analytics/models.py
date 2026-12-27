"""Models of the reporting module (docs/05-database/entities/tenancy.md).

The owner of a saved report or a schedule is its ``created_by``.
"""

from __future__ import annotations

from django.db import models
from django.db.models import Q
from django.utils import timezone

from core.tenancy.models import TenantOwnedModel

NAME_MAX_LENGTH = 150
REPORT_KEY_MAX_LENGTH = 80
REASON_MAX_LENGTH = 40

SAVED_REPORT_NAME_UNIQUE = "saved_reports_unique_name_per_owner"


class ReportVisibility(models.TextChoices):
    PRIVATE = "private", "Only the owner"
    ROLE = "role", "Everyone with one role"
    TENANT = "tenant", "All staff of the school"


class SavedReport(TenantOwnedModel):
    """A named report with its filters, period and comparison.

    ``config`` is `engine.config_as_json`: a named period keeps its name, so the same saved
    report covers new dates each month.
    """

    name = models.CharField(max_length=NAME_MAX_LENGTH)
    report_key = models.CharField(max_length=REPORT_KEY_MAX_LENGTH)
    config = models.JSONField(default=dict)
    visibility = models.CharField(
        max_length=20, choices=ReportVisibility.choices, default=ReportVisibility.PRIVATE
    )
    shared_role = models.ForeignKey(
        "rbac.Role", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )

    class Meta:
        db_table = "saved_reports"
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "created_by", "name"],
                name=SAVED_REPORT_NAME_UNIQUE,
                condition=Q(deleted_at__isnull=True),
            ),
            models.CheckConstraint(
                condition=(
                    Q(visibility=ReportVisibility.ROLE, shared_role__isnull=False)
                    | (~Q(visibility=ReportVisibility.ROLE) & Q(shared_role__isnull=True))
                ),
                name="saved_reports_role_iff_role_shared",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "report_key"], name="saved_reports_key_idx"),
        ]

    def __str__(self) -> str:
        return self.name


class ScheduleFrequency(models.TextChoices):
    DAILY = "daily", "Every day"
    WEEKLY = "weekly", "Every week"
    MONTHLY = "monthly", "Every month"
    TERM_END = "term_end", "On the last day of each term"


class SchedulePausedReason(models.TextChoices):
    BY_USER = "by_user", "Paused by a person"
    OWNER_INACTIVE = "owner_inactive", "The owner's account is not active"
    OWNER_LOST_ACCESS = "owner_lost_access", "The owner may no longer export the report"


class ScheduleRunStatus(models.TextChoices):
    RUNNING = "running", "Running"
    SUCCEEDED = "succeeded", "Succeeded"
    FAILED = "failed", "Failed"
    SKIPPED = "skipped", "Skipped"


class ReportDeliveryStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    DELIVERED = "delivered", "Delivered"
    SKIPPED = "skipped", "Skipped"
    FAILED = "failed", "Failed"


class ReportResultReason(models.TextChoices):
    """Why a run or a delivery was skipped or failed. The labels go into the owner's notice."""

    MODULE_OFF = "module_off", "The report's module is turned off."
    REPORT_UNAVAILABLE = "report_unavailable", "The report is no longer available."
    FILTERS_INVALID = "filters_invalid", "A filter or period of the report can no longer be used."
    ERROR = "error", "An unexpected error stopped it."

    # Of a run only.
    NO_RECIPIENTS = "no_recipients", "Nobody is left to send it to."
    TOO_MANY_RECIPIENTS = "too_many_recipients", "It has more recipients than a schedule may have."
    NO_MATCHING_TERM = "no_matching_term", "The school calendar has no term for its period."
    DELIVERY_FAILED = "delivery_failed", "It could not be made for one or more recipients."
    NOBODY_RECEIVED = "nobody_received", "It was sent to none of its recipients."

    # Of a delivery only.
    NO_ACCESS = "no_access", "The recipient may not see the report."
    FILTER_OUT_OF_REACH = "filter_out_of_reach", "The recipient cannot reach one of its filters."
    SCHEDULE_DELETED = "schedule_deleted", "The schedule was deleted before it was sent."
    SCHOOL_SUSPENDED = "school_suspended", "The school was suspended."
    PDF_TOO_LARGE = "pdf_too_large", "The report has too many rows for a PDF."
    TIMED_OUT = "timed_out", "The file took too long to make."
    WORKER_LOST = "worker_lost", "Making the file was interrupted each time."
    TOO_LATE = "too_late", "It could not be sent in time."


class ReportSchedule(TenantOwnedModel):
    """Recurring delivery of the owner's own saved report.

    ``run_at`` is ``{"time": "07:30"}``, plus ``weekday`` (0 is Monday) when weekly or ``day``
    when monthly. ``recipients`` is ``{"user_ids": [], "role_ids": []}``. ``next_run_at`` is null
    while paused, and while a term-end schedule has no later term to wait for.
    """

    saved_report = models.ForeignKey(
        SavedReport, on_delete=models.PROTECT, related_name="schedules"
    )
    frequency = models.CharField(max_length=20, choices=ScheduleFrequency.choices)
    run_at = models.JSONField(default=dict)
    format = models.CharField(max_length=10, default="pdf")
    recipients = models.JSONField(default=dict)
    timezone = models.CharField(
        max_length=64, help_text="The school's timezone when next_run_at was worked out."
    )
    is_active = models.BooleanField(default=True)
    paused_reason = models.CharField(
        max_length=20, choices=SchedulePausedReason.choices, blank=True, default=""
    )
    last_run_at = models.DateTimeField(null=True, blank=True)
    last_run_status = models.CharField(
        max_length=20, choices=ScheduleRunStatus.choices, blank=True, default=""
    )
    next_run_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "report_schedules"
        constraints = [
            models.CheckConstraint(
                condition=Q(is_active=True, paused_reason="")
                | (Q(is_active=False) & ~Q(paused_reason="")),
                name="report_schedules_reason_iff_paused",
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "is_active", "next_run_at"], name="report_schedules_due_idx"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.frequency} schedule of {self.saved_report_id}"


class ReportScheduleRun(TenantOwnedModel):
    """One due time of a schedule. ``local_date`` is its date in the school's timezone."""

    schedule = models.ForeignKey(ReportSchedule, on_delete=models.CASCADE, related_name="runs")
    scheduled_for = models.DateTimeField()
    local_date = models.DateField()
    status = models.CharField(
        max_length=20, choices=ScheduleRunStatus.choices, default=ScheduleRunStatus.RUNNING
    )
    reason = models.CharField(
        max_length=REASON_MAX_LENGTH, blank=True, default="", help_text="A code, not a sentence."
    )

    class Meta:
        db_table = "report_schedule_runs"
        constraints = [
            # At most one delivery per local date, whatever happens to the schedule's time.
            models.UniqueConstraint(
                fields=["tenant", "schedule", "local_date"],
                name="report_schedule_runs_unique_date",
                condition=Q(deleted_at__isnull=True),
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant"],
                name="report_schedule_runs_open_idx",
                condition=Q(status=ScheduleRunStatus.RUNNING),
            ),
        ]

    def __str__(self) -> str:
        return f"{self.schedule_id} on {self.local_date}"


class ReportDelivery(TenantOwnedModel):
    """One recipient's copy of one run.

    ``config`` is `engine.freeze_config`, its dates fixed at the time the run was due, plus the
    ``format`` and, once a file is made, its number of ``rows``. ``scopes`` is what its recipient
    reached when the file was made (`deliveries.access.export_scopes`). ``attempts`` identifies the
    worker that holds a pending delivery; ``next_attempt_at`` is when another one may take it.
    """

    run = models.ForeignKey(ReportScheduleRun, on_delete=models.CASCADE, related_name="deliveries")
    user = models.ForeignKey("rbac.User", on_delete=models.CASCADE, related_name="+")
    report_key = models.CharField(max_length=REPORT_KEY_MAX_LENGTH)
    config = models.JSONField(default=dict)
    scopes = models.JSONField(default=dict)
    status = models.CharField(
        max_length=20, choices=ReportDeliveryStatus.choices, default=ReportDeliveryStatus.PENDING
    )
    reason = models.CharField(
        max_length=REASON_MAX_LENGTH, blank=True, default="", help_text="A code, not a sentence."
    )
    attempts = models.PositiveSmallIntegerField(default=0)
    next_attempt_at = models.DateTimeField(default=timezone.now)
    file = models.ForeignKey(
        "files.File", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    delivered_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "report_deliveries"
        verbose_name_plural = "report deliveries"
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "run", "user"],
                name="report_deliveries_unique_user_per_run",
                condition=Q(deleted_at__isnull=True),
            ),
        ]
        indexes = [
            models.Index(
                fields=["tenant", "next_attempt_at"],
                name="report_deliveries_pending_idx",
                condition=Q(status=ReportDeliveryStatus.PENDING),
            ),
        ]

    def __str__(self) -> str:
        return f"{self.run_id} for {self.user_id}"
