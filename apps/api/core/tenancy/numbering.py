"""Tenant-configurable document-number patterns, e.g. ``"{campus}-{year}-{seq:04d}"``.

A school writes the pattern; ``core.tenancy.sequences.allocate_number`` supplies the
sequence. The grammar is a fixed allowlist: ``{campus}``, ``{year}``, ``{seq}`` and
``{seq:0Nd}``. Anything else is a config error (``assert_pattern_tokens_valid``).

Deliberately NOT ``pattern.format(**ctx)``: a tenant-controlled format string is an
injection surface (``"{__class__}"`` and ``"{0.__init__.__globals__}"`` are both valid
``str.format`` syntax). A regex substitution can only produce the token shapes it
knows; every other ``{...}`` is left as a literal rather than evaluated.

Promoted from student_management.services, which now imports these. The staff, fee
and notice numbering copies still have their own; moving them is deferred-work.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from datetime import date

from core.api.exceptions import DomainRuleViolation

_PATTERN_TOKEN = re.compile(r"\{(campus|year)\}|\{seq(?::0(\d+)d)?\}")
# Any `{...}` span, to catch a pattern that looks like it meant a token but matches
# none (a typo'd `{seq:2d}`): every number would otherwise carry that text verbatim.
_ANY_BRACE_TOKEN = re.compile(r"\{[^}]*\}")


def assert_pattern_tokens_valid(pattern: str, *, field: str = "pattern") -> None:
    """Reject a pattern containing a ``{...}`` block that isn't a known token.

    ``field`` names the setting in the 422, e.g. ``admission_number_pattern``.
    """
    for token in _ANY_BRACE_TOKEN.findall(pattern):
        if not _PATTERN_TOKEN.fullmatch(token):
            raise DomainRuleViolation(
                {
                    field: (
                        f"'{token}' is not a recognized token. Use {{campus}}, {{year}}, "
                        "{seq}, or {seq:0Nd}."
                    )
                }
            )


def _substitute(
    pattern: str, *, on_date: date, tokens: Mapping[str, str] | None, seq: Callable[[str], str]
) -> str:
    values = {"year": str(on_date.year), **(tokens or {})}

    def _sub(match: re.Match) -> str:
        name, width = match.group(1), match.group(2)
        if name is not None:
            return values.get(name, "")
        return seq(width or "")

    return _PATTERN_TOKEN.sub(_sub, pattern)


def render_pattern(
    pattern: str, *, seq: int, on_date: date, tokens: Mapping[str, str] | None = None
) -> str:
    """The number for sequence ``seq``. ``tokens`` supplies ``campus``; missing renders empty."""
    return _substitute(
        pattern,
        on_date=on_date,
        tokens=tokens,
        seq=lambda width: str(seq).zfill(int(width)) if width else str(seq),
    )


def render_series(pattern: str, *, on_date: date, tokens: Mapping[str, str] | None = None) -> str:
    """The counter's series key: the pattern rendered with the sequence token blanked.

    Numbers that differ only in sequence share one counter; numbers whose campus or
    year differ do not. Blanking rather than rendering ``seq=0`` keeps the padding
    width out of the key, so changing ``{seq:02d}`` to ``{seq:04d}`` keeps the counter.
    """
    return _substitute(pattern, on_date=on_date, tokens=tokens, seq=lambda width: "")
