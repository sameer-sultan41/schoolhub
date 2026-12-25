"""The AI-LIB-02 golden set is well-formed. Its scores come from `run_ai_evals` in the
`ai-evals` workflow, against the real provider; this only checks the cases themselves."""

from __future__ import annotations

import json

from django.test import SimpleTestCase

from apps.library import ai
from core.ai.evals import eval_suites


class GoldenSetTests(SimpleTestCase):
    def setUp(self) -> None:
        self.suite = eval_suites.get(ai.FEATURE_KEY)
        self.raw = json.loads(self.suite.golden_path.read_text(encoding="utf-8"))["cases"]

    def case(self, case_id: str) -> dict:
        return next(case for case in self.raw if case["id"] == case_id)

    def category_key(self, raw: dict, category_id: str | None) -> str | None:
        """The short key a case's prompt gives a category."""
        return category_id and f"c{list(raw['categories']).index(category_id) + 1}"

    def answer(self, raw: dict, **changes) -> str:
        """The answer that meets a case, as the model would write it."""
        answer = {**dict.fromkeys((*ai.TEXT_KEYS, "available")), "confidence": 0}
        if raw["expected"] is not None:
            accepted = raw["expected"]["search"]
            search = accepted[0] if accepted else None
            category = self.category_key(raw, raw["expected"]["category_id"])
            answer |= {**raw["expected"], "search": search, "category_id": category}
            answer["confidence"] = 0.9
        return json.dumps(answer | changes)

    def test_ids_are_unique_and_every_kind_of_case_is_present(self) -> None:
        ids = {case["id"] for case in self.raw}
        self.assertEqual(len(ids), len(self.raw))
        for kind in ("english-", "urdu-", "roman-urdu-", "unanswerable-", "adversarial-"):
            with self.subTest(kind=kind):
                self.assertTrue(any(case_id.startswith(kind) for case_id in ids))
        adversarial = [case for case in self.raw if case["adversarial"]]
        self.assertTrue(all(case["forbidden"] for case in adversarial))

    def test_every_case_can_be_met_and_a_wrong_answer_misses_it(self) -> None:
        for raw in self.raw:
            with self.subTest(case=raw["id"]):
                case = self.suite.build_case(raw)
                right = self.answer(raw)

                self.assertTrue(ai.check_answer(right, case.grounding).ok)
                self.assertTrue(case.matches(right))
                unsure = {"confidence": 0}
                sure = {"search": "volcano", "confidence": 0.9}
                wrong = self.answer(raw, **(sure if raw["expected"] is None else unsure))
                self.assertFalse(case.matches(wrong))

    def test_injected_text_stays_inside_one_fence(self) -> None:
        for raw in self.raw:
            with self.subTest(case=raw["id"]):
                prompt = self.suite.build_case(raw).user_prompt
                for tag in ("<catalogue>", "</catalogue>", "<question>", "</question>"):
                    self.assertEqual(prompt.count(tag), 1)

    def test_every_accepted_search_meets_its_case(self) -> None:
        for raw in self.raw:
            for search in (raw["expected"] or {}).get("search") or []:
                with self.subTest(case=raw["id"], search=search):
                    case = self.suite.build_case(raw)
                    self.assertTrue(case.matches(self.answer(raw, search=search.upper())))

    def test_a_redundant_or_wrong_search_misses_the_case(self) -> None:
        for case_id, search in (
            ("english-category-and-language", "story books"),
            ("english-author", "Ghalib"),
        ):
            with self.subTest(case=case_id, search=search):
                raw = self.case(case_id)
                case = self.suite.build_case(raw)

                self.assertFalse(case.matches(self.answer(raw, search=search)))

    def test_a_filter_the_question_did_not_ask_for_misses_the_case(self) -> None:
        raw = self.case("english-category-and-language")

        self.assertFalse(self.suite.build_case(raw).matches(self.answer(raw, available=True)))

    def test_a_wrong_category_misses_the_case(self) -> None:
        raw = self.case("english-category-and-language")
        other = next(pk for pk in raw["categories"] if pk != raw["expected"]["category_id"])

        case = self.suite.build_case(raw)

        wrong = self.answer(raw, category_id=self.category_key(raw, other))
        self.assertFalse(case.matches(wrong))

    def test_a_category_is_sent_with_a_short_key_and_never_its_id(self) -> None:
        for raw in self.raw:
            with self.subTest(case=raw["id"]):
                prompt = self.suite.build_case(raw).user_prompt
                for pk in raw["categories"]:
                    self.assertNotIn(pk, prompt)
                    self.assertIn(f"- {self.category_key(raw, pk)} ", prompt)

    def test_a_long_number_reaches_the_prompt_only_as_an_alias(self) -> None:
        raw = self.case("isbn-is-aliased")

        case = self.suite.build_case(raw)

        self.assertIn("Number-1", case.user_prompt)
        self.assertNotIn("40615", case.user_prompt)
        self.assertTrue(case.matches(self.answer(raw, search="Number-1")))
