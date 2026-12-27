"""§13's admissions reports: six kinds, each a `list[dict]` of rows.

Every kind reads its tables under the caller's record scope for the route's key first,
then narrows by the filters, so a filter can only shrink what the caller may read: a
`campus_id` outside the caller's reach matches nothing, as in the fees and attendance
reports. Each kind runs a fixed number of grouped queries, whatever the row count.

Campaign performance carries no fee income: the application fee is deferred (D1).
"""

from __future__ import annotations

import dataclasses
import datetime
import uuid
from collections.abc import Callable
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from django.db.models import (
    Avg,
    Case,
    Count,
    Exists,
    Max,
    OuterRef,
    Q,
    QuerySet,
    Subquery,
    Value,
    When,
)
from django.db.models.functions import Coalesce, TruncDate
from django.utils import timezone

from apps.admissions.applications.state import TERMINAL_STATUSES
from apps.admissions.campaigns.services import seats_filled_expression
from apps.admissions.models import (
    AdmissionCampaign,
    AdmissionDecision,
    Application,
    ApplicationDocument,
    ApplicationStatus,
    DecisionOutcome,
    DecisionStatus,
    Enquiry,
    Interview,
    InterviewStatus,
    Lead,
    LeadStage,
    Recommendation,
    VerificationStatus,
)
from core.api.exceptions import DomainRuleViolation
from core.rbac.models import User
from core.rbac.permissions import AnyOf, scope_queryset

#: Over this many rows `GET` is a 422 naming the limit; `POST` exports any size.
SYNCHRONOUS_REPORT_ROW_LIMIT = 1000

FUNNEL = "funnel"
CAMPAIGN_PERFORMANCE = "campaign-performance"
LEAD_PIPELINE = "lead-pipeline"
APPLICATION_REGISTER = "application-register"
#: The register lists applicants, so it needs their read key besides the report key.
APPLICATION_VIEW_PERMISSION = "admissions.application.view"
INTERVIEW_OUTCOMES = "interview-outcomes"
WAITLIST = "waitlist"
REPORT_KINDS = (
    FUNNEL,
    CAMPAIGN_PERFORMANCE,
    LEAD_PIPELINE,
    APPLICATION_REGISTER,
    INTERVIEW_OUTCOMES,
    WAITLIST,
)

_PLACEMENT = frozenset({"campaign_id", "academic_session_id", "campus_id", "class_id"})
_DATES = frozenset({"date_from", "date_to"})

#: The filters each kind takes; the query serializer refuses the rest with a 400.
#: `stage` is a lead stage in the pipeline and an application status in the register.
FILTERS_BY_KIND: dict[str, frozenset[str]] = {
    FUNNEL: _PLACEMENT | _DATES | {"source"},
    CAMPAIGN_PERFORMANCE: _PLACEMENT | _DATES | {"source"},
    LEAD_PIPELINE: _PLACEMENT | _DATES | {"source", "stage"},
    APPLICATION_REGISTER: _PLACEMENT | _DATES | {"source", "stage"},
    INTERVIEW_OUTCOMES: _PLACEMENT | _DATES,
    WAITLIST: _PLACEMENT,
}

#: The values `stage` takes, per kind that takes it.
STAGE_CHOICES: dict[str, tuple[str, ...]] = {
    LEAD_PIPELINE: tuple(LeadStage.values),
    APPLICATION_REGISTER: tuple(ApplicationStatus.values),
}


@dataclasses.dataclass(frozen=True)
class AdmissionReportFilters:
    """§13's filters. Dates are days in ``timezone``, the school's."""

    timezone: str = "UTC"
    campaign_id: uuid.UUID | None = None
    academic_session_id: uuid.UUID | None = None
    campus_id: uuid.UUID | None = None
    class_id: uuid.UUID | None = None
    source: str | None = None
    stage: str | None = None
    date_from: datetime.date | None = None
    date_to: datetime.date | None = None

    def to_payload(self) -> dict[str, str | None]:
        """The filters as JSON strings, for an export job's payload."""
        return {
            field.name: None if value is None else str(value)
            for field in dataclasses.fields(self)
            for value in (getattr(self, field.name),)
        }

    @classmethod
    def from_payload(cls, payload: dict) -> AdmissionReportFilters:
        def read(key: str, parse: Callable):
            value = payload.get(key)
            return parse(value) if value else None

        return cls(
            timezone=payload.get("timezone") or "UTC",
            campaign_id=read("campaign_id", uuid.UUID),
            academic_session_id=read("academic_session_id", uuid.UUID),
            campus_id=read("campus_id", uuid.UUID),
            class_id=read("class_id", uuid.UUID),
            source=read("source", str),
            stage=read("stage", str),
            date_from=read("date_from", datetime.date.fromisoformat),
            date_to=read("date_to", datetime.date.fromisoformat),
        )


