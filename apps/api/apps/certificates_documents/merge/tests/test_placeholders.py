"""Placeholders: which bodies are refused, and how values are put in."""

from __future__ import annotations

from django.test import SimpleTestCase

from apps.certificates_documents.merge.catalog import MERGE_FIELDS, sample_merge_data
from apps.certificates_documents.merge.placeholders import (
    assert_body_is_valid,
    assert_merge_fields_are_valid,
    fill,
    used_keys,
)
from core.api.exceptions import DomainRuleViolation

NAME = {"key": "student.full_name", "label": "Student name"}


class FillTests(SimpleTestCase):
    def test_a_value_is_escaped(self) -> None:
        body = fill("<p>{{student.full_name}}</p>", {"student.full_name": '<b>"A" & B</b>'})

        self.assertEqual(body, "<p>&lt;b&gt;&quot;A&quot; &amp; B&lt;/b&gt;</p>")

    def test_a_value_that_looks_like_a_placeholder_is_not_filled_in_again(self) -> None:
        body = fill(
            "{{student.full_name}} {{tenant.name}}",
            {"student.full_name": "{{tenant.name}}", "tenant.name": "Oak School"},
        )

        self.assertEqual(body, "{{tenant.name}} Oak School")

    def test_spaces_inside_the_braces_are_allowed(self) -> None:
        self.assertEqual(fill("{{ tenant.name }}", {"tenant.name": "Oak"}), "Oak")

    def test_a_key_without_a_value_prints_blank(self) -> None:
        self.assertEqual(fill("<p>{{student.gender}}</p>", {}), "<p></p>")


class BodyRuleTests(SimpleTestCase):
    def refusal(self, body: str, merge_fields: list[dict], subject_type: str = "student"):
        with self.assertRaises(DomainRuleViolation) as caught:
            assert_body_is_valid(body, merge_fields, subject_type)
        return caught.exception

    def test_a_placeholder_anywhere_in_a_tag_is_refused(self) -> None:
        for body in (
            '<p class="{{student.full_name}}">x</p>',
            "<p class={{student.full_name}}>x</p>",
            "<p {{student.full_name}}>x</p>",
            '<p style="width: {{student.full_name}}">x</p>',
        ):
            with self.subTest(body=body):
                self.assertEqual(set(self.refusal(body, [NAME]).detail), {"body_html"})

    def test_braces_that_are_not_a_whole_placeholder_are_refused(self) -> None:
        for body in (
            "{{student.<b>full_name</b>}}",
            "{{Student.Full_Name}}",
            "{{student.full_name",
            "{{student.full_name|safe}}",
        ):
            with self.subTest(body=body):
                self.assertEqual(set(self.refusal(body, [NAME]).detail), {"body_html"})

    def test_undeclared_names_are_listed_in_order(self) -> None:
        error = self.refusal("{{tenant.name}} {{manual.a}} {{student.full_name}}", [NAME])

        self.assertEqual(error.meta, {"undeclared_variables": ["manual.a", "tenant.name"]})

    def test_a_declared_field_need_not_be_used(self) -> None:
        assert_body_is_valid("<p>No fields</p>", [NAME], "student")


class MergeFieldRuleTests(SimpleTestCase):
    def test_a_bad_declaration_is_refused(self) -> None:
        manual = {"key": "manual.reason", "label": "Reason"}
        cases = {
            "unknown": [{"key": "student.religion"}],
            "bad manual slug": [{"key": "manual.Reason"}],
            "declared twice": [manual, manual],
            "requester fills a record field": [{**NAME, "requester_may_fill": True}],
        }
        for name, merge_fields in cases.items():
            with self.subTest(case=name), self.assertRaises(DomainRuleViolation) as caught:
                assert_merge_fields_are_valid(merge_fields, "student")
            self.assertEqual(set(caught.exception.detail), {"merge_fields"})

    def test_a_requester_may_fill_a_manual_field(self) -> None:
        assert_merge_fields_are_valid(
            [{"key": "manual.reason", "label": "Reason", "requester_may_fill": True}], "student"
        )

    def test_a_field_fits_its_own_subject_and_shared_fields_fit_both(self) -> None:
        for key, field in MERGE_FIELDS.items():
            for subject_type in ("student", "staff"):
                with self.subTest(key=key, subject_type=subject_type):
                    if field.subject_type in (None, subject_type):
                        assert_merge_fields_are_valid([{"key": key}], subject_type)
                    else:
                        with self.assertRaises(DomainRuleViolation):
                            assert_merge_fields_are_valid([{"key": key}], subject_type)


class CatalogueTests(SimpleTestCase):
    def test_the_catalogue_leaves_out_sensitive_fields(self) -> None:
        for word in ("medical", "blood", "religion", "national", "cnic"):
            with self.subTest(word=word):
                self.assertFalse([key for key in MERGE_FIELDS if word in key])

    def test_every_field_can_be_written_as_a_placeholder(self) -> None:
        for key in MERGE_FIELDS:
            with self.subTest(key=key):
                self.assertEqual(used_keys(f"{{{{{key}}}}}"), {key})

    def test_a_sample_uses_the_schools_name_and_a_manual_fields_label(self) -> None:
        data = sample_merge_data(
            [NAME, {"key": "tenant.name"}, {"key": "manual.reason", "label": "Reason"}],
            school_name="Oak School",
        )

        self.assertEqual(
            data,
            {
                "student.full_name": MERGE_FIELDS["student.full_name"].sample,
                "tenant.name": "Oak School",
                "manual.reason": "[Reason]",
            },
        )
