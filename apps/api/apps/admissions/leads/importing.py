"""Bulk lead import from a prior system's spreadsheet (module doc §6: bulk CSV import).

The file is parsed by the shared `core.imports.tabular`. Each row is created on its own
by `import_lead_row`, so one bad row never aborts the batch, and every refusal is
reported as `{"row", "field", "issue"}` with the row number the user's file shows.

Rows dedupe on the E.164 phone (`core.contacts.phones`): against the school's open
leads, and against earlier rows of the same file.
"""

from __future__ import annotations

import datetime
import uuid

from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from django.db import DataError, IntegrityError
from django.db.models import Field
from rest_framework.exceptions import ValidationError

from apps.admissions.contacts import EMPTY_PHONE
from apps.admissions.leads.services import OPEN_STAGES, create_lead
from apps.admissions.models import Lead
from core.contacts.phones import normalize_phone
from core.imports.tabular import ROW_NUMBER_KEY
from core.tenancy.context import tenant_atomic

IMPORT_COLUMNS = ("guardian_name", "phone", "student_name", "email", "student_dob", "notes")
REQUIRED_IMPORT_COLUMNS = ("guardian_name", "phone", "student_name")
_LENGTH_CHECKED_COLUMNS = ("guardian_name", "phone", "student_name", "email")


def existing_phones() -> set[str]:
    """Phones of the bound tenant's open leads, read once per file."""
    rows = Lead.objects.alive().filter(stage__in=OPEN_STAGES).values_list("phone", flat=True)
    return set(rows)


def import_lead_row(
    *,
    row: dict[str, str],
    tenant_id: uuid.UUID,
    actor_id: uuid.UUID,
    seen_phones: set[str],
) -> dict[str, str] | None:
    """Create one lead from a parsed row; ``None`` on success, else the row's error.

    ``seen_phones`` holds the open leads' phones and every phone imported so far; a
    created row adds its own.
    """
    row_number = row[ROW_NUMBER_KEY]

    def error(field: str, issue: str) -> dict[str, str]:
        return {"row": row_number, "field": field, "issue": issue}

    values = {column: (row.get(column) or "").strip() for column in IMPORT_COLUMNS}
    missing = [column for column in REQUIRED_IMPORT_COLUMNS if not values[column]]
    if missing:
        return error(missing[0], f"Missing required value for '{missing[0]}'.")

    # Normalized first, so the length checked is the length stored.
    values["phone"] = phone = normalize_phone(values["phone"])
    if not phone:
        return error("phone", EMPTY_PHONE)
    for column in _LENGTH_CHECKED_COLUMNS:
        model_field = Lead._meta.get_field(column)
        # get_field()'s return type also covers reverse relations, which have no max_length.
        limit = model_field.max_length if isinstance(model_field, Field) else None
        if limit is not None and len(values[column]) > limit:
            return error(column, f"Must be at most {limit} characters.")

    if phone in seen_phones:
        return error("phone", "A lead with this phone number already exists.")

    if values["email"]:
        try:
            validate_email(values["email"])
        except DjangoValidationError:
            return error("email", "Not a valid email address.")

    student_dob = None
    if values["student_dob"]:
        try:
            student_dob = datetime.date.fromisoformat(values["student_dob"])
        except ValueError:
            return error("student_dob", "Must be a date in YYYY-MM-DD format.")

    data = {
        "guardian_name": values["guardian_name"],
        "phone": phone,
        "student_name": values["student_name"],
        "email": values["email"],
        "student_dob": student_dob,
        "notes": values["notes"],
    }
    try:
        with tenant_atomic(tenant_id):
            create_lead(data=data, actor_id=actor_id, tenant_id=tenant_id)
    except ValidationError as exc:
        detail = exc.detail
        if isinstance(detail, dict) and detail:
            field, issue = next(iter(detail.items()))
            return error(str(field), str(issue[0] if isinstance(issue, list) else issue))
        return error("non_field", str(detail))
    except IntegrityError, DataError:
        return error("non_field", "A value in this row doesn't fit.")
    seen_phones.add(phone)
    return None