@dataclasses.dataclass(frozen=True)
class _Paths:
    """Where each filter, and the campus record scope, lives on one table."""

    campus: str
    campaign: str = "admission_campaign_id"
    session: str = "admission_campaign__academic_session_id"
    school_class: str | None = "school_class_id"
    source: str | None = None
    stage: str | None = None
    date: str = "created_at"

    def under(self, prefix: str, *, date: str) -> _Paths:
        def join(path: str | None) -> str | None:
            return f"{prefix}{path}" if path else None

        return _Paths(
            campus=f"{prefix}{self.campus}",
            campaign=f"{prefix}{self.campaign}",
            session=f"{prefix}{self.session}",
            school_class=join(self.school_class),
            source=join(self.source),
            stage=None,
            date=date,
        )


# Enquiries and leads have no campus of their own: they are on their campaign's campus,
# and one with no campaign (or a school-wide one) is school-wide.
ENQUIRY = _Paths(campus="admission_campaign__campus_id", source="source")
LEAD = _Paths(campus="admission_campaign__campus_id", source="enquiry__source", stage="stage")
APPLICATION = _Paths(campus="campus_id", source="lead__enquiry__source", stage="status")
INTERVIEW = APPLICATION.under("application__", date="scheduled_at")
DECISION = APPLICATION.under("application__", date="decided_at")
CAMPAIGN = _Paths(
    campus="campus_id", campaign="pk", session="academic_session_id", school_class=None
)


@dataclasses.dataclass(frozen=True)
class _Reader:
    """The caller and the key their rows are read under."""

    user: object
    permission: str | AnyOf

    def rows(self, queryset: QuerySet, paths: _Paths) -> QuerySet:
        return _scoped_rows(queryset, paths, self.user, self.permission)


def _scoped_rows(queryset: QuerySet, paths: _Paths, user, permission: str | AnyOf) -> QuerySet:
    # `own_field=None`: a report has no "own" rows, so an `own` grant reads nothing.
    return scope_queryset(
        queryset,
        user,
        permission=permission,
        own_field=None,
        campus_field=paths.campus,
        campus_allows_null=True,
    )


def _narrow(
    queryset: QuerySet,
    filters: AdmissionReportFilters,
    paths: _Paths,
    *,
    dates: bool = True,
    placement: bool = True,
) -> QuerySet:
    """Apply ``filters`` on ``paths``. A campus filter is an exact match (no school-wide rows)."""
    if placement:
        for value, path in (
            (filters.campaign_id, paths.campaign),
            (filters.academic_session_id, paths.session),
            (filters.campus_id, paths.campus),
            (filters.class_id, paths.school_class),
        ):
            if value is not None and path is not None:
                queryset = queryset.filter(**{path: value})
    if filters.source and paths.source:
        queryset = queryset.filter(**{paths.source: filters.source})
    if filters.stage and paths.stage:
        queryset = queryset.filter(**{paths.stage: filters.stage})
    if dates:
        zone = ZoneInfo(filters.timezone)
        if filters.date_from is not None:
            queryset = queryset.filter(**{f"{paths.date}__gte": _start_of(filters.date_from, zone)})
        if filters.date_to is not None:
            end = _start_of(filters.date_to + datetime.timedelta(days=1), zone)
            queryset = queryset.filter(**{f"{paths.date}__lt": end})
    return queryset


def _start_of(day: datetime.date, zone: ZoneInfo) -> datetime.datetime:
    return datetime.datetime.combine(day, datetime.time.min, tzinfo=zone)


def _rate(numerator: int | None, denominator: int | None) -> Decimal | None:
    """A percentage to two places, or None when there is nothing to divide by."""
    if not denominator or numerator is None:
        return None
    return (Decimal(numerator) * 100 / Decimal(denominator)).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )


def _live_applications() -> QuerySet[Application]:
    return Application.objects.alive()


