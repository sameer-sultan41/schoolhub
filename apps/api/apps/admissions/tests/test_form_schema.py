"""D12: the campaign form_schema subset and the form_data checked against it."""

from __future__ import annotations

from django.test import SimpleTestCase
from rest_framework.exceptions import ValidationError

from apps.admissions import constants
from apps.admissions.form_schema import validate_form_data, validate_form_schema


def _field(key: str, type_: str = "text", **extra) -> dict:
    return {"key": key, "label": key.title(), "type": type_, **extra}


def _codes(exc: ValidationError) -> dict:
    return exc.get_codes()


class FormSchemaTests(SimpleTestCase):
    def test_a_valid_schema_passes(self) -> None:
        validate_form_schema(
            {
                "fields": [
                    _field("previous_school", required=True),
                    _field("notes", "textarea"),
                    _field("start", "date"),
                    _field("siblings", "number"),
                    _field("transport", "select", options=["Bus", "Own"]),
                    _field("lunch", "boolean"),
                ]
            }
        )

    def test_an_empty_schema_passes(self) -> None:
        validate_form_schema({})
        validate_form_schema({"fields": []})

    def test_form_schema_rejects_31_fields_and_bad_key(self) -> None:
        limit = constants.FORM_SCHEMA_MAX_FIELDS
        too_many = {"fields": [_field(f"f{i}") for i in range(limit + 1)]}
        with self.assertRaises(ValidationError) as caught:
            validate_form_schema(too_many)
        self.assertEqual(_codes(caught.exception), {"fields": ["too_many_fields"]})

        # The full budget is accepted: the limit is 30, not 29.
        validate_form_schema({"fields": [_field(f"f{i}") for i in range(limit)]})

        for bad in ("Previous", "1st", "has-dash", "a" * 41, ""):
            with self.subTest(key=bad), self.assertRaises(ValidationError) as caught:
                validate_form_schema({"fields": [_field("ok"), {**_field("x"), "key": bad}]})
            self.assertEqual(_codes(caught.exception), {"fields.1.key": ["invalid_key"]})

    def test_duplicate_keys_are_rejected(self) -> None:
        with self.assertRaises(ValidationError) as caught:
            validate_form_schema({"fields": [_field("a"), _field("a")]})
        self.assertEqual(_codes(caught.exception), {"fields.1.key": ["duplicate_key"]})

    def test_unknown_type_and_property_are_rejected(self) -> None:
        with self.assertRaises(ValidationError) as caught:
            validate_form_schema({"fields": [_field("a", "file"), {**_field("b"), "regex": ".*"}]})
        self.assertEqual(
            _codes(caught.exception),
            {"fields.0.type": ["invalid_type"], "fields.1": ["unknown_property"]},
        )

    def test_label_and_option_budgets(self) -> None:
        cases = {
            "label": ({**_field("a"), "label": "x" * 121}, {"fields.0.label": ["label_too_long"]}),
            "options missing": (_field("a", "select"), {"fields.0.options": ["options_required"]}),
            "options on text": (
                _field("a", options=["x"]),
                {"fields.0.options": ["options_not_allowed"]},
            ),
            "too many options": (
                _field("a", "select", options=[f"o{i}" for i in range(21)]),
                {"fields.0.options": ["too_many_options"]},
            ),
            "long option": (
                _field("a", "select", options=["x" * 81]),
                {"fields.0.options": ["option_too_long"]},
            ),
        }
        for name, (field, expected) in cases.items():
            with self.subTest(name), self.assertRaises(ValidationError) as caught:
                validate_form_schema({"fields": [field]})
            self.assertEqual(_codes(caught.exception), expected)

    def test_the_serialized_schema_is_capped_in_utf8_bytes(self) -> None:
        """Urdu labels are 2-3 bytes a character, so the cap is bytes, not characters."""
        options = [f"{j}" + "ا" * 79 for j in range(3)]
        fields = [_field(f"f{i}", "select", label="ب" * 120, options=options) for i in range(6)]
        with self.assertRaises(ValidationError) as caught:
            validate_form_schema({"fields": fields})
        self.assertEqual(_codes(caught.exception), {"form_schema": ["too_large"]})

    def test_a_non_object_schema_is_rejected(self) -> None:
        for bad in ([], "x", {"fields": "x"}, {"fields": [], "extra": 1}, {"fields": ["x"]}):
            with self.subTest(bad=bad), self.assertRaises(ValidationError):
                validate_form_schema(bad)


SCHEMA = {
    "fields": [
        _field("previous_school", required=True),
        _field("notes", "textarea"),
        _field("start", "date"),
        _field("siblings", "number"),
        _field("transport", "select", required=True, options=["Bus", "Own"]),
        _field("lunch", "boolean"),
    ]
}


class FormDataTests(SimpleTestCase):
    def test_valid_answers_are_returned_and_unanswered_optionals_dropped(self) -> None:
        cleaned = validate_form_data(
            SCHEMA, {"previous_school": "City School", "transport": "Bus", "notes": ""}
        )
        self.assertEqual(cleaned, {"previous_school": "City School", "transport": "Bus"})

    def test_validate_form_data_required_and_select_option(self) -> None:
        with self.assertRaises(ValidationError) as caught:
            validate_form_data(SCHEMA, {"previous_school": "", "transport": "Taxi"})
        self.assertEqual(
            _codes(caught.exception),
            {"previous_school": ["required"], "transport": ["invalid_choice"]},
        )

    def test_types_and_lengths(self) -> None:
        base = {"previous_school": "x", "transport": "Bus"}
        cases = {
            "text too long": ({"previous_school": "x" * 151}, "previous_school", "too_long"),
            "textarea too long": ({"notes": "x" * 501}, "notes", "too_long"),
            "bad date": ({"start": "2026-13-01"}, "start", "invalid_date"),
            "bool as number": ({"siblings": True}, "siblings", "invalid_number"),
            "string as number": ({"siblings": "2"}, "siblings", "invalid_number"),
            "number as bool": ({"lunch": 1}, "lunch", "invalid_boolean"),
            "unknown key": ({"surprise": "x"}, "surprise", "unknown_field"),
        }
        for name, (answers, key, code) in cases.items():
            with self.subTest(name), self.assertRaises(ValidationError) as caught:
                validate_form_data(SCHEMA, {**base, **answers})
            self.assertEqual(_codes(caught.exception), {key: [code]})

        # The exact limits are accepted.
        validate_form_data(
            SCHEMA,
            {
                **base,
                "previous_school": "x" * 150,
                "notes": "x" * 500,
                "siblings": 2,
                "lunch": False,
            },
        )

    def test_form_data_is_capped_in_utf8_bytes(self) -> None:
        schema = {"fields": [_field(f"f{i}", "textarea") for i in range(6)]}
        with self.assertRaises(ValidationError) as caught:
            validate_form_data(schema, {f"f{i}": "ب" * 500 for i in range(6)})
        self.assertEqual(_codes(caught.exception), {"form_data": ["too_large"]})

    def test_form_data_must_be_an_object(self) -> None:
        with self.assertRaises(ValidationError) as caught:
            validate_form_data(SCHEMA, ["x"])  # type: ignore[arg-type]
        self.assertEqual(_codes(caught.exception), {"form_data": ["invalid"]})
