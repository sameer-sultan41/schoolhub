"""Running the report AI read in a question, as the person who asked."""

from __future__ import annotations

import datetime
import re
from collections.abc import Iterable
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Any

from apps.reporting_analytics.ai import MAX_SUGGESTIONS, Reading
from apps.reporting_analytics.catalog.engine import (
    ROW_LIMIT,
    ReportRun,
    parse_config,
    run_report,
)
from apps.reporting_analytics.catalog.periods import NoMatchingTerm
from core.api.exceptions import DomainRuleViolation
from core.reports.access import runnable

if TYPE_CHECKING:
    from core.rbac.models import User
    from core.reports.types import ReportDefinition
    from core.tenancy.models import Tenant


@dataclass(frozen=True)
class ResolvedReport:
    """A report and what `:run` takes for it. A None filter is for the person to fill in."""

    report_key: str
    filters: dict[str, str | None]
    period: dict[str, str] | None
    compare: str | None

    @property
    def config(self) -> dict[str, Any]:
        return {"filters": self.filters, "period": self.period, "compare": self.compare}

    def without(self, refused: set[str]) -> ResolvedReport:
        """Empty each part `parse_config` refused, by the name it gave."""
        return replace(
            self,
            filters={
                name: None if f"filters.{name}" in refused else value
                for name, value in self.filters.items()
            },
            period=None if "period" in refused else self.period,
            compare=None if "compare" in refused else self.compare,
        )


@dataclass(frozen=True)
class Answer:
    """``result`` is None when nothing ran; ``suggestions`` are for a question with no report."""

    resolved: ResolvedReport | None = None
    result: ReportRun | None = None
    suggestions: tuple[str, ...] = ()


def audit_details(resolved: ResolvedReport, result: ReportRun | None) -> dict[str, Any]:
    """The report and its filters, never the question. ``rows`` is None when nothing ran."""
    rows = None if result is None else len(result.rows)
    return {"report": resolved.report_key, **resolved.config, "rows": rows}


def _words(text: str) -> set[str]:
    return set(re.findall(r"\w{3,}", text.casefold()))


def suggest(
    question: str, reports: Iterable[ReportDefinition], *, named: Iterable[str] = ()
) -> tuple[str, ...]:
    """Up to three of ``reports``: those AI named, else those sharing words with the question.

    When none does, as for a question in Urdu, the first three of the catalog.
    """
    allowed = {report.key: _words(f"{report.key} {report.title}") for report in reports}
    chosen = [key for key in named if key in allowed]
    if not chosen:
        asked = _words(question)
        shared = {key: len(asked & words) for key, words in allowed.items()}
        ranked = sorted(allowed, key=lambda key: -shared[key])
        chosen = [key for key in ranked if shared[key]] or ranked
    return tuple(chosen[:MAX_SUGGESTIONS])


def _refused_fields(exc: DomainRuleViolation) -> set[str]:
    return set(exc.detail) if isinstance(exc.detail, dict) else set()


def _refused(definition: ReportDefinition, resolved: ResolvedReport, *, user: User) -> set[str]:
    """What `parse_config` refuses for ``user``. It stops at one bad part, so each goes alone."""
    bare = replace(definition, filters=(), period="none", compare_on=None)
    parts: tuple[tuple[ReportDefinition, dict[str, Any]], ...] = (
        (replace(bare, filters=definition.filters), {"filters": resolved.filters}),
        (replace(bare, period=definition.period), {"period": resolved.period}),
        (replace(bare, compare_on=definition.compare_on), {"compare": resolved.compare}),
    )
    refused: set[str] = set()
    for part, config in parts:
        try:
            parse_config(part, config, user=user, mode="view")
        except DomainRuleViolation as exc:
            refused |= _refused_fields(exc)
    return refused


def answer_question(
    question: str, reading: Reading | None, *, user: User, tenant: Tenant, on: datetime.date
) -> Answer:
    """Run what AI read, or say what is missing, or suggest reports. It never runs a guess.

    ``on`` is the date the model was given. Call with the tenant bound: access is checked again
    here, because it can change while the provider answers.
    """
    reports = {report.key: report for report in runnable(user, tenant.pk)}
    reading = reading or Reading()
    definition = reports.get(reading.report or "")
    if definition is None:
        return Answer(suggestions=suggest(question, reports.values(), named=reading.candidates))

    resolved = ResolvedReport(
        report_key=definition.key,
        filters=dict(reading.filters),
        period=None if reading.period is None else dict(reading.period),
        compare=reading.compare,
    )
    refused = _refused(definition, resolved, user=user)
    if refused or not reading.complete:
        return Answer(resolved=resolved.without(refused))
    try:
        run = run_report(
            definition=definition,
            user=user,
            tenant=tenant,
            config=parse_config(definition, resolved.config, user=user, mode="view"),
            on=on,
            mode="view",
            limit=ROW_LIMIT,
        )
    except NoMatchingTerm:
        return Answer(resolved=resolved.without({"period"}))
    except DomainRuleViolation as exc:
        return Answer(resolved=resolved.without(_refused_fields(exc)))
    return Answer(resolved=resolved, result=run)
