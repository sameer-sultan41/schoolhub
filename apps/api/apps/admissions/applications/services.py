"""Business rules for applications (module doc §6, §7.1, §11, §12; D3, D5, D8).

An application is created as a `draft` with its number already allocated, and moves
only along the D8 edges in `state.py`. A draft may leave required answers blank;
`:submit` needs all of them. The campaign must be open on the school's today, unless
the actor holds the late override (`admissions.campaign.update`, decided by the view).

Applicant tokens (D5) are stored as sha256 hex only. The raw value is returned once
to the caller and written to no row.
"""

from __future__ import annotations

import datetime
import hashlib
import hmac
import secrets
import uuid
from dataclasses import dataclass

from django.conf import settings
from django.db import transaction
from django.db.models import Q, QuerySet
from django.utils import timezone
from django.utils.crypto import salted_hmac
from rest_framework.exceptions import ErrorDetail, NotFound, ValidationError

from apps.admissions.applications.state import (
    TERMINAL_STATUSES,
    InvalidTransition,
    assert_transition,
)
from apps.admissions.campaigns.services import campaign_is_open, class_admission_error
from apps.admissions.constants import TRACKING_LINK_TTL
from apps.admissions.contacts import required_phone
from apps.admissions.form_schema import validate_form_data
from apps.admissions.models import (
    AdmissionCampaign,
    AdmissionDecision,
    Application,
    ApplicationDocument,
    ApplicationDocumentUpload,
    ApplicationStatus,
    CampaignStatus,
    Interview,
    InterviewStatus,
    LeadStage,
    VerificationStatus,
)
from apps.admissions.notifications import (
    APPLICATION_SOURCE,
    DECISION_REMINDER_SOURCE,
    DECISION_SOURCE,
    DOCUMENT_SOURCE,
    INTERVIEW_SOURCE,
)
from apps.admissions.numbering import allocate_application_number
from apps.admissions.tasks import notify_application_submitted
from core.api.exceptions import DomainRuleViolation
from core.notifications.models import Notification

S = ApplicationStatus

#: Fields a write may set; status, numbers, tokens and review fields have their own paths.
EDITABLE_FIELDS = (
    "applicant_name",
    "applicant_dob",
    "applicant_gender",
    "guardian_name",
    "guardian_phone",
    "guardian_email",
    "school_class",
    "campus",
    "form_data",
)
#: Still before a decision, so the details may be corrected.
EDITABLE_STATUSES = (
    S.DRAFT,
    S.SUBMITTED,
    S.UNDER_REVIEW,
    S.DOCUMENTS_PENDING,
    S.INTERVIEW_SCHEDULED,
)
#: The application fields `is_complete` checks, by the name the API uses.
REQUIRED_FIELDS = {
    "applicant_name": "applicant_name",
    "applicant_dob": "applicant_dob",
    "guardian_name": "guardian_name",
    "guardian_phone": "guardian_phone",
    "class_id": "school_class_id",
}
#: `:review` starts a review; the other ways into `under_review` belong to the interview
#: and decision services.
REVIEW_SOURCES = (S.SUBMITTED, S.DOCUMENTS_PENDING)
#: A late override reopens a campaign whose window passed or that was closed, never one
#: that was never opened or has been archived.
LATE_OVERRIDE_STATUSES = (CampaignStatus.OPEN, CampaignStatus.CLOSED)


