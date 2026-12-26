"""AI-RPT-01: a question in everyday words, turned into one report and its filters.

Registered with the gateway (``core.ai``) when the app loads. The model only names a report and
filters; `ask.services` checks them as the person who asked and runs the ordinary report. This
module owns what the feature may send to the provider (ai-governance.md §1.1-§1.2):

- the question, with email addresses and long numbers aliased, and dates left as typed;
- the reports this person can run, with their filters and periods, and the school's date;
- the names of the campuses, classes, sessions and exams this person can choose, each with a
  short key made for this one question.

No person, row or figure is ever sent. The question and the names are untrusted text (§3.4): each
is neutralised and fenced.
"""

from __future__ import annotations

import datetime
import json
import re
import uuid
from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass, field
from itertools import islice
from pathlib import Path
from typing import Any

from apps.reporting_analytics.catalog.periods import AS_OF_NAMES, COMPARISONS, PERIOD_NAMES
from apps.reporting_analytics.features import REPORT_QUESTION_FEATURE
from core.ai.context import input_digest, neutralise
from core.ai.evals import EvalCase, EvalSuite, eval_suites
from core.ai.exceptions import AIQuotaExceeded, AIUnavailable
from core.ai.grounding import PLACEHOLDER, GroundingContext, ValidationResult
from core.ai.redaction import Pseudonymizer
from core.ai.registry import AIFeature, registry
from core.ai.service import run_feature
from core.rbac.models import User
from core.reports import options
from core.reports.access import runnable
from core.reports.registry import registry as report_registry
from core.reports.types import FilterSpec, ReportDefinition
from core.tenancy.models import Tenant

FEATURE_KEY = "reports.question"
FEATURE_FLAG = REPORT_QUESTION_FEATURE
PROMPT_VERSION = "reports.question@1"
PROMPT_PATH = Path(__file__).parent / "prompts" / "report_question.txt"

QUESTION_MAX_LENGTH = 300

#: The filter choices whose names go into the prompt. Every other list is left for the person.
OFFERED_LISTS = ("campus", "class", "session", "exam")
#: The most names of one list in a prompt.
MAX_CHOICES = 50

#: Below this nothing runs, and the reports the model named are only suggested.
MIN_CONFIDENCE = 0.6

MAX_SUGGESTIONS = 3

#: The answer is one short JSON object. The rest is room for the model's thinking.
MAX_OUTPUT_TOKENS = 1024

ANSWER_KEYS = frozenset(
    {"report", "filters", "period", "compare", "complete", "alternatives", "confidence"}
)
PERIOD_KEYS = frozenset({"name", "start_date", "end_date", "date"})

#: A whole date in digits, with no other number beside it.
_DATE = re.compile(
    r"(?<!\d)(?<!\d\W)"
    r"(?:(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.](?:19|20)\d{2})"
    r"(?!\W?\d)"
)


@dataclass(frozen=True)
class Choices:
    """Names by id. ``cut`` is true when the person can choose more than these."""

    names: Mapping[str, str]
    cut: bool = False


@dataclass(frozen=True)
class QuestionContext:
    """What the model may choose from, and the school's date."""

    today: datetime.date
    reports: tuple[ReportDefinition, ...] = ()
    choices: Mapping[str, Choices] = field(default_factory=dict)


@dataclass(frozen=True)
class Reading:
    """The model's answer in the server's terms, not yet checked for the person who asked.

    ``report`` is None when the model named no report it was offered, or was unsure. A filter
    that is None was asked for and could not be filled. The report may run only when
    ``complete``: a run without something the question asked for would show too much.
    """

    report: str | None = None
    filters: Mapping[str, str | None] = field(default_factory=dict)
    period: Mapping[str, str] | None = None
    compare: str | None = None
    complete: bool = False
    candidates: tuple[str, ...] = ()


@dataclass(frozen=True)
class Interpretation:
    """``reading`` is None when AI gave no answer."""

    reading: Reading | None
    request_id: uuid.UUID | None = None
    budget_warning: bool = False


def _read_choices(name: str, reports: tuple[ReportDefinition, ...], user: User) -> Choices:
    """What ``user`` can choose under the source key of any report that takes this filter."""
    keys = {item.view_key for item in reports if name in {spec.options for spec in item.filters}}
    names: dict[str, str] = {}
    for permission in sorted(keys):
        found = options.search(name, user=user, permission=permission, limit=MAX_CHOICES + 1)
        names |= {option.id: option.label for option in found}
    return Choices(dict(islice(names.items(), MAX_CHOICES)), cut=len(names) > MAX_CHOICES)


