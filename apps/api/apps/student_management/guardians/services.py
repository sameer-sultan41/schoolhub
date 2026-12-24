"""Business rules for the standalone ``Guardian`` record (the person, not the link).

`create_guardian` is the one write path for a new guardian: `POST /guardians` and the
admissions enrollment handoff (D11) both call it, so a rule added here applies to both.
"""

from __future__ import annotations

import uuid

from apps.student_management.models import Guardian
from core.rbac.permissions import ScopeKwargs

# `GuardianViewSet`'s record-scope settings, declared once. A guardian has no campus of
# its own, so a campus scope reaches it through the students it is linked to; another
# app resolving a guardian id for a caller passes these to `scope_queryset`.
GUARDIAN_SCOPE: ScopeKwargs = {
    "own_field": None,
    "campus_field": "student_links__student__campus_id",
    "campus_allows_null": False,
}


def create_guardian(
    *,
    first_name: str,
    last_name: str,
    phone: str,
    email: str | None,
    alt_phone: str | None = None,
    occupation: str | None = None,
    employer: str | None = None,
    national_id: str | None = None,
    photo_file=None,
    address: dict | None = None,
    custom_fields: dict | None = None,
    actor_id: uuid.UUID,
    tenant_id: uuid.UUID,
) -> Guardian:
    """Create a guardian. The caller has validated the fields (and a photo's purpose)."""
    return Guardian.objects.create(
        tenant_id=tenant_id,
        first_name=first_name,
        last_name=last_name,
        phone=phone,
        email=email,
        alt_phone=alt_phone,
        occupation=occupation,
        employer=employer,
        national_id=national_id,
        photo_file=photo_file,
        address=address,
        custom_fields=custom_fields or {},
        created_by=actor_id,
        updated_by=actor_id,
    )