def _submitted(queryset: QuerySet[Application]) -> QuerySet[Application]:
    """A draft is not an application yet, for the funnel and the campaign volumes."""
    return queryset.exclude(status=ApplicationStatus.DRAFT)


def open_application_count(*, user: User, permission: str | AnyOf) -> int:
    """Submitted applications still waiting for an outcome or an enrolment, whatever their date."""
    applications = _submitted(_Reader(user, permission).rows(_live_applications(), APPLICATION))
    return applications.exclude(status__in=TERMINAL_STATUSES).count()


def _completed_interview() -> Exists:
    return Exists(
        Interview.objects.filter(
            application=OuterRef("pk"),
            status=InterviewStatus.COMPLETED,
            deleted_at__isnull=True,
        )
    )


def _approved_accept() -> Exists:
    return Exists(
        AdmissionDecision.objects.filter(
            application=OuterRef("pk"),
            status=DecisionStatus.APPROVED,
            decision=DecisionOutcome.ACCEPTED,
            deleted_at__isnull=True,
        )
    )


def _application_counts() -> dict:
    """The application stages past `application`, as `Count` aggregates."""
    return {
        "applications": Count("pk"),
        "interviewed": Count("pk", filter=Q(_completed_interview())),
        "accepted": Count("pk", filter=Q(_approved_accept())),
        "enrolled": Count("pk", filter=Q(status=ApplicationStatus.ENROLLED)),
    }


# ---- the six kinds -----------------------------------------------------------


def funnel(filters: AdmissionReportFilters, *, user, permission: str | AnyOf) -> list[dict]:
    """Enquiry → lead → application → interviewed → accepted → enrolled (§13.1).

    Each stage counts its own rows in the filters, so the rates compare stage volumes:
    `conversion_rate` against the stage before, `overall_rate` against enquiries.
    """
    reader = _Reader(user, permission)
    enquiries = _narrow(reader.rows(Enquiry.objects.alive(), ENQUIRY), filters, ENQUIRY).count()
    leads = _narrow(reader.rows(Lead.objects.alive(), LEAD), filters, LEAD).count()
    applications = _narrow(
        _submitted(reader.rows(_live_applications(), APPLICATION)), filters, APPLICATION
    ).aggregate(**_application_counts())

    stages = [
        ("enquiry", enquiries),
        ("lead", leads),
        ("application", applications["applications"]),
        ("interviewed", applications["interviewed"]),
        ("accepted", applications["accepted"]),
        ("enrolled", applications["enrolled"]),
    ]
    rows: list[dict] = []
    previous: int | None = None
    for stage, count in stages:
        rows.append(
            {
                "stage": stage,
                "count": count,
                "conversion_rate": None if previous is None else _rate(count, previous),
                "overall_rate": _rate(count, enquiries),
            }
        )
        previous = count
    return rows


def campaign_performance(
    filters: AdmissionReportFilters, *, user, permission: str | AnyOf
) -> list[dict]:
    """Per campaign: volumes, conversion and seat fill against the target (§13.2, no fees, D1).

    The campaign, session and campus filters pick the campaigns; class, source and the
    date range narrow the volumes. Seat fill is the campaign's own (`seat_holders`).
    """
    reader = _Reader(user, permission)
    campaigns = (
        _narrow(
            reader.rows(AdmissionCampaign.objects.alive(), CAMPAIGN),
            filters,
            CAMPAIGN,
            dates=False,
        )
        .annotate(seats_filled=seats_filled_expression())
        .order_by("name", "pk")
        .values(
            "pk",
            "name",
            "academic_session__name",
            "campus__name",
            "status",
            "seats_target",
            "seats_filled",
        )
    )
    campaign_ids = _narrow(
        reader.rows(AdmissionCampaign.objects.alive(), CAMPAIGN), filters, CAMPAIGN, dates=False
    ).values("pk")
    volumes = dataclasses.replace(filters, campaign_id=None, academic_session_id=None)

    def grouped(queryset: QuerySet, paths: _Paths, **aggregates) -> dict:
        return {
            row.pop("admission_campaign_id"): row
            for row in _narrow(queryset, volumes, paths)
            .filter(admission_campaign_id__in=campaign_ids)
            .order_by()
            .values("admission_campaign_id")
            .annotate(**aggregates)
        }

    enquiries = grouped(reader.rows(Enquiry.objects.alive(), ENQUIRY), ENQUIRY, n=Count("pk"))
    leads = grouped(reader.rows(Lead.objects.alive(), LEAD), LEAD, n=Count("pk"))
    applications = grouped(
        _submitted(reader.rows(_live_applications(), APPLICATION)),
        APPLICATION,
        **_application_counts(),
    )

    rows: list[dict] = []
    for campaign in campaigns:
        counts = applications.get(campaign["pk"], {})
        submitted = counts.get("applications", 0)
        rows.append(
            {
                "campaign_id": campaign["pk"],
                "campaign_name": campaign["name"],
                "academic_session": campaign["academic_session__name"],
                "campus": campaign["campus__name"] or "",
                "status": campaign["status"],
                "enquiries": enquiries.get(campaign["pk"], {}).get("n", 0),
                "leads": leads.get(campaign["pk"], {}).get("n", 0),
                "applications": submitted,
                "interviewed": counts.get("interviewed", 0),
                "accepted": counts.get("accepted", 0),
                "enrolled": counts.get("enrolled", 0),
                "conversion_rate": _rate(counts.get("enrolled", 0), submitted),
                "seats_target": campaign["seats_target"],
                "seats_filled": campaign["seats_filled"],
                "seat_fill_rate": _rate(campaign["seats_filled"], campaign["seats_target"]),
            }
        )
    return rows


