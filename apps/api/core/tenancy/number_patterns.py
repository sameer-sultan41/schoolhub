"""Document-number patterns: `INV-{year}-{seq:05d}` and the counter each one uses (ADR-0047).

A pattern is school-configured text with `{name}` tokens and one sequence token, `{seq}` or
`{seq:05d}`. The calling module owns its settings key, default pattern, error field and counter
scope; this module owns the substitution, on top of `core.tenancy.sequences`.

Substitution is a regular expression over known names, never ``str.format(**values)``: the pattern
is tenant-controlled, and ``"{x.__init__.__globals__}"`` is valid ``str.format`` syntax. A token
nobody declared stays as literal text.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Collection, Mapping

from core.api.exceptions import DomainRuleViolation
from core.tenancy.sequences import allocate_number

SEQUENCE = "seq"

_TOKEN = re.compile(r"\{(\w+)(?::0(\d+)d)?\}")
_ANY_BRACES = re.compile(r"\{[^}]*\}")
_BRACED_NAME = re.compile(r"\{(\w+)")
_DIGITS = re.compile(r"[0-9]+")

#: A longer run of digits in a typed number is an identifier of another kind, not a sequence.
MAX_TYPED_SEQUENCE = 999_999_999


def assert_pattern_is_valid(
    pattern: str,
    *,
    field: str,
    tokens: Collection[str],
    require_seq: bool,
    strict: bool = True,
) -> None:
    """Refuse a pattern that would number documents wrongly, keyed to the setting ``field``.

    ``tokens`` are the names allowed besides ``seq``. ``strict`` refuses any `{...}` that is not
    exactly a known token, so a typo such as `{seq:2d}` never prints as literal text. Without it
    only unknown names are refused: the rule fees and notices already apply to stored patterns.
    """
    if strict:
        _refuse_unrecognised_braces(pattern, field=field, tokens=tokens)
    else:
        unknown = set(_BRACED_NAME.findall(pattern)) - {*tokens, SEQUENCE}
        if unknown:
            raise DomainRuleViolation(
                {field: f"Unknown pattern token(s): {', '.join(sorted(unknown))}."}
            )
    if require_seq and not any(match.group(1) == SEQUENCE for match in _TOKEN.finditer(pattern)):
        raise DomainRuleViolation(
            {field: "A numbering pattern must contain {seq}, or every document gets one number."}
        )


def _refuse_unrecognised_braces(pattern: str, *, field: str, tokens: Collection[str]) -> None:
    for braces in _ANY_BRACES.findall(pattern):
        match = _TOKEN.fullmatch(braces)
        name, width = match.groups() if match else (None, None)
        if name == SEQUENCE or (name in tokens and width is None):
            continue
        usable = ", ".join(f"{{{token}}}" for token in tokens)
        raise DomainRuleViolation(
            {field: f"'{braces}' is not a recognized token. Use {usable}, {{seq}}, or {{seq:0Nd}}."}
        )


def _substitute(pattern: str, *, values: Mapping[str, str], sequence: int | None) -> str:
    def replace(match: re.Match[str]) -> str:
        name, width = match.groups()
        if name != SEQUENCE:
            return values.get(name, match.group())
        if sequence is None:
            return ""
        return str(sequence).zfill(int(width)) if width else str(sequence)

    return _TOKEN.sub(replace, pattern)


def series_for(pattern: str, *, values: Mapping[str, str]) -> str:
    """The counter key: the pattern rendered with the sequence token blanked.

    Two numbers differing only in sequence share a counter; two differing in any other token do
    not. Blanked rather than rendered as zero, so the key does not depend on the padding width.
    Live counters are stored under these strings: changing one restarts a school's numbering.
    """
    return _substitute(pattern, values=values, sequence=None)


def render(pattern: str, *, values: Mapping[str, str], sequence: int) -> str:
    return _substitute(pattern, values=values, sequence=sequence)


def affixes(pattern: str, *, values: Mapping[str, str]) -> tuple[str, str] | None:
    """The text before and after the sequence; None unless the pattern has exactly one."""
    tokens = [match for match in _TOKEN.finditer(pattern) if match.group(1) == SEQUENCE]
    if len(tokens) != 1:
        return None
    start, end = tokens[0].span()
    return (
        _substitute(pattern[:start], values=values, sequence=None),
        _substitute(pattern[end:], values=values, sequence=None),
    )


def sequence_in(pattern: str, *, values: Mapping[str, str], number: str) -> int | None:
    """The sequence in a typed ``number``, ignoring case; None if ``pattern`` never makes it."""
    around = affixes(pattern, values=values)
    if around is None:
        return None
    prefix, suffix = (part.upper() for part in around)
    typed = number.upper()
    if len(typed) <= len(prefix) + len(suffix):
        return None
    digits = typed[len(prefix) : len(typed) - len(suffix)]
    if not _DIGITS.fullmatch(digits):
        return None
    sequence = int(digits)
    if sequence > MAX_TYPED_SEQUENCE:
        return None
    # The full comparison also refuses digits padded to another width.
    return sequence if render(pattern, values=values, sequence=sequence).upper() == typed else None


def allocate(*, tenant_id: uuid.UUID, scope: str, pattern: str, values: dict[str, str]) -> str:
    """Reserve and render the next number, inside the transaction of the row it numbers.

    ``pattern`` must already have passed ``assert_pattern_is_valid``.
    """
    sequence = allocate_number(
        scope=scope, series=series_for(pattern, values=values), tenant_id=tenant_id
    )
    return render(pattern, values=values, sequence=sequence)
