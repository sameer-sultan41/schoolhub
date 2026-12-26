"""What a template's `serial_format` may be, so that every serial it makes fits its column."""

from __future__ import annotations

import re

from apps.certificates_documents.models import IssuedCertificate
from core.api.exceptions import DomainRuleViolation
from core.tenancy.number_patterns import SEQUENCE, assert_pattern_is_valid, render

# Each token with the longest value assumed for it. A session is a school-year label such as
# "2026-27" (`AcademicSession.name`), and at its longest names both years in full.
LONGEST_TOKEN_VALUES = {"session": "2026-2027", "year": "2026"}
LARGEST_SEQUENCE = 999_999
MAX_SEQUENCE_WIDTH = 12

_serial_length = IssuedCertificate._meta.get_field("serial_number").max_length
assert _serial_length is not None  # a CharField always has one
MAX_SERIAL_LENGTH: int = _serial_length

_SEQUENCE_WIDTH = re.compile(rf"\{{{SEQUENCE}:0(\d+)d\}}")


def assert_serial_format_is_valid(pattern: str) -> None:
    field = "serial_format"
    assert_pattern_is_valid(pattern, field=field, tokens=LONGEST_TOKEN_VALUES, require_seq=True)
    # Before rendering: a width of 999999999 would build a string of a billion characters.
    if any(int(width) > MAX_SEQUENCE_WIDTH for width in _SEQUENCE_WIDTH.findall(pattern)):
        raise DomainRuleViolation(
            {field: f"The sequence can be padded to {MAX_SEQUENCE_WIDTH} digits at most."}
        )
    longest = render(pattern, values=LONGEST_TOKEN_VALUES, sequence=LARGEST_SEQUENCE)
    if len(longest) > MAX_SERIAL_LENGTH:
        raise DomainRuleViolation(
            {
                field: f"Serial numbers in this format can reach {len(longest)} characters. "
                f"The limit is {MAX_SERIAL_LENGTH}."
            }
        )