def lead_pipeline(filters: AdmissionReportFilters, *, user, permission: str | AnyOf) -> list[dict]:
    """Leads per owner and stage, with overdue follow-ups (§13.3).

    No score band: lead scores stay null until AI-ADM-01 ships (D4).
    """
    reader = _Reader(user, permission)
    now = timezone.now()
    open_stage = ~Q(stage__in=[LeadStage.CONVERTED, LeadStage.LOST])
    groups = list(
        _narrow(reader.rows(Lead.objects.alive(), LEAD), filters, LEAD)
        .order_by()
        .values("assigned_to", "stage")
        .annotate(
            leads=Count("pk"),
            overdue_follow_ups=Count("pk", filter=open_stage & Q(next_follow_up_at__lt=now)),
        )
    )
    owner_ids = {group["assigned_to"] for group in groups if group["assigned_to"]}
    names = {
        user_row["pk"]: f"{user_row['first_name']} {user_row['last_name']}".strip()
        for user_row in User.objects.filter(pk__in=owner_ids).values(
            "pk", "first_name", "last_name"
        )
    }
    stage_order = {stage: index for index, stage in enumerate(LeadStage.values)}
    rows = [
        {
            "owner_id": group["assigned_to"],
            "owner_name": names.get(group["assigned_to"], ""),
            "stage": group["stage"],
            "leads": group["leads"],
            "overdue_follow_ups": group["overdue_follow_ups"],
        }
        for group in groups
    ]
    # Named owners first, then unassigned leads; stages in pipeline order.
    rows.sort(
        key=lambda row: (row["owner_name"] or "~", str(row["owner_id"]), stage_order[row["stage"]])
    )
    return rows


def _count_of(queryset: QuerySet) -> Coalesce:
    """A correlated per-application count, as a subquery (no join fan-out)."""
    return Coalesce(
        Subquery(
            queryset.filter(application=OuterRef("pk"))
            .order_by()
            .values("application")
            .annotate(n=Count("pk"))
            .values("n")[:1]
        ),
        0,
    )


def _first(queryset: QuerySet, field: str, *order) -> Subquery:
    """``field`` of the application's first row in ``order``."""
    return Subquery(queryset.filter(application=OuterRef("pk")).order_by(*order).values(field)[:1])


def _preferring(**condition) -> Case:
    """An ordering term that puts the rows matching ``condition`` first."""
    return Case(When(**condition, then=Value(0)), default=Value(1))


