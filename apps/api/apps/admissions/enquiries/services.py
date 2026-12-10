"""Business rules for enquiries (module doc §5.2, §6, §11, §12).

An enquiry is `new` or `contacted` while open, and ends `converted` (only through
`convert_enquiry_to_lead`) or `closed` with a reason. A duplicate is flagged, never
merged automatically; `merge_enquiries` is the §11 merge staff choose to run.
"""

from __future__ import annotations

import uuid

from django.db import transaction
from django.db.models import Q, QuerySet
from rest_framework.exceptions import ValidationError

from apps.admissions.contacts import assert_staff_user, required_phone
from apps.admissions.leads.services import create_lead
from apps.admissions.models import Enquiry, EnquiryStatus, Lead
from apps.admissions.tasks import notify_enquiry_received
from core.api.exceptions import Conflict, DomainRuleViolation

EDITABLE_FIELDS = (
    "admission_campaign",
    "source",
    "enquirer_name",
    "phone",
    "email",
    "child_name",
    "child_dob",
    "school_class",
    "message",
    "handled_by",
)
OPEN_STATUSES = (EnquiryStatus.NEW, EnquiryStatus.CONTACTED)
#: Filled on the kept enquiry from the dropped one when the kept one has none.
MERGE_FILL_FIELDS = (
    "email",
    "child_name",
    "child_dob",
    "school_class",
    "admission_campaign",
    "handled_by",
    "message",
)
MERGED_REASON = "merged"


def find_open_duplicate(enquiry: Enquiry, *, among: QuerySet[Enquiry]) -> Enquiry | None:
    """The oldest other open enquiry in ``among`` with the same phone, or the same email.

    ``among`` is the caller's record-scoped queryset, so the answer never names a row
    the caller cannot read (ADR-0031).
    """
    match = Q(phone=enquiry.phone)
    if enquiry.email:
        match |= Q(email__iexact=enquiry.email)
    rows = among.filter(match, status__in=OPEN_STATUSES).exclude(pk=enquiry.pk)
    return rows.order_by("created_at").first()


def create_enquiry(
    *, data: dict, source: str, actor_id: uuid.UUID | None, tenant_id: uuid.UUID
) -> Enquiry:
    """A new `new` enquiry. ``actor_id`` is None for the public website channel.

    `admissions.enquiry-received` goes out after commit when nobody on staff has seen
    the enquiry yet: it came from the website, or its creator handed it to a colleague.
    """
    enquiry = Enquiry(
        tenant_id=tenant_id,
        source=source,
        status=EnquiryStatus.NEW,
        created_by=actor_id,
        updated_by=actor_id,
        **{field: data[field] for field in EDITABLE_FIELDS if field in data and field != "source"},
    )
    enquiry.phone = required_phone(enquiry.phone)
    assert_staff_user(enquiry.handled_by, tenant_id=tenant_id, field="handled_by")
    enquiry.save()
    if actor_id is None or enquiry.handled_by not in (None, actor_id):
        enquiry_id = str(enquiry.pk)
        transaction.on_commit(
            lambda: notify_enquiry_received.delay(tenant_id=str(tenant_id), enquiry_id=enquiry_id)
        )
    return enquiry


def update_enquiry(*, enquiry: Enquiry, data: dict, actor_id: uuid.UUID) -> Enquiry:
    """Apply a partial edit. Closing needs a reason; `converted` comes only from conversion."""
    if enquiry.status not in OPEN_STATUSES:
        raise DomainRuleViolation("A converted or closed enquiry can no longer be edited.")
    for field in EDITABLE_FIELDS:
        if field in data:
            setattr(enquiry, field, data[field])
    enquiry.phone = required_phone(enquiry.phone)
    if "handled_by" in data:
        assert_staff_user(enquiry.handled_by, tenant_id=enquiry.tenant_id, field="handled_by")
    status = data.get("status", enquiry.status)
    if status == EnquiryStatus.CONVERTED:
        raise ValidationError({"status": "An enquiry is converted with :convert-to-lead."})
    if status == EnquiryStatus.CLOSED:
        reason = str(data.get("closed_reason", "")).strip()
        if not reason:
            raise ValidationError({"closed_reason": "Say why the enquiry was closed."})
        enquiry.closed_reason = reason
    enquiry.status = status
    enquiry.updated_by = actor_id
    enquiry.save()
    return enquiry


def _locked(*enquiries: Enquiry) -> list[Enquiry]:
    """The rows under `SELECT ... FOR UPDATE`, locked in id order so two merges cannot deadlock."""
    ids = sorted(enquiry.pk for enquiry in enquiries)
    rows = Enquiry.objects.select_for_update(of=("self",)).filter(pk__in=ids).order_by("pk")
    by_id = {row.pk: row for row in rows}
    return [by_id[enquiry.pk] for enquiry in enquiries]


def _assert_open(enquiry: Enquiry, message: str) -> None:
    if enquiry.deleted_at is not None or enquiry.status not in OPEN_STATUSES:
        raise DomainRuleViolation(message)


@transaction.atomic
def merge_enquiries(*, keep: Enquiry, drop: Enquiry, actor_id: uuid.UUID) -> Enquiry:
    """Fold ``drop`` into ``keep`` (§11): blanks on ``keep`` are filled, ``drop`` is closed."""
    if keep.pk == drop.pk:
        raise ValidationError({"drop_id": "An enquiry cannot be merged into itself."})
    keep, drop = _locked(keep, drop)
    _assert_open(keep, "Only an open enquiry can take a merge.")
    _assert_open(drop, "Only an open enquiry can be merged.")
    for field in MERGE_FILL_FIELDS:
        if getattr(keep, field) in ("", None) and getattr(drop, field) not in ("", None):
            setattr(keep, field, getattr(drop, field))
    keep.updated_by = actor_id
    keep.save()
    drop.status = EnquiryStatus.CLOSED
    drop.closed_reason = MERGED_REASON
    drop.updated_by = actor_id
    drop.save(update_fields=["status", "closed_reason", "updated_by", "updated_at"])
    return keep


@transaction.atomic
def convert_enquiry_to_lead(
    *,
    enquiry: Enquiry,
    assigned_to: uuid.UUID | None,
    actor_id: uuid.UUID,
    student_name: str = "",
) -> Lead:
    """A `new` lead carrying the enquiry's contact; the enquiry becomes `converted`.

    ``assigned_to`` defaults to the enquiry's handler, ``student_name`` to its child.
    """
    (enquiry,) = _locked(enquiry)
    if enquiry.status == EnquiryStatus.CONVERTED or Lead.objects.filter(enquiry=enquiry).exists():
        raise Conflict("This enquiry has already been converted to a lead.")
    _assert_open(enquiry, "A closed enquiry cannot be converted.")
    name = (student_name or enquiry.child_name).strip()
    if not name:
        raise ValidationError({"student_name": "The enquiry names no child; give one."})
    lead = create_lead(
        data={
            "admission_campaign": enquiry.admission_campaign,
            "guardian_name": enquiry.enquirer_name,
            "phone": enquiry.phone,
            "email": enquiry.email,
            "student_name": name,
            "student_dob": enquiry.child_dob,
            "school_class": enquiry.school_class,
            "assigned_to": assigned_to if assigned_to is not None else enquiry.handled_by,
        },
        actor_id=actor_id,
        tenant_id=enquiry.tenant_id,
        enquiry=enquiry,
    )
    enquiry.status = EnquiryStatus.CONVERTED
    enquiry.updated_by = actor_id
    enquiry.save(update_fields=["status", "updated_by", "updated_at"])
    return lead
