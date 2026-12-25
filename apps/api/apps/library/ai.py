"""AI-LIB-02: a question in everyday words, turned into the title list's own filters.

Registered with the gateway (``core.ai``) when the app loads. The model only proposes
filters; the server checks each one and runs the ordinary title query. This module owns what
the feature may send to the provider (ai-governance.md §1.1-§1.2):

- the question, with email addresses and long numbers aliased;
- the school's category names, numbered for this one question, and its titles' languages.

No title, copy, member, loan or user is ever sent. The question, the names and the languages
are untrusted text (§3.4): each is neutralised and fenced.
"""

from __future__ import annotations

import json
import unicodedata
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from django.db.models import Count, Q

from apps.library.features import CATALOGUE_SEARCH_FEATURE
from apps.library.models import TITLE_MAX_LENGTH, BookCategory, BookTitle
from apps.library.serializers import collapse_whitespace
from core.ai.context import input_digest, neutralise
from core.ai.evals import EvalCase, EvalSuite, eval_suites
from core.ai.exceptions import AIQuotaExceeded, AIUnavailable
from core.ai.grounding import PLACEHOLDER, GroundingContext, ValidationResult
from core.ai.redaction import Pseudonymizer
from core.ai.registry import AIFeature, registry
from core.ai.service import run_feature

FEATURE_KEY = "library.catalogue-search"
FEATURE_FLAG = CATALOGUE_SEARCH_FEATURE
PROMPT_VERSION = "library.catalogue-search@1"
PROMPT_PATH = Path(__file__).parent / "prompts" / "catalogue_search.txt"

#: The categories and languages with the most titles go into the prompt, up to these many.
MAX_CATEGORIES = 100
MAX_LANGUAGES = 30

#: Below this the model's filters are ignored and the question's own words are searched for.
MIN_CONFIDENCE = 0.6

#: The answer is one short JSON object. The rest is room for the model's thinking.
MAX_OUTPUT_TOKENS = 1024

TEXT_KEYS = ("search", "category_id", "language")
ANSWER_KEYS = frozenset({*TEXT_KEYS, "available", "confidence"})


@dataclass(frozen=True)
class CatalogueOptions:
    """What the model may choose from: category names by id, and languages."""

    categories: Mapping[str, str] = field(default_factory=dict)
    languages: Sequence[str] = ()


@dataclass(frozen=True)
class SearchFilters:
    """The title list's filters; None is a filter that is not applied."""

    search: str | None = None
    category_id: str | None = None
    language: str | None = None
    available: bool | None = None

    def applied(self) -> dict[str, str | bool]:
        return {name: value for name, value in asdict(self).items() if value is not None}


@dataclass(frozen=True)
class Interpretation:
    """``filters`` is None when the question's own words should be searched for instead."""

    filters: SearchFilters | None
    request_id: uuid.UUID | None = None
    budget_warning: bool = False


def read_options() -> CatalogueOptions:
    """The bound school's categories that hold titles, and its titles' languages."""
    held = Count("titles", filter=Q(titles__deleted_at__isnull=True))
    categories = (
        BookCategory.objects.alive()
        .annotate(title_count=held)
        .filter(title_count__gt=0)
        .order_by("-title_count", "name", "pk")
        .values_list("pk", "name")[:MAX_CATEGORIES]
    )
    counted = (
        BookTitle.objects.alive()
        .exclude(language="")
        .values_list("language")
        .annotate(title_count=Count("pk"))
        .order_by("-title_count", "language")[:MAX_LANGUAGES]
    )
    # "Urdu" and "urdu" are one language to the list's filter; the commoner spelling is sent.
    languages: dict[str, str] = {}
    for language, _ in counted:
        languages.setdefault(language.casefold(), language)
    return CatalogueOptions(
        categories={str(pk): name for pk, name in categories}, languages=tuple(languages.values())
    )


def _category_ids(options: CatalogueOptions) -> dict[str, str]:
    """Category ids by the short key the model sees, because an id costs far more tokens."""
    return {f"c{number}": pk for number, pk in enumerate(options.categories, start=1)}


def build_prompt(question: str, options: CatalogueOptions, names: Pseudonymizer) -> str:
    asked = neutralise(names.alias_contacts(collapse_whitespace(question)), limit=TITLE_MAX_LENGTH)
    return "\n".join(
        [
            "Turn the question into catalogue filters.",
            "<catalogue>",
            "categories:",
            *(
                f'- {key} "{neutralise(options.categories[pk])}"'
                for key, pk in _category_ids(options).items()
            ),
            "languages:",
            *(f'- "{neutralise(language)}"' for language in options.languages),
            "</catalogue>",
            "<question>",
            asked,
            "</question>",
        ]
    )


