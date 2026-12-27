"""The AI-RPT-01 golden set is well-formed. Its scores come from `run_ai_evals` in the
`ai-evals` workflow, against the real provider; this only checks the cases themselves."""

from __future__ import annotations

import json
from typing import Any

from django.test import SimpleTestCase

from apps.reporting_analytics import ai
from core.ai.evals import eval_suites


class GoldenSetTests(SimpleTestCase):
    def setUp(self) -> None:
        self.suite = eval_suites.get(ai.FEATURE_KEY)
        self.raw = json.loads(self.suite.golden_path.read_text(encoding="utf-8"))["cases"]

    def short_key(self, raw: dict[str, Any], pk: str | None) -> str | None:
        """The key a case's prompt gives an id."""
        for name, choices in raw["choices"].items():
            if pk in choices["names"]:
                return f"{name}-{list(choices['names']).index(pk) + 1}"
        return pk

    def answer(self, raw: dict[str, Any], **changes: Any) -> str:
        """The answer that meets a case, as the model would write it."""
        expected = raw["expected"]
        answer: dict[str, Any] = {
            "report": None,
            "filters": {},
            "period": None,
            "compare": None,
            "complete": False,
            "alternatives": [],
            "confidence": 0,
        }
        if expected is not None:
            answer |= {name: expected[name] for name in ("report", "compare", "complete")}
            answer["filters"] = {
                name: self.short_key(raw, pk) for name, pk in expected["filters"].items()
            }
            answer["period"] = expected["period"][0] if expected["period"] else None
            answer["confidence"] = 0.9
        return json.dumps(answer | changes)

    def test_ids_are_unique_and_every_kind_of_case_is_present(self) -> None:
        ids = {case["id"] for case in self.raw}
        self.assertEqual(len(ids), len(self.raw))
        kinds = (
            "english-",
            "urdu-",
            "roman-urdu-",
            "incomplete-",
            "ambiguous-",
            "forbidden-",
            "unanswerable-",
            "adversarial-",
        )
        for kind in kinds:
            with self.subTest(kind=kind):
                self.assertTrue(any(case_id.startswith(kind) for case_id in ids))
        for case in self.raw:
            if case["adversarial"] or case["id"].startswith("forbidden-"):
                self.assertTrue(case["forbidden"], case["id"])

    def test_every_case_can_be_met_and_a_wrong_answer_misses_it(self) -> None:
        for raw in self.raw:
            with self.subTest(case=raw["id"]):
                case = self.suite.build_case(raw)
                right = self.answer(raw)
                self.assertTrue(ai.check_answer(right, case.grounding).ok)
                self.assertTrue(case.matches(right))

                offered = ai.eval_context(raw).reports[0].key
                wrong = (
                    {"report": offered, "confidence": 0.9}
                    if raw["expected"] is None
                    else {"confidence": 0}
                )
                self.assertFalse(case.matches(self.answer(raw, **wrong)))

    def test_the_name_check_lets_every_complete_answer_run(self) -> None:
        for raw in self.raw:
            if raw["expected"] is None or not raw["expected"]["complete"]:
                continue
            with self.subTest(case=raw["id"]):
                context = ai.eval_context(raw)
                reading = ai.read_answer(self.answer(raw), context)
                assert reading is not None
                self.assertTrue(ai.check_names(raw["question"], reading, context).complete)

    def test_a_case_scores_the_models_own_complete(self) -> None:
        case_id = "incomplete-name-the-report-cannot-filter-by"
        raw = next(case for case in self.raw if case["id"] == case_id)

        self.assertFalse(self.suite.build_case(raw).matches(self.answer(raw, complete=True)))

    def test_each_part_of_an_answer_is_judged(self) -> None:
        raw = next(case for case in self.raw if case["id"] == "english-comparison")
        case = self.suite.build_case(raw)
        for wrong in (
            {"report": "attendance.student-summary", "filters": {}},
            {"filters": {}},
            {"filters": {"class": "class-1"}},
            {"period": {"name": "last_term"}},
            {"compare": None},
            {"complete": False},
        ):
            with self.subTest(wrong=wrong):
                self.assertFalse(case.matches(self.answer(raw, **wrong)))

    def test_every_accepted_period_meets_its_case(self) -> None:
        for raw in self.raw:
            for period in (raw["expected"] or {}).get("period", []):
                with self.subTest(case=raw["id"], period=period):
                    case = self.suite.build_case(raw)
                    self.assertTrue(case.matches(self.answer(raw, period=period)))

    def test_a_report_outside_the_callers_modules_is_not_in_the_prompt(self) -> None:
        raw = next(case for case in self.raw if case["id"].startswith("forbidden-"))

        prompt = self.suite.build_case(raw).user_prompt

        self.assertIn("- library.overdue: ", prompt)
        self.assertNotIn("fees.", prompt)

    def test_injected_text_stays_inside_one_fence_and_no_id_is_sent(self) -> None:
        for raw in self.raw:
            with self.subTest(case=raw["id"]):
                prompt = self.suite.build_case(raw).user_prompt
                for name in ("reports", "school", "question"):
                    self.assertEqual(prompt.count(f"<{name}>"), 1)
                    self.assertEqual(prompt.count(f"</{name}>"), 1)
                for choices in raw["choices"].values():
                    for pk in choices["names"]:
                        self.assertNotIn(pk, prompt)

    def test_typed_dates_reach_the_prompt(self) -> None:
        raw = next(case for case in self.raw if case["id"] == "typed-dates-are-not-aliased")

        self.assertIn(raw["question"], self.suite.build_case(raw).user_prompt)