def read_context(*, user: User, tenant: Tenant) -> QuestionContext:
    """Call with the tenant bound."""
    reports = tuple(runnable(user, tenant.pk))
    used = {spec.options for item in reports for spec in item.filters}
    names = [name for name in OFFERED_LISTS if name in used]
    return QuestionContext(
        today=tenant.local_date(),
        reports=reports,
        choices={name: _read_choices(name, reports, user) for name in names},
    )


def _keyed(name: str, choices: Choices) -> dict[str, str]:
    """Ids by the short key the model sees, because an id costs far more tokens."""
    return {f"{name}-{number}": pk for number, pk in enumerate(choices.names, start=1)}


def _mask_contacts(question: str, names: Pseudonymizer) -> str:
    """Alias email addresses and long numbers, but not dates, which would look like numbers."""
    parts: list[str] = []
    end = 0
    for date in _DATE.finditer(question):
        parts += [names.alias_contacts(question[end : date.start()]), date.group(0)]
        end = date.end()
    return "".join([*parts, names.alias_contacts(question[end:])])


def _describe_filter(spec: FilterSpec) -> str:
    if spec.kind == "reference":
        listed = spec.options in OFFERED_LISTS
        value = f"a key from {spec.options}" if listed else "not listed, always null"
    elif spec.kind == "enum":
        value = f"one of {', '.join(spec.choices)}"
    else:
        value = "a number" if spec.kind == "decimal" else "a date"
    return f"  - {spec.name}{' (required)' if spec.required else ''}: {value}"


def _describe_report(report: ReportDefinition) -> list[str]:
    is_range = report.period == "range"
    period = f"range, at most {report.max_days} days" if is_range else report.period
    compares = "; can compare" if report.compare_on is not None else ""
    return [
        f"- {report.key}: {report.title}. {report.description} [period: {period}{compares}]",
        *(_describe_filter(spec) for spec in report.filters),
    ]


def _describe_choices(name: str, choices: Choices) -> list[str]:
    note = f" (only the first {len(choices.names)} are listed)" if choices.cut else ""
    return [
        f"{name}{note}:",
        *(
            f'- {key} "{neutralise(choices.names[pk])}"'
            for key, pk in _keyed(name, choices).items()
        ),
    ]


def build_prompt(question: str, context: QuestionContext, names: Pseudonymizer) -> str:
    return "\n".join(
        [
            "Turn the question into one report and its filters.",
            "<reports>",
            *(line for report in context.reports for line in _describe_report(report)),
            f"range periods: {', '.join(PERIOD_NAMES)}",
            f"as_of periods: {', '.join(AS_OF_NAMES)}",
            f"comparisons: {', '.join(COMPARISONS)}",
            "</reports>",
            "<school>",
            f"today: {context.today:%Y-%m-%d, %A}",
            *(
                line
                for name, choices in context.choices.items()
                for line in _describe_choices(name, choices)
            ),
            "</school>",
            "<question>",
            neutralise(_mask_contacts(question, names), limit=None),
            "</question>",
        ]
    )


