"""Accession and member number patterns: literal text around one `{seq:0Nd}` token."""

from __future__ import annotations

import re
from collections.abc import Set as AbstractSet
from uuid import UUID

from django.db.models import Manager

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


def next_accession_no(*, tenant_id: UUID, reserved: AbstractSet[str] = frozenset()) -> str:
    """The school's next accession number, never one of `reserved` (upper case).

    Runs inside the transaction creating the copy.
    """
    from apps.library.models import BookCopy
    from apps.library.settings.services import library_settings  # imports this module

    return _next_free_number(
        BookCopy.objects,
        "accession_no",
        pattern=library_settings().accession_pattern,
        series="accession",
        tenant_id=tenant_id,
        reserved=reserved,
    )


def next_member_no(*, tenant_id: UUID) -> str:
    """The school's next member number. Runs inside the transaction creating the member."""
    from apps.library.models import LibraryMember
    from apps.library.settings.services import library_settings  # imports this module

    return _next_free_number(
        LibraryMember.objects,
        "member_no",
        pattern=library_settings().member_no_pattern,
        series="member",
        tenant_id=tenant_id,
    )


def _next_free_number(
    rows: Manager,
    column: str,
    *,
    pattern: str,
    series: str,
    tenant_id: UUID,
    reserved: AbstractSet[str] = frozenset(),
) -> str:
    """Allocate the next number of `series` that no row holds in `column` and none reserves.

    A number already in use (typed by hand, or left by an earlier pattern) moves the counter to
    the first free one in a single step: a hand-numbered catalogue may hold thousands in a row.
    """
    seq = allocate_number(scope="library", series=series, tenant_id=tenant_id)
    number = render_number(pattern, seq)
    if number.upper() not in reserved and not rows.filter(**{f"{column}__iexact": number}).exists():
        return number

    prefix, _, suffix = _SEQ_TOKEN.split(pattern)
    matching = rows.filter(**{f"{column}__istartswith": prefix, f"{column}__iendswith": suffix})
    used = {taken.upper() for taken in matching.values_list(column, flat=True)}
    used |= reserved
    while render_number(pattern, seq).upper() in used:
        seq += 1
    return render_number(
        pattern,
        allocate_number(scope="library", series=series, tenant_id=tenant_id, at_least=seq),
    )