def application_register(
    filters: AdmissionReportFilters,
    *,
    user,
    permission: str | AnyOf,
    limit: int | None = None,
) -> list[dict]:
    """Every application with its document, interview and decision state (§13.4)."""
    reader = _Reader(user, permission)
    documents = ApplicationDocument.objects.filter(deleted_at__isnull=True)
    interviews = Interview.objects.filter(deleted_at__isnull=True).exclude(
        status=InterviewStatus.RESCHEDULED
    )
    completed_first = (_preferring(status=InterviewStatus.COMPLETED), "-scheduled_at")
    # The decision that stands: an approved one, else the draft awaiting approval.
    standing_first = (_preferring(status=DecisionStatus.APPROVED), "-created_at")
    decisions = AdmissionDecision.objects.filter(
        deleted_at__isnull=True,
        status__in=[DecisionStatus.APPROVED, DecisionStatus.PENDING_APPROVAL],
    )
    # Narrowed by both keys, so an export job stays inside the requester's application scope.
    applications = _scoped_rows(
        reader.rows(_live_applications(), APPLICATION),
        APPLICATION,
        user,
        APPLICATION_VIEW_PERMISSION,
    )
    queryset = (
        _narrow(applications, filters, APPLICATION)
        .annotate(
            documents_verified=_count_of(
                documents.filter(verification_status=VerificationStatus.VERIFIED)
            ),
            documents_pending=_count_of(
                documents.filter(verification_status=VerificationStatus.PENDING)
            ),
            documents_rejected=_count_of(
                documents.filter(verification_status=VerificationStatus.REJECTED)
            ),
            interview_status=_first(interviews, "status", *completed_first),
            interview_score=_first(interviews, "score", *completed_first),
            decision_outcome=_first(decisions, "decision", *standing_first),
            decision_status=_first(decisions, "status", *standing_first),
            offer_expires_at=_first(decisions, "offer_expires_at", *standing_first),
        )
        .order_by("application_no", "pk")
        .values(
            "pk",
            "application_no",
            "applicant_name",
            "guardian_name",
            "guardian_phone",
            "admission_campaign__name",
            "school_class__name",
            "campus__name",
            "status",
            "submitted_at",
            "documents_verified",
            "documents_pending",
            "documents_rejected",
            "interview_status",
            "interview_score",
            "decision_outcome",
            "decision_status",
            "offer_expires_at",
        )
    )
    if limit is not None:
        queryset = queryset[:limit]
    return [
        {
            "application_id": row["pk"],
            "application_no": row["application_no"],
            "applicant_name": row["applicant_name"],
            "guardian_name": row["guardian_name"],
            "guardian_phone": row["guardian_phone"],
            "campaign_name": row["admission_campaign__name"],
            "class_name": row["school_class__name"],
            "campus": row["campus__name"] or "",
            "status": row["status"],
            "submitted_at": row["submitted_at"],
            "documents_verified": row["documents_verified"],
            "documents_pending": row["documents_pending"],
            "documents_rejected": row["documents_rejected"],
            "interview_status": row["interview_status"] or "",
            "interview_score": row["interview_score"],
            "decision": row["decision_outcome"] or "",
            "decision_status": row["decision_status"] or "",
            "offer_expires_at": row["offer_expires_at"],
        }
        for row in queryset
    ]


def interview_outcomes(
    filters: AdmissionReportFilters, *, user, permission: str | AnyOf
) -> list[dict]:
    """Interviews per interviewer and day, in the school's timezone (§13.4).

    A `rescheduled` row is history: its replacement is counted instead.
    """
    reader = _Reader(user, permission)
    completed = Q(status=InterviewStatus.COMPLETED)
    groups = (
        _narrow(
            reader.rows(Interview.objects.alive(), INTERVIEW).filter(
                application__deleted_at__isnull=True
            ),
            filters,
            INTERVIEW,
        )
        .exclude(status=InterviewStatus.RESCHEDULED)
        .annotate(day=TruncDate("scheduled_at", tzinfo=ZoneInfo(filters.timezone)))
        .order_by()
        .values("day", "interviewer_id", "interviewer__first_name", "interviewer__last_name")
        .annotate(
            scheduled=Count("pk", filter=Q(status=InterviewStatus.SCHEDULED)),
            completed=Count("pk", filter=completed),
            no_show=Count("pk", filter=Q(status=InterviewStatus.NO_SHOW)),
            canceled=Count("pk", filter=Q(status=InterviewStatus.CANCELED)),
            recommended=Count("pk", filter=completed & Q(recommendation=Recommendation.RECOMMEND)),
            average_score=Avg("score", filter=completed),
        )
        .order_by("day", "interviewer__last_name", "interviewer__first_name", "interviewer_id")
    )
    return [
        {
            "date": group["day"],
            "interviewer_id": group["interviewer_id"],
            "interviewer_name": (
                f"{group['interviewer__first_name']} {group['interviewer__last_name']}"
            ).strip(),
            "scheduled": group["scheduled"],
            "completed": group["completed"],
            "no_show": group["no_show"],
            "canceled": group["canceled"],
            "recommended": group["recommended"],
            "average_score": (
                None
                if group["average_score"] is None
                else Decimal(group["average_score"]).quantize(
                    Decimal("0.01"), rounding=ROUND_HALF_UP
                )
            ),
        }
        for group in groups
    ]


