"""Business rules for admission campaigns (module doc §5.1, §6, §11).

Classes are tenant-structural, not session-scoped (`school_organization.Class`), so a
campaign's target classes "belong to its session" when they are live, active classes
of the school. A clone keeps a target class that is still live and otherwise remaps it
by `classes.code` to the live class now carrying that code, or drops it.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Iterable

from django.db import IntegrityError, transaction
from django.db.models import Count, Exists, IntegerField, OuterRef, Q, QuerySet, Subquery
from django.db.models.functions import Coalesce
from rest_framework.exceptions import ErrorDetail, ValidationError

from apps.admissions.models import (
    AdmissionCampaign,
    AdmissionDecision,
    Application,
    ApplicationStatus,
    CampaignStatus,
    DecisionOutcome,
    DecisionStatus,
)
from apps.school_organization.models import AcademicSession, Class
from core.api.exceptions import Conflict, DomainRuleViolation
from core.tenancy.locks import AdvisoryLockNamespace, advisory_xact_lock

#: Fields a write may set; status and publishing move only through the actions below.
EDITABLE_FIELDS = (
    "name",
    "academic_session",
    "campus",
    "target_class_ids",
    "start_date",
    "end_date",
    "seats_target",
    "application_fee",
    "form_schema",
    "required_documents",
    "description",
)
_FROZEN_STATUSES = (CampaignStatus.CLOSED, CampaignStatus.ARCHIVED)


def seat_holders() -> QuerySet[Application]:
    """Live applications holding a seat: the one definition of "filled" (§6, D9).

    An application holds a seat once it is enrolled, or while it is `accepted` on an
    approved accept. Counting applications rather than decisions keeps an enrolled
    applicant (whose approved accept stays) to one seat, and frees the seat of a lapsed
    or withdrawn offer, which D9 hands to the waitlist.
    """
    approved_accept = AdmissionDecision.objects.filter(
        application=OuterRef("pk"),
        status=DecisionStatus.APPROVED,
        decision=DecisionOutcome.ACCEPTED,
        deleted_at__isnull=True,
    )
    return Application.objects.filter(deleted_at__isnull=True).filter(
        Q(status=ApplicationStatus.ENROLLED)
        | (Q(status=ApplicationStatus.ACCEPTED) & Q(Exists(approved_accept)))
    )


def seats_filled_expression() -> Coalesce:
    """`seat_holders` per campaign, as a correlated subquery for `annotate` (no N+1)."""
    holding = (
        seat_holders()
        .filter(admission_campaign=OuterRef("pk"))
        .order_by()
        .values("admission_campaign")
        .annotate(filled=Count("pk"))
        .values("filled")
    )
    return Coalesce(Subquery(holding, output_field=IntegerField()), 0)


def seats_filled(campaign_id: uuid.UUID) -> int:
    """Seats taken in one campaign; read it under `lock_campaign_seats` to act on it."""
    return seat_holders().filter(admission_campaign_id=campaign_id).count()


def lock_campaign_seats(campaign_id: uuid.UUID) -> None:
    """Serialise every write that fills or orders a campaign's seats, until commit.

    Approving a decision and enrolling (D11) both take it before counting seats or
    waitlist places, so two approvers cannot both take the last seat.
    """
    advisory_xact_lock(AdvisoryLockNamespace.ADMISSION_SEATS, campaign_id)


def with_seats_filled(queryset: QuerySet[AdmissionCampaign]) -> QuerySet[AdmissionCampaign]:
    return queryset.annotate(seats_filled=seats_filled_expression())


def campaign_is_open(campaign: AdmissionCampaign, *, on: datetime.date) -> bool:
    """Whether the campaign takes applications on ``on`` (§11)."""
    return (
        campaign.deleted_at is None
        and campaign.status == CampaignStatus.OPEN
        and campaign.start_date <= on <= campaign.end_date
    )


def class_admission_error(campaign: AdmissionCampaign, school_class: Class) -> str | None:
    """Why ``campaign`` cannot admit into ``school_class``, or None when it can (§11)."""
    if school_class.deleted_at is not None or not school_class.is_active:
        return "This class is no longer active."
    targets = {str(pk) for pk in campaign.target_class_ids}
    if targets and str(school_class.pk) not in targets:
        return "The campaign does not admit into this class."
    return None


def _assert_dates(session: AcademicSession, start: datetime.date, end: datetime.date) -> None:
    errors: dict[str, str] = {}
    if start < session.start_date or start > session.end_date:
        errors["start_date"] = "The campaign must start within its academic session."
    if end < start:
        errors["end_date"] = "The campaign cannot end before it starts."
    elif end > session.end_date:
        errors["end_date"] = "The campaign must end within its academic session."
    if errors:
        raise ValidationError(errors)


def _assert_target_classes(class_ids: Iterable[str]) -> None:
    ids = list(class_ids)
    if len(set(ids)) != len(ids):
        raise ValidationError({"target_class_ids": "Each class is listed once."})
    live_classes = Class.objects.alive().filter(pk__in=ids, is_active=True)
    live = {str(pk) for pk in live_classes.values_list("pk", flat=True)}
    if live != set(ids):
        raise ValidationError(
            {"target_class_ids": "Every target class must be an active class of this school."}
        )


def _validate(campaign: AdmissionCampaign) -> None:
    _assert_dates(campaign.academic_session, campaign.start_date, campaign.end_date)
    _assert_target_classes(campaign.target_class_ids)


def _save(campaign: AdmissionCampaign) -> AdmissionCampaign:
    """Save, turning the (session, campus, name) unique into a readable 409."""
    try:
        with transaction.atomic():
            campaign.save()
    except IntegrityError as exc:
        raise Conflict(
            "A campaign with this name already exists for that session and campus."
        ) from exc
    return campaign


def create_campaign(*, data: dict, actor_id: uuid.UUID, tenant_id: uuid.UUID) -> AdmissionCampaign:
    """A new campaign, always a `draft` that is not on the website yet."""
    campaign = AdmissionCampaign(
        tenant_id=tenant_id,
        status=CampaignStatus.DRAFT,
        is_published_on_website=False,
        created_by=actor_id,
        updated_by=actor_id,
        **{field: data[field] for field in EDITABLE_FIELDS if field in data},
    )
    _validate(campaign)
    return _save(campaign)


def update_campaign(
    *, campaign: AdmissionCampaign, data: dict, actor_id: uuid.UUID
) -> AdmissionCampaign:
    """Apply a partial edit, rechecking only the rules the edit touches.

    A class deactivated or a session moved after the campaign was set up must not
    block an unrelated edit such as the seat target.
    """
    if campaign.status in _FROZEN_STATUSES:
        raise DomainRuleViolation("A closed or archived campaign can no longer be edited.")
    for field in EDITABLE_FIELDS:
        if field in data:
            setattr(campaign, field, data[field])
    campaign.updated_by = actor_id
    if data.keys() & {"academic_session", "start_date", "end_date"}:
        _assert_dates(campaign.academic_session, campaign.start_date, campaign.end_date)
    if "target_class_ids" in data:
        _assert_target_classes(campaign.target_class_ids)
    return _save(campaign)


def _locked(campaign: AdmissionCampaign) -> AdmissionCampaign:
    """The row under `SELECT ... FOR UPDATE`, so two lifecycle actions cannot interleave."""
    rows = AdmissionCampaign.objects.select_for_update(of=("self",)).select_related("tenant")
    return rows.get(pk=campaign.pk)


@transaction.atomic
def publish_campaign(*, campaign: AdmissionCampaign, actor_id: uuid.UUID) -> AdmissionCampaign:
    """Put the campaign on the website; a draft opens at the same time."""
    campaign = _locked(campaign)
    if campaign.status in _FROZEN_STATUSES:
        raise DomainRuleViolation("A closed or archived campaign cannot be published.")
    if campaign.end_date < campaign.tenant.local_date():
        raise ValidationError(
            {"end_date": [ErrorDetail("This campaign has already ended.", code="campaign_ended")]}
        )
    campaign.status = CampaignStatus.OPEN
    campaign.is_published_on_website = True
    campaign.updated_by = actor_id
    campaign.save(update_fields=["status", "is_published_on_website", "updated_by", "updated_at"])
    return campaign


@transaction.atomic
def close_campaign(*, campaign: AdmissionCampaign, actor_id: uuid.UUID) -> AdmissionCampaign:
    """Stop taking applications and take the campaign off the website."""
    campaign = _locked(campaign)
    if campaign.status in _FROZEN_STATUSES:
        raise DomainRuleViolation("This campaign is already closed.")
    campaign.status = CampaignStatus.CLOSED
    campaign.is_published_on_website = False
    campaign.updated_by = actor_id
    campaign.save(update_fields=["status", "is_published_on_website", "updated_by", "updated_at"])
    return campaign


def _remap_classes(class_ids: list[str]) -> list[str]:
    """Keep live classes; remap the rest by `code` to the live class holding it; drop the rest."""
    rows = {str(row.pk): row for row in Class.objects.filter(pk__in=class_ids)}
    codes = {row.code for row in rows.values() if row.code}
    live_by_code = {
        row.code: str(row.pk)
        for row in Class.objects.alive().filter(code__in=codes, is_active=True)
    }
    remapped: list[str] = []
    for class_id in class_ids:
        row = rows.get(class_id)
        if row is None:
            continue
        if row.deleted_at is None and row.is_active:
            target: str | None = class_id
        else:
            target = live_by_code.get(row.code) if row.code else None
        if target is not None and target not in remapped:
            remapped.append(target)
    return remapped


def _shift(day: datetime.date, by: datetime.timedelta, session: AcademicSession) -> datetime.date:
    return min(max(day + by, session.start_date), session.end_date)


def clone_campaign(
    *,
    source: AdmissionCampaign,
    academic_session: AcademicSession,
    actor_id: uuid.UUID,
    name: str | None = None,
) -> AdmissionCampaign:
    """A new `draft` copy of ``source`` in ``academic_session`` (§6).

    Dates move by the gap between the two sessions' starts and are clamped into the
    target session, so a May intake stays a May intake.
    """
    offset = academic_session.start_date - source.academic_session.start_date
    clone = AdmissionCampaign(
        tenant_id=source.tenant_id,
        name=name or source.name,
        academic_session=academic_session,
        campus_id=source.campus_id,
        target_class_ids=_remap_classes([str(pk) for pk in source.target_class_ids]),
        start_date=_shift(source.start_date, offset, academic_session),
        end_date=_shift(source.end_date, offset, academic_session),
        seats_target=source.seats_target,
        application_fee=source.application_fee,
        form_schema=source.form_schema,
        required_documents=list(source.required_documents),
        description=source.description,
        status=CampaignStatus.DRAFT,
        is_published_on_website=False,
        created_by=actor_id,
        updated_by=actor_id,
    )
    return _save(clone)
