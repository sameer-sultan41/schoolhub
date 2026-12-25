"""Accession and member number patterns: literal text around one `{seq:0Nd}` token."""

from __future__ import annotations

import re
from uuid import UUID

from core.tenancy.sequences import allocate_number

_SEQ_TOKEN = re.compile(r"\{seq:0([1-9])d\}")

# The number columns are varchar(50); the rest is room for a sequence longer than its padding.
MAX_PATTERN_LENGTH = 40

PATTERN_RULE = (
    "Use one {seq:0Nd} token, N from 1 to 9, and no other braces, for example ACC-{seq:06d}."
)


def is_valid_pattern(pattern: str) -> bool:
    literal, tokens = _SEQ_TOKEN.subn("", pattern)
    return tokens == 1 and not set("{}") & set(literal) and len(pattern) <= MAX_PATTERN_LENGTH


def render_number(pattern: str, seq: int) -> str:
    # Substitution, never `str.format`: a school writes the pattern, and `format` reads attributes.
    return _SEQ_TOKEN.sub(lambda token: f"{seq:0{token[1]}d}", pattern)


def next_accession_no(*, tenant_id: UUID) -> str:
    """Allocate the school's next accession number. Runs inside the transaction creating the copy.

    Numbers may also be typed by hand, so a number already in use moves the counter to the first
    free one in a single step: a hand-numbered catalogue may hold thousands in a row.
    """
    from apps.library.models import BookCopy
    from apps.library.settings.services import library_settings  # imports this module

    pattern = library_settings().accession_pattern
    seq = allocate_number(scope="library", series="accession", tenant_id=tenant_id)
    number = render_number(pattern, seq)
    if not BookCopy.objects.filter(accession_no__iexact=number).exists():
        return number

    prefix, _, suffix = _SEQ_TOKEN.split(pattern)
    copies = BookCopy.objects.filter(
        accession_no__istartswith=prefix, accession_no__iendswith=suffix
    )
    used = {taken.upper() for taken in copies.values_list("accession_no", flat=True)}
    while render_number(pattern, seq).upper() in used:
        seq += 1
    return render_number(
        pattern,
        allocate_number(scope="library", series="accession", tenant_id=tenant_id, at_least=seq),
    )
