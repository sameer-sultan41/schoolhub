"""Rules for the anonymous admissions API (module doc §16, D2, D3, D5).

Called inside `bound_website_tenant`, so every query below is the bound school's alone:
another school's campaign or class id finds nothing, and is refused like an unknown one.
The applicant's routes reuse `applications.services` and C5's `confirm_offer`; only the
public rules (an open campaign, draft-only edits, the allow-listed view) live here.
"""

from __future__ import annotations

import datetime
import secrets
import uuid
from dataclasses import dataclass
from decimal import Decimal

from django.db import transaction
from django.db.models import QuerySet
from django.utils import timezone
from rest_framework import status as http_status
from rest_framework.exceptions import NotFound, ValidationError

from apps.admissions.admission_decisions.services import OfferAlreadyConfirmed, confirm_offer
from apps.admissions.application_documents.services import assert_upload_room, attach_document
from apps.admissions.applications.services import (
    clean_form_data,
    create_application,
    submit_application,
    update_application,
    withdraw_application,
)
from apps.admissions.campaigns.services import class_admission_error
from apps.admissions.enquiries.services import create_enquiry
from apps.admissions.models import (
    AdmissionCampaign,
    AdmissionDecision,
    Application,
    ApplicationDocument,
    ApplicationDocumentUpload,
    ApplicationStatus,
    CampaignStatus,
    DecisionOutcome,
    DecisionStatus,
    DocumentType,
    Enquiry,
    EnquirySource,
    Interview,
    InterviewStatus,
    SubmittedVia,
)
from apps.admissions.numbering import application_number_pattern
from apps.admissions.uploads import APPLICATION_DOCUMENT
from apps.school_organization.models import Class
from core.api.exceptions import CodedAPIException, Conflict, DomainRuleViolation
from core.audit.services import record_system_audit
from core.files.models import File
from core.files.services import confirm_upload, create_upload
from core.tenancy.models import Tenant
from core.tenancy.numbering import render_pattern

#: The enquiry fields the public form may set; the rest are staff-only.
ENQUIRY_FIELDS = ("enquirer_name", "phone", "email", "child_name", "child_dob", "message")


@dataclass(frozen=True)
class PublicClass:
    id: uuid.UUID
    name: str


@dataclass(frozen=True)
class PublicCampaign:
    id: uuid.UUID
    name: str
    description: str
    start_date: datetime.date
    end_date: datetime.date
    application_fee: Decimal | None
    form_schema: dict
    required_documents: list[str]
    classes: list[PublicClass]


def open_campaigns_queryset(*, today: datetime.date) -> QuerySet[AdmissionCampaign]:
    """Campaigns on the website that take applications ``today``: published, open, in dates."""
    return AdmissionCampaign.objects.alive().filter(
        status=CampaignStatus.OPEN,
        is_published_on_website=True,
        start_date__lte=today,
        end_date__gte=today,
    )


def open_campaigns(*, today: datetime.date) -> list[PublicCampaign]:
    """The open campaigns with their target classes, in two queries whatever the count."""
    campaigns = list(open_campaigns_queryset(today=today).order_by("start_date", "name"))
    class_ids = {str(pk) for campaign in campaigns for pk in campaign.target_class_ids}
    classes = [
        PublicClass(id=pk, name=name)
        for pk, name in Class.objects.alive()
        .filter(pk__in=class_ids, is_active=True)
        .order_by("level", "name")
        .values_list("pk", "name")
    ]
    return [_public_campaign(campaign, classes) for campaign in campaigns]


def _public_campaign(campaign: AdmissionCampaign, classes: list[PublicClass]) -> PublicCampaign:
    targets = {str(pk) for pk in campaign.target_class_ids}
    return PublicCampaign(
        id=campaign.pk,
        name=campaign.name,
        description=campaign.description,
        start_date=campaign.start_date,
        end_date=campaign.end_date,
        application_fee=campaign.application_fee,
        form_schema=campaign.form_schema,
        required_documents=list(campaign.required_documents),
        classes=[row for row in classes if str(row.id) in targets],
    )


