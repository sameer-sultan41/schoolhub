"""The report registry: code, not data, filled from each app's ``report_catalog.py``."""

from __future__ import annotations

import re

from core.exports import tabular
from core.reports.types import PERIOD_FILTERS, Column, ReportDefinition

#: ``<module>.<report>``. The dot keeps catalog keys apart from the older `/reports/<name>` routes.
KEY_PATTERN = r"[a-z-]+\.[a-z-]+"


def _has_repeats(names: list[str]) -> bool:
    return len(set(names)) != len(names)


def _problem(definition: ReportDefinition) -> str | None:
    """The first thing in a declaration that could not work, or None."""
    if not re.fullmatch(KEY_PATTERN, definition.key):
        return "its key is not <module>.<report> in lower-case letters and hyphens"
    columns = [column.key for column in definition.columns]
    names = [spec.name for spec in definition.filters]
    if not columns or _has_repeats(columns):
        return "it has no columns, or one twice"
    if _has_repeats(names) or PERIOD_FILTERS & set(names):
        return "a filter is declared twice, or uses a period's name"
    for spec in definition.filters:
        if spec.kind == "reference" and not spec.options:
            return f"the reference filter {spec.name!r} names no options"
        if spec.kind == "enum" and not spec.choices:
            return f"the enum filter {spec.name!r} has no choices"
        limits = (spec.minimum, spec.maximum, spec.decimal_places)
        if spec.kind != "decimal" and limits != (None, None, None):
            return f"the filter {spec.name!r} has a number's limits and is not a decimal"
        if spec.minimum is not None and spec.maximum is not None and spec.minimum > spec.maximum:
            return f"the filter {spec.name!r} has a minimum above its maximum"
    if not definition.formats or not set(definition.formats) <= tabular.FORMATS.keys():
        return "it has no export format, or an unknown one"
    chart = definition.chart
    if chart is not None and not {chart.x, *chart.series} <= set(columns):
        return "its chart uses a column it does not have"
    if not definition.allows_future and definition.period != "as_of":
        return "only a report as of a date can refuse a future one"
    if definition.compare_on is not None:
        if definition.compare_on not in columns:
            return "compare_on is not one of its columns"
        if Column(definition.compare_on, "user") in definition.columns:
            return "compare_on is a user column, and two people can share a name"
        if definition.period != "range":
            return "only a report over a date range can compare periods"
    return None


class ReportRegistry:
    def __init__(self) -> None:
        self._definitions: dict[str, ReportDefinition] = {}

    def register(self, definition: ReportDefinition) -> ReportDefinition:
        if definition.key in self._definitions:
            raise ValueError(f"Duplicate report {definition.key!r}")
        problem = _problem(definition)
        if problem is not None:
            raise ValueError(f"Report {definition.key!r}: {problem}")
        self._definitions[definition.key] = definition
        return definition

    def get(self, key: str) -> ReportDefinition:
        try:
            return self._definitions[key]
        except KeyError:
            raise LookupError(f"No report {key!r} is registered") from None

    def all(self) -> list[ReportDefinition]:
        return sorted(self._definitions.values(), key=lambda definition: definition.key)

    def keys(self) -> list[str]:
        return sorted(self._definitions)

    def column_keys(self) -> list[str]:
        """Every column key any report uses, once each."""
        return sorted({column.key for item in self.all() for column in item.columns})


registry = ReportRegistry()


def load_module_reports() -> None:
    """Import every installed app's ``report_catalog`` so its reports and options register."""
    from django.apps import apps
    from django.utils.module_loading import module_has_submodule

    for config in apps.get_app_configs():
        if module_has_submodule(config.module, "report_catalog"):
            __import__(f"{config.name}.report_catalog")
