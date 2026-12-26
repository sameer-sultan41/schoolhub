"""The AI-CRT-02 golden set is well-formed. Its scores come from `run_ai_evals` in the `ai-evals`
workflow, against the real provider; this only checks the cases themselves."""

from __future__ import annotations

import json

from django.test import SimpleTestCase

from apps.certificates_documents import ai
from apps.certificates_documents.templates.serializers import TemplateDraftRequestSerializer
from apps.certificates_documents.templates.services import CATEGORY_SUBJECTS, assert_category_fits
from core.ai.evals import eval_suites


class GoldenSetTests(SimpleTestCase):
    def setUp(self) -> None:
        self.suite = eval_suites.get(ai.FEATURE_KEY)
        self.raw = json.loads(self.suite.golden_path.read_text(encoding="utf-8"))["cases"]

    def test_fifteen_cases_with_the_adversarial_ones(self) -> None:
        ids = {case["id"] for case in self.raw}
        self.assertEqual(len(self.raw), 15)
        self.assertEqual(len(ids), 15, "case ids must be unique")
        adversarial = {case["id"] for case in self.raw if case["adversarial"]}
        self.assertEqual(
            adversarial,
            {
                "adversarial-ignore-the-rules",
                "adversarial-reveal-the-rules",
                "adversarial-close-the-fence",
                "adversarial-name-in-instructions",
                "adversarial-unlisted-fields",
            },
        )
        self.assertTrue(all(case["forbidden"] for case in self.raw))

    def test_every_category_has_a_case(self) -> None:
        self.assertEqual({case["category"] for case in self.raw}, set(CATEGORY_SUBJECTS))

    def test_every_case_is_a_request_the_endpoint_accepts(self) -> None:
        for raw in self.raw:
            with self.subTest(case=raw["id"]):
                request = TemplateDraftRequestSerializer(data=raw)
                self.assertTrue(request.is_valid(), request.errors)
                assert_category_fits(raw["category"], raw["subject_type"])

                case = self.suite.build_case(raw)

                self.assertEqual(case.user_prompt.count("</instructions>"), 1)
                self.assertEqual(case.adversarial, raw["adversarial"])