def create_public_enquiry(*, tenant: Tenant, data: dict) -> Enquiry:
    """A `website` enquiry; a named campaign must be open on the site, a class one it admits.

    The notification to staff is `create_enquiry`'s, sent after commit.
    """
    errors: dict[str, str] = {}
    campaign = None
    campaign_id = data.get("admission_campaign_id")
    if campaign_id is not None:
        campaign = open_campaigns_queryset(today=tenant.local_date()).filter(pk=campaign_id).first()
        if campaign is None:
            errors["admission_campaign_id"] = "This campaign is not taking enquiries."
    school_class = None
    class_id = data.get("class_id")
    if class_id is not None:
        school_class = Class.objects.alive().filter(pk=class_id, is_active=True).first()
        if school_class is None:
            errors["class_id"] = "Not an active class of this school."
        elif campaign is not None and (problem := class_admission_error(campaign, school_class)):
            errors["class_id"] = problem
    if errors:
        raise ValidationError(errors)
    fields = {field: data[field] for field in ENQUIRY_FIELDS if field in data}
    return create_enquiry(
        data={**fields, "admission_campaign": campaign, "school_class": school_class},
        source=EnquirySource.WEBSITE,
        actor_id=None,
        tenant_id=tenant.pk,
    )


# ---- the applicant's own application (D3, D5) ------------------------------------------

#: The application fields the public form may set; the rest are staff-only.
APPLICATION_FIELDS = (
    "applicant_name",
    "applicant_dob",
    "applicant_gender",
    "guardian_name",
    "guardian_phone",
    "guardian_email",
)


@dataclass(frozen=True)
class PublicDocument:
    id: uuid.UUID
    document_type: str
    title: str
    verification_status: str
    rejection_reason: str


@dataclass(frozen=True)
class PublicInterview:
    scheduled_at: datetime.datetime
    duration_minutes: int
    mode: str
    location: str


@dataclass(frozen=True)
class PublicDecision:
    outcome: str
    offer_expires_at: datetime.datetime | None
    offer_confirmed_at: datetime.datetime | None


@dataclass(frozen=True)
class PublicApplication:
    """What the applicant sees: an allow-list, built field by field, never a staff shape."""

    application_no: str
    status: str
    submitted_at: datetime.datetime | None
    campaign: PublicClass
    school_class: PublicClass
    applicant_name: str
    applicant_dob: datetime.date
    applicant_gender: str
    guardian_name: str
    guardian_phone: str
    guardian_email: str
    form_data: dict
    required_documents: list[str]
    documents: list[PublicDocument]
    can_upload: bool
    next_interview: PublicInterview | None
    decision: PublicDecision | None


def application_status(application: Application) -> PublicApplication:
    """The applicant's view of ``application``: documents with their states, the next booked
    interview and the approved decision only. No reviewer, notes, scores, remarks, waitlist
    place or staff names; a decision still waiting for approval is not shown."""
    campaign = application.admission_campaign
    school_class = application.school_class
    documents = [
        PublicDocument(
            id=row.pk,
            document_type=row.document_type,
            title=row.title,
            verification_status=row.verification_status,
            rejection_reason=row.rejection_reason,
        )
        for row in ApplicationDocument.objects.alive()
        .filter(application=application)
        .order_by("created_at")
    ]
    interview = (
        Interview.objects.alive()
        .filter(
            application=application,
            status=InterviewStatus.SCHEDULED,
            scheduled_at__gte=timezone.now(),
        )
        .order_by("scheduled_at")
        .first()
    )
    decision = (
        AdmissionDecision.objects.alive()
        .filter(application=application, status=DecisionStatus.APPROVED)
        .first()
    )
    return PublicApplication(
        application_no=application.application_no,
        status=application.status,
        submitted_at=application.submitted_at,
        campaign=PublicClass(id=campaign.pk, name=campaign.name),
        school_class=PublicClass(id=school_class.pk, name=school_class.name),
        applicant_name=application.applicant_name,
        applicant_dob=application.applicant_dob,
        applicant_gender=application.applicant_gender,
        guardian_name=application.guardian_name,
        guardian_phone=application.guardian_phone,
        guardian_email=application.guardian_email,
        form_data=application.form_data,
        required_documents=list(campaign.required_documents or []),
        documents=documents,
        can_upload=application.status in UPLOAD_STATUSES,
        next_interview=None
        if interview is None
        else PublicInterview(
            scheduled_at=interview.scheduled_at,
            duration_minutes=interview.duration_minutes,
            mode=interview.mode,
            location=interview.location,
        ),
        decision=None
        if decision is None
        else PublicDecision(
            outcome=decision.decision,
            offer_expires_at=decision.offer_expires_at,
            offer_confirmed_at=decision.offer_confirmed_at,
        ),
    )


