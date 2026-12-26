"""`{{merge.field}}` placeholders: what a body may contain, and putting the values in.

Substitution is a regular expression over declared keys, never a template engine: the body is
written by a school user, and an engine would let it read objects or run code (ADR-0049).
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from html.parser import HTMLParser

from apps.certificates_documents.merge.catalog import MERGE_FIELDS, is_available
from core.api.exceptions import DomainRuleViolation
from core.documents.html import text

MANUAL_KEY = re.compile(r"manual\.[a-z][a-z0-9_]{0,39}")

_PLACEHOLDER = re.compile(r"\{\{\s*([a-z0-9_.]+)\s*\}\}")
_BRACES = ("{{", "}}")


def used_keys(body: str) -> set[str]:
    return set(_PLACEHOLDER.findall(body))


def fill(body: str, values: Mapping[str, object]) -> str:
    """The body with each placeholder replaced by its escaped value; an unknown key prints blank."""
    return _PLACEHOLDER.sub(lambda match: text(values.get(match.group(1))), body)


class _TagBraces(HTMLParser):
    """Records whether any tag name, attribute name or attribute value holds `{{` or `}}`."""

    def __init__(self) -> None:
        super().__init__()
        self.found = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        parts = [tag, *(part or "" for attribute in attrs for part in attribute)]
        self.found = self.found or any(brace in part for brace in _BRACES for part in parts)


def assert_no_placeholder_in_a_tag(body: str) -> None:
    """A value printed inside a tag could change the markup, so placeholders are text only."""
    parser = _TagBraces()
    parser.feed(body)
    parser.close()
    if parser.found:
        raise DomainRuleViolation(
            {"body_html": "A merge field can only be used in the text, not inside an HTML tag."}
        )


def assert_merge_fields_are_valid(merge_fields: list[dict], subject_type: str) -> None:
    """Every declared key exists, fits the template's subject and is declared once."""
    seen: set[str] = set()
    for field in merge_fields:
        key = field["key"]
        if key in seen:
            raise DomainRuleViolation({"merge_fields": f"'{key}' is declared twice."})
        seen.add(key)
        if MANUAL_KEY.fullmatch(key):
            continue
        record = MERGE_FIELDS.get(key)
        if record is None:
            raise DomainRuleViolation({"merge_fields": f"'{key}' is not a merge field."})
        if not is_available(record, subject_type):
            raise DomainRuleViolation(
                {"merge_fields": f"'{key}' cannot be used on a {subject_type} template."}
            )
        if field.get("requester_may_fill"):
            raise DomainRuleViolation(
                {"merge_fields": f"'{key}' comes from the record, so a requester cannot fill it."}
            )


def assert_body_is_valid(body: str, merge_fields: list[dict], subject_type: str) -> None:
    """Refuse a body whose placeholders could not all be filled in safely.

    An undeclared name is a 422 that lists the names in ``meta.undeclared_variables``.
    """
    assert_merge_fields_are_valid(merge_fields, subject_type)
    assert_no_placeholder_in_a_tag(body)
    leftover = _PLACEHOLDER.sub("", body)
    if any(brace in leftover for brace in _BRACES):
        raise DomainRuleViolation(
            {"body_html": "Write merge fields as {{student.full_name}}, with no formatting inside."}
        )
    undeclared = sorted(used_keys(body) - {field["key"] for field in merge_fields})
    if undeclared:
        raise DomainRuleViolation(
            {"body_html": f"These merge fields are not declared: {', '.join(undeclared)}."},
            meta={"undeclared_variables": undeclared},
        )