def waitlist(
    filters: AdmissionReportFilters,
    *,
    user,
    permission: str | AnyOf,
    limit: int | None = None,
) -> list[dict]:
    """The approved waitlist per (campaign, class), in place order, with lapse history (§13.5).

    A row is an approved `waitlisted` decision whose application is still `waitlisted`.
    `offers_lapsed_in_class` counts that (campaign, class)'s `offer_lapsed` applications
    (D9), and `last_lapsed_offer_expired_at` is when the latest of those offers ran out.
    """
    reader = _Reader(user, permission)
    places = (
        _narrow(
            reader.rows(AdmissionDecision.objects.alive(), DECISION),
            filters,
            DECISION,
            dates=False,
        )
        .filter(
            status=DecisionStatus.APPROVED,
            decision=DecisionOutcome.WAITLISTED,
            application__status=ApplicationStatus.WAITLISTED,
            application__deleted_at__isnull=True,
        )
        .select_related(
            "application", "application__admission_campaign", "application__school_class"
        )
        .order_by(
            "application__admission_campaign__name",
            "application__admission_campaign_id",
            "application__school_class__name",
            "application__school_class_id",
            "waitlist_position",
            "decided_at",
        )
    )
    if limit is not None:
        places = places[:limit]
    lapses = {
        (group["admission_campaign_id"], group["school_class_id"]): group
        for group in _narrow(
            reader.rows(_live_applications(), APPLICATION),
            filters,
            APPLICATION,
            dates=False,
        )
        .filter(status=ApplicationStatus.OFFER_LAPSED)
        .order_by()
        .values("admission_campaign_id", "school_class_id")
        .annotate(
            lapsed=Count("pk", distinct=True),
            last_expiry=Max(
                "decisions__offer_expires_at",
                filter=Q(
                    decisions__status=DecisionStatus.APPROVED,
                    decisions__decision=DecisionOutcome.ACCEPTED,
                    decisions__deleted_at__isnull=True,
                ),
            ),
        )
    }
    rows: list[dict] = []
    for place in places:
        application = place.application
        lapse = lapses.get((application.admission_campaign_id, application.school_class_id), {})
        rows.append(
            {
                "campaign_name": application.admission_campaign.name,
                "class_name": application.school_class.name,
                "waitlist_position": place.waitlist_position,
                "application_no": application.application_no,
                "applicant_name": application.applicant_name,
                "waitlisted_at": place.decided_at,
                "offers_lapsed_in_class": lapse.get("lapsed", 0),
                "last_lapsed_offer_expired_at": lapse.get("last_expiry"),
            }
        )
    return rows


def build_report_rows(
    *,
    kind: str,
    filters: AdmissionReportFilters,
    user,
    permission: str | AnyOf,
    limit: int | None = None,
) -> list[dict]:
    """Run one kind for ``user`` under ``permission``; the endpoint and the export share it.

    ``limit`` bounds the row-per-record kinds in SQL; the grouped kinds are already small
    and are cut after the fact, so the endpoint's `limit + 1` check still works.
    """
    if kind == APPLICATION_REGISTER:
        return application_register(filters, user=user, permission=permission, limit=limit)
    if kind == WAITLIST:
        return waitlist(filters, user=user, permission=permission, limit=limit)
    builders = {
        FUNNEL: funnel,
        CAMPAIGN_PERFORMANCE: campaign_performance,
        LEAD_PIPELINE: lead_pipeline,
        INTERVIEW_OUTCOMES: interview_outcomes,
    }
    if kind not in builders:
        raise DomainRuleViolation(
            {"kind": f"Unknown report. Expected one of: {', '.join(REPORT_KINDS)}."}
        )
    rows = builders[kind](filters, user=user, permission=permission)
    return rows if limit is None else rows[:limit]