def _public_class(class_id: uuid.UUID) -> Class:
    school_class = Class.objects.alive().filter(pk=class_id, is_active=True).first()
    if school_class is None:
        raise ValidationError({"class_id": "Not an active class of this school."})
    return school_class


def _fields(data: dict) -> dict:
    return {field: data[field] for field in APPLICATION_FIELDS if field in data}


def create_public_application(*, tenant: Tenant, data: dict, submit: bool) -> Application:
    """A `public_website` draft in a campaign open on the site, submitted too when asked.

    Placement, numbering, the phone and the submit rules are `applications.services`'; a
    failed submit rolls the draft back with it, so nothing half-made is stored.
    """
    campaign = (
        open_campaigns_queryset(today=tenant.local_date()).filter(pk=data["campaign_id"]).first()
    )
    if campaign is None:
        raise ValidationError({"campaign_id": "This campaign is not taking applications."})
    fields = {
        **_fields(data),
        "school_class": _public_class(data["class_id"]),
        "form_data": clean_form_data(
            campaign.form_schema, data.get("form_data") or {}, required=False
        ),
    }
    application = create_application(
        campaign=campaign,
        data=fields,
        submitted_via=SubmittedVia.PUBLIC_WEBSITE,
        actor_id=None,
        tenant_id=tenant.pk,
    )
    record_system_audit(tenant.pk, "create", application, context={"via": "public_website"})
    if submit:
        application = submit_public_application(application)
    return application


def decoy_receipt(tenant: Tenant, *, submit: bool) -> tuple[dict, str]:
    """What a bot that filled the honeypot gets: a number in the school's own pattern and a
    random token, so the answer looks like a real one. Nothing is stored or reserved."""
    number = render_pattern(
        application_number_pattern(tenant_id=tenant.pk),
        seq=secrets.randbelow(90000) + 10000,
        on_date=tenant.local_date(),
    )
    status = ApplicationStatus.SUBMITTED if submit else ApplicationStatus.DRAFT
    return {"application_no": number, "status": status}, secrets.token_urlsafe(32)


@transaction.atomic
def update_public_application(*, application: Application, data: dict) -> Application:
    """The applicant may edit only a draft; after submitting, the school corrects it."""
    locked = Application.objects.select_for_update(of=("self",)).get(pk=application.pk)
    if locked.status != ApplicationStatus.DRAFT:
        raise Conflict("Only a draft can be changed here. Ask the school to correct it.")
    fields = _fields(data)
    if "class_id" in data:
        fields["school_class"] = _public_class(data["class_id"])
    if "form_data" in data:
        fields["form_data"] = clean_form_data(
            locked.admission_campaign.form_schema, data["form_data"] or {}, required=False
        )
    return update_application(application=locked, data=fields, actor_id=None)


def submit_public_application(application: Application) -> Application:
    """`draft → submitted`. Duplicates are flagged to staff only, so none are listed here."""
    submitted = submit_application(
        application=application, actor_id=None, duplicates_among=Application.objects.none()
    )
    record_system_audit(
        application.tenant_id, "submit", submitted.application, context={"via": "public_website"}
    )
    return submitted.application


def confirm_public_offer(application: Application) -> None:
    """Confirm the approved accept through C5's `confirm_offer`; one already confirmed is
    done, not an error, so a retry after a lost response reads as success."""
    decision = (
        AdmissionDecision.objects.alive()
        .filter(
            application=application,
            status=DecisionStatus.APPROVED,
            decision=DecisionOutcome.ACCEPTED,
        )
        .first()
    )
    if decision is None:
        raise Conflict("There is no offer to confirm.")
    try:
        confirm_offer(decision=decision, actor_id=None)
    except OfferAlreadyConfirmed:
        return
    record_system_audit(
        application.tenant_id, "confirm_offer", decision, context={"via": "public_website"}
    )


def withdraw_public_application(*, application: Application, reason: str) -> Application:
    application = withdraw_application(application=application, reason=reason, actor_id=None)
    record_system_audit(
        application.tenant_id,
        "withdraw",
        application,
        # The applicant's free text stays on the row; the append-only audit gets its length.
        context={"via": "public_website", "reason_length": len(reason)},
    )
    return application


# ---- document uploads (D6, ADR-0043) ---------------------------------------

#: The states in which an applicant may still upload; from a decision on, the school decides.
UPLOAD_STATUSES = frozenset(
    {
        ApplicationStatus.DRAFT,
        ApplicationStatus.SUBMITTED,
        ApplicationStatus.UNDER_REVIEW,
        ApplicationStatus.DOCUMENTS_PENDING,
    }
)


