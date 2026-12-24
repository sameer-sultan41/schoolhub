"""Business rules for leads (module doc §5.3, §6, §11, §12; D10).

A lead moves `new → contacted → engaged` by hand and can be marked `lost` with a
reason. `application_started` is set only by `convert_lead`, and `converted` by the
application's submission (PR C), so staff never set either directly.
"""

from __future__ import annotations

import datetime
import logging
import uuid

from django.db import transaction
from django.db.models import Q, QuerySet
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.admissions.campaigns.services import campaign_is_open, class_admission_error
from apps.admissions.contacts import assert_staff_user, required_phone
from apps.admissions.models import (
    AdmissionCampaign,
    Application,
    ApplicationStatus,
    Enquiry,
    Lead,
    LeadStage,
    SubmittedVia,
)
from apps.admissions.numbering import allocate_application_number
from apps.admissions.views import FEATURE
from apps.school_organization.models import Campus, Class
from core.api.exceptions import Conflict, DomainRuleViolation
from core.tenancy.features import is_feature_enabled

logger = logging.getLogger(__name__)

#: Fields a write may set; `stage` and `lost_reason` follow their own rules below.
EDITABLE_FIELDS = (
    "admission_campaign",
    "guardian_name",
    "phone",
    "email",
    "student_name",
    "student_dob",
    "school_class",
    "assigned_to",
    "last_contact_at",
    "next_follow_up_at",
    "notes",
)
#: Still in the pipeline: a duplicate of one of these is worth flagging, and it is reminded.
OPEN_STAGES = (
    LeadStage.NEW,
    LeadStage.CONTACTED,
    LeadStage.ENGAGED,
    LeadStage.APPLICATION_STARTED,
)
#: The stages a PATCH may set.
STAFF_STAGES = (LeadStage.NEW, LeadStage.CONTACTED, LeadStage.ENGAGED, LeadStage.LOST)


def is_follow_up_due(lead: Lead, *, now: datetime.datetime | None = None) -> bool:
    """The reminder sweep's rule: an open stage whose follow-up time has passed."""
    due_at = lead.next_follow_up_at
    return lead.stage in OPEN_STAGES and due_at is not None and due_at <= (now or timezone.now())


def find_open_duplicate(lead: Lead, *, among: QuerySet[Lead]) -> Lead | None:
    """The oldest other open lead in ``among`` with the same phone, or the same email.

    ``among`` is the caller's record-scoped queryset, so the answer never names a row
    the caller cannot read (ADR-0031).
    """
    match = Q(phone=lead.phone)
    if lead.email:
        match |= Q(email__iexact=lead.email)
    rows = among.filter(match, stage__in=OPEN_STAGES).exclude(pk=lead.pk)
    return rows.order_by("created_at").first()


def create_lead(
    *,
    data: dict,
    actor_id: uuid.UUID | None,
    tenant_id: uuid.UUID,
    enquiry: Enquiry | None = None,
) -> Lead:
    """A new lead, always at stage `new`."""
    lead = Lead(
        tenant_id=tenant_id,
        enquiry=enquiry,
        stage=LeadStage.NEW,
        created_by=actor_id,
        updated_by=actor_id,
        **{field: data[field] for field in EDITABLE_FIELDS if field in data},
    )
    lead.phone = required_phone(lead.phone)
    assert_staff_user(lead.assigned_to, tenant_id=tenant_id, field="assigned_to")
    lead.save()
    return lead


def update_lead(*, lead: Lead, data: dict, actor_id: uuid.UUID) -> Lead:
    """Apply a partial edit; moving `next_follow_up_at` re-arms its reminder (D10)."""
    if lead.stage == LeadStage.CONVERTED:
        raise DomainRuleViolation("A converted lead can no longer be edited.")
    previous_follow_up = lead.next_follow_up_at
    for field in EDITABLE_FIELDS:
        if field in data:
            setattr(lead, field, data[field])
    lead.phone = required_phone(lead.phone)
    if "assigned_to" in data:
        assert_staff_user(lead.assigned_to, tenant_id=lead.tenant_id, field="assigned_to")
    if "stage" in data:
        _apply_stage(lead, data["stage"], data.get("lost_reason"))
    elif "lost_reason" in data and lead.stage == LeadStage.LOST:
        _apply_stage(lead, LeadStage.LOST, data["lost_reason"])
    if lead.next_follow_up_at != previous_follow_up:
        lead.follow_up_reminded_at = None
    lead.updated_by = actor_id
    lead.save()
    return lead