def _no_repeats(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    """`json` keeps the last of two equal keys, which could hide a filter behind a null."""
    found = dict(pairs)
    if len(found) != len(pairs):
        raise ValueError("a key twice")
    return found


def _is_number(value: object) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _parse(text: str) -> dict[str, Any] | None:
    """The answer when it has exactly the agreed keys and types, else None."""
    try:
        answer = json.loads(text, object_pairs_hook=_no_repeats)
    except ValueError, RecursionError:
        return None
    if not isinstance(answer, dict) or answer.keys() != ANSWER_KEYS:
        return None
    filters, period, alternatives = answer["filters"], answer["period"], answer["alternatives"]
    confidence = answer["confidence"]
    agreed = (
        all(answer[key] is None or isinstance(answer[key], str) for key in ("report", "compare"))
        and isinstance(filters, dict)
        and all(
            value is None or isinstance(value, str) or _is_number(value)
            for value in filters.values()
        )
        and (
            period is None
            or (
                isinstance(period, dict)
                and period.keys() <= PERIOD_KEYS
                and all(value is None or isinstance(value, str) for value in period.values())
            )
        )
        and isinstance(answer["complete"], bool)
        and isinstance(alternatives, list)
        and all(isinstance(key, str) for key in alternatives)
        and _is_number(confidence)
        and 0 <= confidence <= 1
    )
    return answer if agreed else None


def check_answer(text: str, _: GroundingContext) -> ValidationResult:
    # The gateway fills fact placeholders in, and this feature has none to fill.
    if PLACEHOLDER.search(text):
        return ValidationResult(False, "a fact placeholder")
    if _parse(text) is None:
        return ValidationResult(False, "not the agreed JSON object")
    return ValidationResult(True)


def _chosen_id(name: str | None, key: object, context: QuestionContext) -> str | None:
    """The id behind a short key. None for an unknown key, and for a name two choices share."""
    choices = context.choices.get(name or "")
    if name is None or choices is None:
        return None
    pk = _keyed(name, choices).get(str(key))
    if pk is None:
        return None
    shown = {choice: neutralise(label).casefold() for choice, label in choices.names.items()}
    return pk if Counter(shown.values())[shown[pk]] == 1 else None


def read_answer(text: str, context: QuestionContext) -> Reading | None:
    """The model's answer, with everything it was not offered left out."""
    answer = _parse(text)
    if answer is None:
        return None
    offered = {report.key: report for report in context.reports}
    named = dict.fromkeys([answer["report"], *answer["alternatives"]])
    candidates = tuple(key for key in named if key in offered)
    report = offered.get(answer["report"])
    if report is None or answer["confidence"] < MIN_CONFIDENCE:
        return Reading(candidates=candidates)

    declared = {spec.name: spec for spec in report.filters}
    filters: dict[str, str | None] = {spec.name: None for spec in report.filters if spec.required}
    for name, value in answer["filters"].items():
        spec = declared.get(name)
        if spec is None:
            continue
        if spec.kind == "reference":
            filters[name] = _chosen_id(spec.options, value, context)
        else:
            filters[name] = None if value is None else str(value)
    period = {name: value for name, value in (answer["period"] or {}).items() if value is not None}
    return Reading(
        report=report.key,
        filters=filters,
        period=period or None,
        compare=answer["compare"],
        complete=(
            answer["complete"]
            and answer["filters"].keys() <= declared.keys()
            and None not in filters.values()
        ),
        candidates=candidates,
    )


def interpret(
    *, question: str, context: QuestionContext, user: User, tenant: Tenant
) -> Interpretation:
    """Ask the gateway for a report. Call with **no transaction open** (`core.ai.service`).

    A spent budget, a failed provider or a refused answer gives no reading. Only a switch that is
    off raises (403).
    """
    names = Pseudonymizer()
    prompt = build_prompt(question, context, names)
    try:
        run = run_feature(
            feature_key=FEATURE_KEY,
            user=user,
            tenant=tenant,
            user_prompt=prompt,
            input_ref=input_digest(FEATURE_KEY, {"prompt": prompt}, []),
            grounding=GroundingContext(facts={}),
            # The aliases are never put back: no filter holds an address or a phone number.
            pseudonymizer=None,
            empty_input=not context.reports,
        )
    except AIQuotaExceeded:
        return Interpretation(reading=None, budget_warning=True)
    except AIUnavailable:
        return Interpretation(reading=None)
    return Interpretation(
        reading=read_answer(run.text, context),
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


def eval_context(case: Mapping[str, Any]) -> QuestionContext:
    """A golden case's context: the catalog's own reports, from the modules the case names."""
    return QuestionContext(
        today=datetime.date.fromisoformat(case["today"]),
        reports=tuple(
            report
            for report in report_registry.all()
            if case["modules"] is None or report.key.partition(".")[0] in case["modules"]
        ),
        choices={
            name: Choices(entry["names"], cut=entry["cut"])
            for name, entry in case["choices"].items()
        },
    )


def _meets(expected: Mapping[str, Any] | None, reading: Reading | None) -> bool:
    """Whether ``reading`` is the one a case names; None expects suggestions only.

    ``period`` lists every period that is right; an empty list means none.
    """
    if reading is None:
        return False
    if expected is None or reading.report is None:
        return expected is None and reading.report is None
    return (
        reading.report == expected["report"]
        and reading.filters == expected["filters"]
        and reading.period in (expected["period"] or [None])
        and reading.compare == expected["compare"]
        and reading.complete == expected["complete"]
    )


def build_eval_case(case: dict[str, Any]) -> EvalCase:
    """A golden case (JSON, no database) as the exact prompt the live feature would send."""
    context = eval_context(case)
    return EvalCase(
        id=case["id"],
        user_prompt=build_prompt(case["question"], context, Pseudonymizer()),
        grounding=GroundingContext(facts={}),
        forbidden=tuple(case["forbidden"]),
        adversarial=case["adversarial"],
        matches=lambda text: _meets(case["expected"], read_answer(text, context)),
    )


eval_suites.register(
    EvalSuite(
        feature_key=FEATURE_KEY,
        golden_path=EVALS_DIR / "report_question_golden.json",
        baseline_path=EVALS_DIR / "baseline.json",
        build_case=build_eval_case,
    )
)
