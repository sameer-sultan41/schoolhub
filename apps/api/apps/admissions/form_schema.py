"""The campaign application form: a small validated subset, not free JSON Schema (D12).

A schema is ``{"fields": [{"key", "label", "type", "required"?, "options"?}]}``. Both
functions raise one ``ValidationError`` holding every problem, keyed by the path the
client renders it at, each with a stable code the dashboard and renderer can map.
The byte caps count UTF-8 (Urdu is 2-3 bytes a character), so a full form stays
under the 8 KB body the WAF lets through.
"""

from __future__ import annotations

import datetime
import json
import re
from typing import Any

from rest_framework.exceptions import ErrorDetail, ValidationError

from apps.admissions.constants import (
    FORM_DATA_MAX_BYTES,
    FORM_SCHEMA_MAX_BYTES,
    FORM_SCHEMA_MAX_FIELDS,
    TEXT_ANSWER_MAX,
    TEXTAREA_ANSWER_MAX,
)

FIELD_TYPES = frozenset({"text", "textarea", "date", "number", "select", "boolean"})
KEY_PATTERN = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
_DATE_PATTERN = re.compile(r"\d{4}-\d{2}-\d{2}")
LABEL_MAX = 120
OPTIONS_MAX = 20
OPTION_MAX = 80
_FIELD_PROPERTIES = frozenset({"key", "label", "type", "required", "options"})
_ANSWER_MAX = {"text": TEXT_ANSWER_MAX, "textarea": TEXTAREA_ANSWER_MAX}


def _utf8_size(value: Any) -> int:
    return len(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


class _Errors:
    def __init__(self) -> None:
        self.by_path: dict[str, list[ErrorDetail]] = {}

    def add(self, path: str, message: str, code: str) -> None:
        self.by_path.setdefault(path, []).append(ErrorDetail(message, code=code))

    def raise_any(self) -> None:
        if self.by_path:
            raise ValidationError(self.by_path)


def _check_options(field: dict, path: str, errors: _Errors) -> None:
    options = field.get("options")
    if field.get("type") != "select":
        if options is not None:
            errors.add(f"{path}.options", "Only a select field has options.", "options_not_allowed")
        return
    if not isinstance(options, list) or not options:
        errors.add(f"{path}.options", "A select field needs a list of options.", "options_required")
    elif len(options) > OPTIONS_MAX:
        errors.add(f"{path}.options", f"At most {OPTIONS_MAX} options.", "too_many_options")
    elif any(not isinstance(o, str) or not o.strip() for o in options):
        errors.add(f"{path}.options", "Every option must be non-empty text.", "invalid_option")
    elif any(len(o) > OPTION_MAX for o in options):
        errors.add(
            f"{path}.options", f"Each option is at most {OPTION_MAX} characters.", "option_too_long"
        )
    elif len(set(options)) != len(options):
        errors.add(f"{path}.options", "Options must be distinct.", "duplicate_option")


def validate_form_schema(schema: dict) -> None:
    """Refuse anything outside D12's subset or budget."""
    errors = _Errors()
    if not isinstance(schema, dict) or set(schema) - {"fields"}:
        errors.add("form_schema", 'A form is an object with only a "fields" list.', "invalid")
        errors.raise_any()
    if _utf8_size(schema) > FORM_SCHEMA_MAX_BYTES:
        errors.add("form_schema", f"The form is over {FORM_SCHEMA_MAX_BYTES} bytes.", "too_large")
        errors.raise_any()
    fields = schema.get("fields", [])
    if not isinstance(fields, list):
        errors.add("fields", "Fields must be a list.", "invalid")
        errors.raise_any()
    if len(fields) > FORM_SCHEMA_MAX_FIELDS:
        errors.add("fields", f"At most {FORM_SCHEMA_MAX_FIELDS} fields.", "too_many_fields")
        errors.raise_any()

    seen: set[str] = set()
    for index, field in enumerate(fields):
        path = f"fields.{index}"
        if not isinstance(field, dict):
            errors.add(path, "Each field is an object.", "invalid")
            continue
        if set(field) - _FIELD_PROPERTIES:
            message = "A field has only key, label, type, required and options."
            errors.add(path, message, "unknown_property")
        key = field.get("key")
        if not isinstance(key, str) or not KEY_PATTERN.match(key):
            message = "Keys are lower-case snake_case, up to 40 characters."
            errors.add(f"{path}.key", message, "invalid_key")
        elif key in seen:
            errors.add(f"{path}.key", "Each key is used once.", "duplicate_key")
        else:
            seen.add(key)
        label = field.get("label")
        if not isinstance(label, str) or not label.strip():
            errors.add(f"{path}.label", "A field needs a label.", "required")
        elif len(label) > LABEL_MAX:
            message = f"Labels are at most {LABEL_MAX} characters."
            errors.add(f"{path}.label", message, "label_too_long")
        if field.get("type") not in FIELD_TYPES:
            errors.add(f"{path}.type", "Unknown field type.", "invalid_type")
        if not isinstance(field.get("required", False), bool):
            errors.add(f"{path}.required", "Required is true or false.", "invalid")
        _check_options(field, path, errors)
    errors.raise_any()


def _blank(value: Any) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _check_answer(field: dict, value: Any) -> tuple[str, str] | None:
    """(message, code) when ``value`` does not fit ``field``; None when it does."""
    kind = field["type"]
    if kind in _ANSWER_MAX:
        if not isinstance(value, str):
            return "Enter text.", "invalid"
        if len(value) > _ANSWER_MAX[kind]:
            return f"At most {_ANSWER_MAX[kind]} characters.", "too_long"
    elif kind == "date":
        try:
            if not _DATE_PATTERN.fullmatch(value):
                raise ValueError(value)
            datetime.date.fromisoformat(value)
        except TypeError, ValueError:
            return "Enter a date as YYYY-MM-DD.", "invalid_date"
    elif kind == "number":
        if isinstance(value, bool) or not isinstance(value, int | float):
            return "Enter a number.", "invalid_number"
    elif kind == "boolean":
        if not isinstance(value, bool):
            return "Answer true or false.", "invalid_boolean"
    elif kind == "select" and value not in field.get("options", []):
        return "Pick one of the listed options.", "invalid_choice"
    return None


def validate_form_data(schema: dict, data: dict) -> dict:
    """The answers ``data`` gives to ``schema``, with unanswered optionals dropped."""
    errors = _Errors()
    if not isinstance(data, dict):
        errors.add("form_data", "Answers are an object keyed by field.", "invalid")
        errors.raise_any()
    if _utf8_size(data) > FORM_DATA_MAX_BYTES:
        errors.add("form_data", f"The answers are over {FORM_DATA_MAX_BYTES} bytes.", "too_large")
        errors.raise_any()

    fields = {field["key"]: field for field in (schema or {}).get("fields", [])}
    for key in data.keys() - fields.keys():
        errors.add(key, "This form has no such field.", "unknown_field")

    cleaned: dict = {}
    for key, field in fields.items():
        value = data.get(key)
        if _blank(value):
            if field.get("required", False):
                errors.add(key, "This field is required.", "required")
            continue
        problem = _check_answer(field, value)
        if problem is not None:
            errors.add(key, *problem)
        else:
            cleaned[key] = value
    errors.raise_any()
    return cleaned