def _digest(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


# ---- the campaign window -------------------------------------------------


def needs_late_override(campaign: AdmissionCampaign, *, on: datetime.date) -> bool:
    """Whether an application to ``campaign`` on ``on`` is late (§11)."""
    return not campaign_is_open(campaign, on=on)


def _assert_campaign_takes_applications(
    campaign: AdmissionCampaign, *, on: datetime.date, actor_has_late_override: bool
) -> None:
    if not needs_late_override(campaign, on=on):
        return
    if (
        actor_has_late_override
        and campaign.deleted_at is None
        and campaign.status in LATE_OVERRIDE_STATUSES
    ):
        return
    raise ValidationError(
        {
            "admission_campaign_id": [
                ErrorDetail("This campaign is not taking applications.", code="campaign_closed")
            ]
        }
    )


# ---- form answers --------------------------------------------------------


def _with_nothing_required(schema: dict) -> dict:
    fields = (schema or {}).get("fields", [])
    return {"fields": [{**field, "required": False} for field in fields]}


def clean_form_data(schema: dict, data: dict, *, required: bool) -> dict:
    """``data`` checked against the campaign form, errors keyed under `form_data`.

    A draft (``required=False``) may leave required answers blank; everything else
    about each answer is still checked.
    """
    effective = schema if required else _with_nothing_required(schema)
    try:
        return validate_form_data(effective, data)
    except ValidationError as exc:
        detail = exc.detail
        if isinstance(detail, dict) and set(detail) == {"form_data"}:
            raise ValidationError({"form_data": detail["form_data"]}) from exc
        raise ValidationError({"form_data": detail}) from exc


def _missing_answers(schema: dict, data: dict) -> list[str]:
    try:
        validate_form_data(schema, data)
    except ValidationError as exc:
        detail = exc.detail if isinstance(exc.detail, dict) else {}
        return [
            key
            for key, errors in detail.items()
            if any(getattr(error, "code", None) == "required" for error in errors)
        ]
    return []


# ---- placement -----------------------------------------------------------


def _assert_placement(application: Application, campaign: AdmissionCampaign) -> None:
    """The class is one the campaign admits into; the campaign's campus, if any, wins."""
    errors: dict[str, str] = {}
    problem = class_admission_error(campaign, application.school_class)
    if problem is not None:
        errors["class_id"] = problem
    if campaign.campus_id is not None:
        if application.campus_id not in (None, campaign.campus_id):
            errors["campus_id"] = "The campaign admits only into its own campus."
        else:
            application.campus_id = campaign.campus_id
    if errors:
        raise ValidationError(errors)


# ---- create, edit, lifecycle ----------------------------------------------


@transaction.atomic
def create_application(
    *,
    campaign: AdmissionCampaign,
    data: dict,
    submitted_via: str,
    actor_id: uuid.UUID | None,
    tenant_id: uuid.UUID,
    actor_has_late_override: bool = False,
) -> Application:
    """A new `draft`, numbered now so a draft already has a reference to quote."""
    today = campaign.tenant.local_date()
    _assert_campaign_takes_applications(
        campaign, on=today, actor_has_late_override=actor_has_late_override
    )
    application = Application(
        tenant_id=tenant_id,
        admission_campaign=campaign,
        submitted_via=submitted_via,
        status=S.DRAFT,
        created_by=actor_id,
        updated_by=actor_id,
        **{field: data[field] for field in EDITABLE_FIELDS if field in data},
    )
    application.guardian_phone = required_phone(application.guardian_phone, field="guardian_phone")
    _assert_placement(application, campaign)
    # The application's campus fills `{campus}` (the campaign's when it has none), so each
    # campus numbers on its own series.
    application.application_no = allocate_application_number(
        tenant_id=tenant_id,
        on_date=today,
        campus=application.campus if application.campus_id else campaign.campus,
    )
    application.save()
    return application


@transaction.atomic
def update_application(
    *, application: Application, data: dict, actor_id: uuid.UUID | None
) -> Application:
    """Apply a partial edit while the application is still before a decision.

    ``actor_id`` is None for the applicant's own route, which also allows only a draft.

    The status is re-read on the locked row, so an edit cannot land on an application a
    concurrent action has just decided.
    """
    application = _locked(application)
    if application.status not in EDITABLE_STATUSES:
        raise DomainRuleViolation("A decided or closed application can no longer be edited.")
    campaign = data.get("admission_campaign")
    if campaign is not None and campaign.pk != application.admission_campaign_id:
        raise ValidationError(
            {"admission_campaign_id": "An application cannot move to another campaign."}
        )
    for field in EDITABLE_FIELDS:
        if field in data:
            setattr(application, field, data[field])
    application.guardian_phone = required_phone(application.guardian_phone, field="guardian_phone")
    if data.keys() & {"school_class", "campus"}:
        _assert_placement(application, application.admission_campaign)
    application.updated_by = actor_id
    application.save()
    return application


def _locked(application: Application) -> Application:
    rows = Application.objects.select_for_update(of=("self",)).select_related(
        "tenant", "admission_campaign", "lead"
    )
    return rows.get(pk=application.pk)


@dataclass(frozen=True)
class Submitted:
    application: Application
    #: Other live applications that look like the same applicant (§11); flagged, not blocked.
    duplicates: list[Application]


@transaction.atomic
def submit_application(
    *,
    application: Application,
    actor_id: uuid.UUID | None,
    duplicates_among: QuerySet[Application],
    actor_has_late_override: bool = False,
) -> Submitted:
    """`draft → submitted`; the lead converts and both notices go out after commit (D3).

    ``duplicates_among`` is the caller's readable applications, so the flagged ids never
    name a row the caller cannot see (ADR-0031).
    """
    application = _locked(application)
    assert_transition(application, S.SUBMITTED)
    campaign = application.admission_campaign
    _assert_campaign_takes_applications(
        campaign,
        on=application.tenant.local_date(),
        actor_has_late_override=actor_has_late_override,
    )
    # The class or campaign may have changed since the draft was placed.
    if application.school_class_id is not None:
        _assert_placement(application, campaign)
    application.form_data = clean_form_data(
        campaign.form_schema, application.form_data, required=True
    )
    application.status = S.SUBMITTED
    application.submitted_at = timezone.now()
    application.updated_by = actor_id
    application.save()

    lead = application.lead
    if lead is not None and lead.stage == LeadStage.APPLICATION_STARTED:
        lead.stage = LeadStage.CONVERTED
        lead.updated_by = actor_id
        lead.save(update_fields=["stage", "updated_by", "updated_at"])

    tenant_id, application_id = str(application.tenant_id), str(application.pk)
    transaction.on_commit(
        lambda: notify_application_submitted.delay(
            tenant_id=tenant_id, application_id=application_id
        )
    )
    return Submitted(application, find_duplicates(application, among=duplicates_among))


def find_duplicates(application: Application, *, among: QuerySet[Application]) -> list[Application]:
    """Other live applications in ``among`` to the same campaign by name, DOB and phone (§11)."""
    rows = (
        among.filter(deleted_at__isnull=True)
        .filter(
            admission_campaign_id=application.admission_campaign_id,
            applicant_name__iexact=application.applicant_name.strip(),
            applicant_dob=application.applicant_dob,
            guardian_phone=application.guardian_phone,
        )
        .exclude(pk=application.pk)
    )
    return list(rows.order_by("created_at"))


@transaction.atomic
def withdraw_application(
    *, application: Application, reason: str, actor_id: uuid.UUID | None
) -> Application:
    """Any state up to `accepted` may be withdrawn; the reason is kept on the row.

    A booked interview is cancelled with it, so the interviewer's slot is free again.
    """
    if not (reason or "").strip():
        raise ValidationError({"reason": "Say why the application is withdrawn."})
    application = _locked(application)
    assert_transition(application, S.WITHDRAWN)
    application.status = S.WITHDRAWN
    application.withdrawal_reason = reason
    application.updated_by = actor_id
    application.save(update_fields=["status", "withdrawal_reason", "updated_by", "updated_at"])
    _cancel_scheduled_interviews(application, actor_id=actor_id, now=timezone.now())
    return application


def _cancel_scheduled_interviews(
    application: Application, *, actor_id: uuid.UUID | None, now: datetime.datetime
) -> None:
    """Cancel the application's live `scheduled` interviews, freeing their interviewers."""
    Interview.objects.alive().filter(
        application=application, status=InterviewStatus.SCHEDULED
    ).update(status=InterviewStatus.CANCELED, updated_by=actor_id, updated_at=now)


@transaction.atomic
def review_application(
    *, application: Application, review_notes: str | None, actor_id: uuid.UUID
) -> Application:
    """Take the application into review, recording the reviewer and any notes."""
    application = _locked(application)
    if application.status not in REVIEW_SOURCES:
        raise InvalidTransition(
            f"An application that is {application.status} cannot be taken into review."
        )
    assert_transition(application, S.UNDER_REVIEW)
    application.status = S.UNDER_REVIEW
    application.reviewed_by = actor_id
    if review_notes is not None:
        application.review_notes = review_notes
    application.updated_by = actor_id
    application.save(
        update_fields=["status", "reviewed_by", "review_notes", "updated_by", "updated_at"]
    )
    return application


@transaction.atomic
def soft_delete_application(*, application: Application, actor_id: uuid.UUID | None) -> None:
    """Soft-delete the application, its documents, its upload slots,
    its interviews and its applicant notifications.

    The applicant's notifications are stamped with the application, a document, an
    interview or a decision, so all four sources are swept. Decisions stay: the list
    hides those of a deleted application, and they are the school's record.

    ADR-0042 §8: an applicant's address lives only as long as the application, so the
    external notification rows go with it. Staff rows are the school's own record and
    stay. The tokens are cleared with "" so the partial uniques keep excluding them.
    """
    now = timezone.now()
    application = _locked(application)
    application.deleted_at = now
    application.public_token = ""
    application.tracking_link_hash = ""
    application.tracking_link_expires_at = None
    application.updated_by = actor_id
    application.save()
    document_ids = list(
        ApplicationDocument.objects.filter(application=application).values_list("pk", flat=True)
    )
    ApplicationDocument.objects.alive().filter(application=application).update(
        deleted_at=now, updated_by=actor_id, updated_at=now
    )
    # Their pending Files stay live: core's sweep removes row and object together once the
    # POST policy has expired, so a late POST cannot leave an untracked object.
    ApplicationDocumentUpload.objects.alive().filter(application=application).update(
        deleted_at=now, updated_by=actor_id, updated_at=now
    )
    interview_ids = list(
        Interview.objects.filter(application=application).values_list("pk", flat=True)
    )
    # A booked interview is cancelled, then every interview goes with the application.
    _cancel_scheduled_interviews(application, actor_id=actor_id, now=now)
    Interview.objects.alive().filter(application=application).update(
        deleted_at=now, updated_by=actor_id, updated_at=now
    )
    decision_ids = list(
        AdmissionDecision.objects.filter(application=application).values_list("pk", flat=True)
    )
    stamped = (
        Q(source_type=APPLICATION_SOURCE, source_id=application.pk)
        | Q(source_type=DOCUMENT_SOURCE, source_id__in=document_ids)
        | Q(source_type=INTERVIEW_SOURCE, source_id__in=interview_ids)
        | Q(source_type__in=[DECISION_SOURCE, DECISION_REMINDER_SOURCE], source_id__in=decision_ids)
    )
    Notification.objects.filter(
        stamped, recipient_email__isnull=False, deleted_at__isnull=True
    ).update(deleted_at=now, updated_at=now)


# ---- completeness --------------------------------------------------------


def missing_documents(application: Application) -> list[str]:
    """Required document types with no verified, live document, as `documents.<type>`."""
    required = application.admission_campaign.required_documents or []
    verified = set(
        application.documents.alive()
        .filter(verification_status=VerificationStatus.VERIFIED)
        .values_list("document_type", flat=True)
    )
    return [f"documents.{kind}" for kind in required if kind not in verified]


def is_complete(application: Application) -> tuple[bool, list[str]]:
    """Required fields, required answers and verified required documents (§11)."""
    missing = [
        name
        for name, attribute in REQUIRED_FIELDS.items()
        if getattr(application, attribute) in (None, "")
    ]
    schema = application.admission_campaign.form_schema
    missing += [f"form_data.{key}" for key in _missing_answers(schema, application.form_data or {})]
    missing += missing_documents(application)
    return not missing, missing


def is_closed(application: Application) -> bool:
    return application.status in TERMINAL_STATUSES


# ---- applicant tokens (D5) -------------------------------------------------


@transaction.atomic
def issue_public_token(application: Application) -> str:
    """Rotate the session token: the new hash replaces the old, the raw value is returned once."""
    # Concurrent rotations queue on the row, so each replaces the one before it.
    Application.objects.select_for_update(of=("self",)).values_list("pk", flat=True).get(
        pk=application.pk
    )
    raw = secrets.token_urlsafe(32)
    application.public_token = _digest(raw)
    application.public_token_issued_at = timezone.now()
    application.save(update_fields=["public_token", "public_token_issued_at", "updated_at"])
    return raw


def application_for_token(*, tenant, raw_token: str) -> Application | None:
    """The live application ``raw_token`` opens in ``tenant`` within its lifetime, else None."""
    if not raw_token:
        return None
    digest = _digest(raw_token)
    lifetime = datetime.timedelta(days=settings.ADMISSIONS_PUBLIC_TOKEN_TTL_DAYS)
    row = (
        Application.objects.alive()
        .filter(
            tenant=tenant,
            public_token=digest,
            public_token_issued_at__gt=timezone.now() - lifetime,
        )
        .first()
    )
    if row is None or not hmac.compare_digest(row.public_token, digest):
        return None
    return row


def guardian_email_digest(email: str) -> str:
    """A keyed digest of the address as typed in any case or spacing, so "email me my link"
    can be matched off the request path without the address leaving it (D5)."""
    return salted_hmac("admissions.tracking-link", email.strip().lower()).hexdigest()


def issue_tracking_link(application: Application) -> str:
    """A single-use link token for the "email me my link" flow, valid for the TTL."""
    raw = secrets.token_urlsafe(32)
    application.tracking_link_hash = _digest(raw)
    application.tracking_link_expires_at = timezone.now() + TRACKING_LINK_TTL
    application.save(update_fields=["tracking_link_hash", "tracking_link_expires_at", "updated_at"])
    return raw


@transaction.atomic
def exchange_tracking_link(*, tenant, raw_link: str) -> tuple[Application, str]:
    """Spend a link token for a fresh session token. Used, expired or unknown is a 404."""
    if not raw_link:
        raise NotFound()
    digest = _digest(raw_link)
    row = (
        Application.objects.alive()
        .select_for_update(of=("self",))
        .filter(tenant=tenant, tracking_link_hash=digest)
        .first()
    )
    if (
        row is None
        or not hmac.compare_digest(row.tracking_link_hash, digest)
        or row.tracking_link_expires_at is None
        or row.tracking_link_expires_at <= timezone.now()
    ):
        raise NotFound()
    row.tracking_link_hash = ""
    row.tracking_link_expires_at = None
    row.save(update_fields=["tracking_link_hash", "tracking_link_expires_at", "updated_at"])
    return row, issue_public_token(row)
