"""The serial number printed on an issued certificate (decision 15)."""

from __future__ import annotations

import datetime
from collections.abc import Mapping

from apps.certificates_documents.models import DocumentTemplate, TemplateCategory
from apps.certificates_documents.templates.serial_format import MAX_SERIAL_LENGTH
from core.api.exceptions import DomainRuleViolation
from core.tenancy import number_patterns

COUNTER_SCOPE = "certificate_serial"

# The start of the number when a template sets no format of its own.
PREFIXES = {
    TemplateCategory.BONAFIDE: "BON",
    TemplateCategory.TRANSFER_CERTIFICATE: "TC",
    TemplateCategory.CHARACTER_CERTIFICATE: "CHR",
    TemplateCategory.STAFF_EXPERIENCE_LETTER: "EXP",
    TemplateCategory.STAFF_APPOINTMENT_LETTER: "APT",
    TemplateCategory.STAFF_NOC: "NOC",
    TemplateCategory.CUSTOM: "DOC",
}


def serial_format(template: DocumentTemplate) -> str:
    prefix = PREFIXES[TemplateCategory(template.category)]
    return template.serial_format or f"{prefix}/{{session}}/{{seq:05d}}"


def serial_values(*, session_name: str, issued_on: datetime.date) -> dict[str, str]:
    """What the format's tokens stand for. A school with no session yet prints the year instead."""
    year = str(issued_on.year)
    return {"session": session_name or year, "year": year}


def serial_series(template: DocumentTemplate, values: Mapping[str, str]) -> str:
    """The key of the counter that `allocate_serial` locks for these values."""
    return number_patterns.series_for(serial_format(template), values=values)


def allocate_serial(template: DocumentTemplate, values: dict[str, str]) -> str:
    """The next number. Holds the counter's row lock until the caller's transaction ends."""
    pattern = serial_format(template)
    # Before the counter is read, whose key has its own column to fit.
    _assert_fits(number_patterns.render(pattern, values=values, sequence=1))
    serial = number_patterns.allocate(
        tenant_id=template.tenant_id, scope=COUNTER_SCOPE, pattern=pattern, values=values
    )
    _assert_fits(serial)
    return serial


def _assert_fits(serial: str) -> None:
    if len(serial) > MAX_SERIAL_LENGTH:
        raise DomainRuleViolation(
            {
                "serial_format": f"This certificate's serial number would have {len(serial)} "
                f"characters. The limit is {MAX_SERIAL_LENGTH}: shorten the session's name or "
                "the template's serial format."
            }
        )