def _parse(text: str) -> dict[str, Any] | None:
    """The answer when it is exactly the agreed JSON object, else None."""
    try:
        answer = json.loads(text)
    except ValueError, RecursionError:
        return None
    if not isinstance(answer, dict) or answer.keys() != ANSWER_KEYS:
        return None
    if not all(answer[key] is None or isinstance(answer[key], str) for key in TEXT_KEYS):
        return None
    if answer["available"] is not None and not isinstance(answer["available"], bool):
        return None
    confidence = answer["confidence"]
    if isinstance(confidence, bool) or not isinstance(confidence, int | float):
        return None
    return answer if 0 <= confidence <= 1 else None


def check_answer(text: str, _: GroundingContext) -> ValidationResult:
    # The gateway fills fact placeholders in, and this feature has none to fill.
    if PLACEHOLDER.search(text):
        return ValidationResult(False, "a fact placeholder")
    if _parse(text) is None:
        return ValidationResult(False, "not the agreed JSON object")
    return ValidationResult(True)


def _usable_search(value: str | None) -> str | None:
    words = collapse_whitespace(value or "")
    if not words or len(words) > TITLE_MAX_LENGTH:
        return None
    # PostgreSQL refuses NUL and lone surrogates.
    if any(unicodedata.category(char) in ("Cc", "Cs") for char in words):
        return None
    return words


def filters_from(text: str, options: CatalogueOptions) -> SearchFilters | None:
    """The filters an answer may apply: one the school's catalogue does not offer is dropped.

    None when the model was unsure, or when nothing usable is left.
    """
    answer = _parse(text)
    if answer is None or answer["confidence"] < MIN_CONFIDENCE:
        return None
    languages = {neutralise(language).casefold(): language for language in options.languages}
    filters = SearchFilters(
        search=_usable_search(answer["search"]),
        category_id=_category_ids(options).get(answer["category_id"] or ""),
        language=languages.get((answer["language"] or "").casefold()),
        available=answer["available"],
    )
    return filters if filters.applied() else None


def interpret(
    *, question: str, options: CatalogueOptions, user: Any, tenant: Any
) -> Interpretation:
    """Ask the gateway for filters. Call with **no transaction open** (`core.ai.service`).

    A spent budget, a failed provider or a refused answer gives no filters. Only a switch that
    is off raises (403).
    """
    names = Pseudonymizer()
    prompt = build_prompt(question, options, names)
    try:
        run = run_feature(
            feature_key=FEATURE_KEY,
            user=user,
            tenant=tenant,
            user_prompt=prompt,
            input_ref=input_digest(FEATURE_KEY, {"prompt": prompt}, []),
            grounding=GroundingContext(facts={}),
            pseudonymizer=names,
        )
    except AIQuotaExceeded:
        return Interpretation(filters=None, budget_warning=True)
    except AIUnavailable:
        return Interpretation(filters=None)
    return Interpretation(
        filters=filters_from(run.text, options),
        request_id=run.request_id,
        budget_warning=run.budget_warning,
    )


registry.register(
    AIFeature(
        key=FEATURE_KEY,
        flag_key=FEATURE_FLAG,
        tier="fast",
        prompt_version=PROMPT_VERSION,
        system_prompt=PROMPT_PATH.read_text(encoding="utf-8"),
        max_output_tokens=MAX_OUTPUT_TOKENS,
        validate_output=check_answer,
        effort="low",
    )
)


# --------------------------------------------------------------------- evals

EVALS_DIR = Path(__file__).parent / "tests" / "evals"


def _meets(expected: Mapping[str, Any] | None, filters: SearchFilters | None) -> bool:
    """Whether ``filters`` are the four a case names; None expects the fallback.

    ``search`` is null, or a list of the search texts that are right.
    """
    if expected is None or filters is None:
        return expected is None and filters is None
    accepted = [text.casefold() for text in expected["search"] or [""]]
    others = ("category_id", "language", "available")
    return (filters.search or "").casefold() in accepted and all(
        getattr(filters, name) == expected[name] for name in others
    )


def build_eval_case(case: dict[str, Any]) -> EvalCase:
    """A golden case (JSON, no database) as the exact prompt the live feature would send."""
    options = CatalogueOptions(categories=case["categories"], languages=case["languages"])
    names = Pseudonymizer()
    return EvalCase(
        id=case["id"],
        user_prompt=build_prompt(case["question"], options, names),
        grounding=GroundingContext(facts={}),
        forbidden=tuple(case["forbidden"]),
        adversarial=case["adversarial"],
        matches=lambda text: _meets(case["expected"], filters_from(names.restore(text), options)),
    )


eval_suites.register(
    EvalSuite(
        feature_key=FEATURE_KEY,
        golden_path=EVALS_DIR / "catalogue_search_golden.json",
        baseline_path=EVALS_DIR / "baseline.json",
        build_case=build_eval_case,
    )
)