def _apply_stage(lead: Lead, stage: str, lost_reason: str | None) -> None:
    if stage not in STAFF_STAGES:
        raise ValidationError({"stage": "This stage is set by converting the lead."})
    if lead.stage == LeadStage.APPLICATION_STARTED:
        raise DomainRuleViolation("This lead has an application; its stage follows it.")
    if stage == LeadStage.LOST:
        reason = (lost_reason if lost_reason is not None else lead.lost_reason).strip()
        if not reason:
            raise ValidationError({"lost_reason": "Say why the lead was lost."})
        lead.lost_reason = reason
    else:
        lead.lost_reason = ""
    lead.stage = stage


def _locked(lead: Lead) -> Lead:
    rows = Lead.objects.select_for_update(of=("self",)).select_related("tenant")
    return rows.get(pk=lead.pk)


@transaction.atomic
def convert_lead(
    *,
    lead: Lead,
    campaign: AdmissionCampaign,
    actor_id: uuid.UUID,
    applicant_dob=None,
    school_class: Class | None = None,
    campus: Campus | None = None,
) -> Application:
    """A `draft` dashboard application for the lead; the lead moves to `application_started`.

    The lead becomes `converted` when that application is submitted (PR C). A lead
    converts once: a second attempt is a 409, whatever happened to the first application.
    """
    lead = _locked(lead)
    if lead.stage == LeadStage.LOST:
        raise DomainRuleViolation("A lost lead cannot be converted.")
    if lead.stage in (LeadStage.APPLICATION_STARTED, LeadStage.CONVERTED) or (
        Application.objects.alive().filter(lead=lead).exists()
    ):
        raise Conflict("This lead has already been converted to an application.")

    today = lead.tenant.local_date()
    if not campaign_is_open(campaign, on=today):
        raise ValidationError(
            {"admission_campaign_id": "This campaign is not taking applications."}
        )
    dob = applicant_dob or lead.student_dob
    target_class = school_class or lead.school_class
    errors: dict[str, str] = {}
    if dob is None:
        errors["applicant_dob"] = "The lead has no date of birth; give one."
    if target_class is None:
        errors["class_id"] = "The lead has no class; give one."
    elif (problem := class_admission_error(campaign, target_class)) is not None:
        errors["class_id"] = problem
    # The view has checked the caller's reach; a campus campaign admits only into its own.
    if campus is not None and campaign.campus_id not in (None, campus.pk):
        errors["campus_id"] = "The campaign admits only into its own campus."
    placed_on = campus or campaign.campus
    if errors:
        raise ValidationError(errors)

    application = Application.objects.create(
        tenant_id=lead.tenant_id,
        application_no=allocate_application_number(
            tenant_id=lead.tenant_id, on_date=today, campus=placed_on
        ),
        admission_campaign=campaign,
        lead=lead,
        applicant_name=lead.student_name,
        applicant_dob=dob,
        guardian_name=lead.guardian_name,
        guardian_phone=lead.phone,
        guardian_email=lead.email,
        school_class=target_class,
        campus=placed_on,
        submitted_via=SubmittedVia.DASHBOARD,
        status=ApplicationStatus.DRAFT,
        created_by=actor_id,
        updated_by=actor_id,
    )
    lead.stage = LeadStage.APPLICATION_STARTED
    if lead.admission_campaign_id is None:
        lead.admission_campaign = campaign
    lead.updated_by = actor_id
    lead.save(update_fields=["stage", "admission_campaign", "updated_by", "updated_at"])
    return application


def remind_tenant_follow_ups(tenant_id: uuid.UUID) -> int:
    """Remind once per due follow-up; the caller binds the tenant (`for_each_tenant`).

    `follow_up_reminded_at` is stamped in the same transaction as the notification, and
    `update_lead` clears it when `next_follow_up_at` moves, so each due time is reminded
    exactly once (D10). Locked rows are skipped: an overlapping sweep leaves them to the
    one holding them. A lead whose reminder fails is logged and left unstamped, so the
    next sweep retries it; the rest are still reminded. A school with the module switched off
    is skipped.
    """
    if not is_feature_enabled(FEATURE, tenant_id=tenant_id):
        return 0
    from apps.admissions.notifications import front_desk_recipients, notify_follow_up_due

    now = timezone.now()
    due = (
        Lead.objects.alive()
        .filter(
            tenant_id=tenant_id,
            stage__in=OPEN_STAGES,
            next_follow_up_at__lte=now,
            follow_up_reminded_at__isnull=True,
        )
        .select_related("tenant")
        .select_for_update(of=("self",), skip_locked=True)
        .order_by("next_follow_up_at")
    )
    front_desk = front_desk_recipients(tenant_id)
    reminded = 0
    for lead in due:
        try:
            # A savepoint per lead: one failure rolls back only its own reminder.
            with transaction.atomic():
                notify_follow_up_due(lead, front_desk=front_desk)
                lead.follow_up_reminded_at = now
                lead.save(update_fields=["follow_up_reminded_at"])
        except Exception:
            logger.exception("Follow-up reminder failed for lead %s", lead.pk)
            continue
        reminded += 1
    return reminded
