"""Service logic exclusive to the staff-qualifications resource.

Shared, cross-package logic stays in the module root's
``apps.staff_management.services``: ``_verify_record`` (the generic
verify-with-lock helper shared with ``staff_documents``'s ``verify_document``).
``assert_file_usable`` is the platform's, in ``core.files.services``.
"""

from __future__ import annotations

import datetime
import uuid
from typing import Any

from django.db import transaction
from django.utils import timezone

from apps.staff_management import uploads
from apps.staff_management.models import Staff, StaffQualification, VerificationStatus
from apps.staff_management.services import _verify_record
from core.api.exceptions import Conflict, DomainRuleViolation
from core.files.services import assert_file_usable, servable_file


def assert_year_not_future(year_awarded: int) -> None:
    if year_awarded > timezone.now().year:
        raise DomainRuleViolation({"year_awarded": "year_awarded cannot be in the future."})


@transaction.atomic
def add_staff_qualification(
    *,
    staff: Staff,
    qualification_type: str,
    title: str,
    institution: str | None = None,
    field_of_study: str | None = None,
    year_awarded: int | None = None,
    grade: str | None = None,
    document_file=None,
    actor_id: uuid.UUID,
    tenant_id: uuid.UUID,
) -> StaffQualification:
    if year_awarded is not None:
        assert_year_not_future(year_awarded)
    if document_file is not None:
        assert_file_usable(
            file=document_file,
            purpose=uploads.STAFF_QUALIFICATION.key,
            uploaded_by=actor_id,
            field="document_file_id",
        )

    return StaffQualification.objects.create(
        tenant_id=tenant_id,
        staff=staff,
        qualification_type=qualification_type,
        title=title,
        institution=institution,
        field_of_study=field_of_study,
        year_awarded=year_awarded,
        grade=grade,
        document_file=document_file,
        created_by=actor_id,
        updated_by=actor_id,
    )


def update_qualification(
    *, locked: StaffQualification, changes: dict[str, Any], actor_id: uuid.UUID
) -> StaffQualification:
    """Apply an edit to a row the caller locked.

    A decision covers what the verifier saw, so changing any stored value returns a decided
    record to pending; a save that changes nothing leaves the decision alone (ADR-0069).
    """
    if all(getattr(locked, field) == value for field, value in changes.items()):
        return locked
    for field, value in changes.items():
        setattr(locked, field, value)
    locked.verification_status = VerificationStatus.PENDING
    locked.verified_by = None
    locked.verified_at = None
    locked.updated_by = actor_id
    locked.save()
    return locked


def verify_qualification(
    *,
    qualification: StaffQualification,
    decision: str,
    seen: datetime.datetime,
    actor_id: uuid.UUID,
) -> StaffQualification:
    """``seen`` is the record's ``updated_at`` as the verifier saw it (ADR-0051)."""

    def check(locked: StaffQualification) -> None:
        if locked.updated_at != seen:
            raise Conflict("This record changed since you opened it. Reload it and check again.")
        if decision == VerificationStatus.VERIFIED and servable_file(locked.document_file) is None:
            raise DomainRuleViolation(
                {"document_file_id": "Attach the certificate before verifying this qualification."}
            )

    return _verify_record(
        instance=qualification,
        decision=decision,
        actor_id=actor_id,
        label="qualification",
        check=check,
    )
