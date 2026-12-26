"""The checks every template body passes, whether a person or the AI wrote it."""

from __future__ import annotations

from apps.certificates_documents.merge.placeholders import (
    assert_body_is_valid,
    assert_no_placeholder_in_a_tag,
)
from apps.certificates_documents.templates.css_limits import assert_sizes_are_bounded
from apps.certificates_documents.templates.sanitise import (
    assert_nesting_is_shallow,
    assert_tables_are_narrow,
    clean_body,
)


def checked_body(body_html: str, merge_fields: list[dict], subject_type: str) -> str:
    """The body as it is stored, or a refusal keyed to the field at fault."""
    # Checked before cleaning as well, because cleaning drops some attributes silently.
    assert_no_placeholder_in_a_tag(body_html)
    body = clean_body(body_html)
    assert_nesting_is_shallow(body)
    assert_tables_are_narrow(body)
    assert_sizes_are_bounded(body)
    assert_body_is_valid(body, merge_fields, subject_type)
    return body