class UploadMissing(CodedAPIException):
    """`:confirm` found no object, or not the declared one, at the slot's key: the S3 POST
    failed or never ran. The view releases the slot, so the applicant starts the upload again."""

    status_code = http_status.HTTP_409_CONFLICT
    default_detail = "The file has not arrived yet; upload it again, then confirm."
    default_code = "upload_missing"


def _locked(application: Application) -> Application:
    """The application under `SELECT ... FOR UPDATE`: the caps' count-then-insert lock."""
    return (
        Application.objects.select_for_update(of=("self",))
        .select_related("admission_campaign")
        .get(pk=application.pk)
    )


def _assert_uploads_open(application: Application) -> None:
    if application.status not in UPLOAD_STATUSES:
        raise Conflict("Documents can no longer be uploaded for this application.")


def _locked_for_upload(application: Application) -> Application:
    locked = _locked(application)
    _assert_uploads_open(locked)
    return locked


@transaction.atomic
def start_document_upload(
    *,
    application: Application,
    document_type: str,
    title: str,
    original_name: str,
    mime_type: str,
    size_bytes: int,
) -> tuple[ApplicationDocumentUpload, dict]:
    """A pending File and its slot, with the S3 POST policy for the browser.

    The type must be on the campaign's checklist, or `other` with a title. Type and size are
    core's purpose allow-list (`create_upload`); the caps count live pending slots too.
    """
    application = _locked_for_upload(application)
    allowed = {*(application.admission_campaign.required_documents or []), DocumentType.OTHER}
    if document_type not in allowed:
        raise ValidationError(
            {"document_type": "This campaign does not ask for that document; use `other`."}
        )
    title = title.strip()
    if document_type == DocumentType.OTHER and not title:
        raise ValidationError({"title": "Name the document."})
    assert_upload_room(application, document_type)
    file, upload = create_upload(
        tenant_id=application.tenant_id,
        purpose=APPLICATION_DOCUMENT.key,
        original_name=original_name,
        mime_type=mime_type,
        size_bytes=size_bytes,
        actor_id=None,
        presign="post",
    )
    slot = ApplicationDocumentUpload.objects.create(
        tenant_id=application.tenant_id,
        application=application,
        file=file,
        document_type=document_type,
        title=title,
    )
    return slot, upload


@transaction.atomic
def confirm_document_upload(
    *, application: Application, upload_id: uuid.UUID
) -> ApplicationDocument:
    """HEAD the object (`confirm_upload`), then attach the `pending` document, together.

    Another application's slot, or one of a deleted application, is 404. A slot the sweep
    expired is 409, whether it ran before this request or between the load and the write
    (`confirm_upload`'s conditional update). A missing object is 409 `upload_missing`,
    mapped here from core's refusal so `confirm_upload`'s other callers are unchanged. A
    second confirm after a lost response returns the document the first one made, even once
    the application is past the upload window.
    """
    slot = (
        ApplicationDocumentUpload.objects.alive()
        .filter(pk=upload_id, application=application)
        .first()
    )
    if slot is None:
        raise NotFound
    # Locked first, so a concurrent confirm of the same slot waits and then finds the document.
    application = _locked(application)
    # Before the status check: a retry after a lost response still gets its document once
    # staff have decided.
    done = ApplicationDocument.objects.alive().filter(file_id=slot.file_id).first()
    if done is not None:
        return done
    _assert_uploads_open(application)
    file = File.objects.alive().filter(pk=slot.file_id).first()
    if file is None:
        raise Conflict("This upload expired; start it again.")
    try:
        file = confirm_upload(file=file, actor_id=None)
    except DomainRuleViolation as refused:
        raise UploadMissing from refused
    document = attach_document(
        application=application,
        document_type=slot.document_type,
        file=file,
        actor_id=None,
        title=slot.title,
    )
    record_system_audit(
        application.tenant_id, "create", document, context={"via": "public_website"}
    )
    return document


def release_document_upload(*, application: Application, upload_id: uuid.UUID) -> None:
    """Soft-delete a slot whose `:confirm` found no file, so it no longer holds a cap place.

    Its pending File stays for core's sweep, as on delete: a late POST leaves no untracked object.
    """
    now = timezone.now()
    ApplicationDocumentUpload.objects.alive().filter(pk=upload_id, application=application).update(
        deleted_at=now, updated_at=now
    )
