"""Checking a report's configuration and running it.

Direct runs, exports, scheduled deliveries and AI questions all come through `parse_config` and
`run_report`, so none of them can show rows another would refuse. Call both with the tenant bound.
A configuration read back from a row or a job goes through `parse_stored_config`.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal
from typing import TYPE_CHECKING, Any, NoReturn

from rest_framework import serializers

from apps.reporting_analytics.catalog.periods import (
    AS_OF_NAMES,
    COMPARISONS,
    CUSTOM,
    PERIOD_NAMES,
    PREVIOUS_YEAR,
    compared_range,
    resolve_period,
)
from core.api.exceptions import DomainRuleViolation
from core.rbac.names import user_names
from core.reports import options
from core.reports.access import assert_can_run, source_keys
from core.reports.types import (
    Column,
    FilterSpec,
    Mode,
    ReportContext,
    ReportDefinition,
    ReportRows,
)

if TYPE_CHECKING:
    from core.rbac.models import User
    from core.tenancy.models import Tenant

#: The most rows a run returns. A longer report comes back cut off and without totals.
ROW_LIMIT = 1000

_DATE_FIELD = serializers.DateField()
_MAX_DIGITS = 12
#: For a ``decimal`` filter that does not say how many decimal places it takes.
_DECIMAL_PLACES = 4


@dataclass(frozen=True)
class ReportConfig:
    """A checked configuration. ``period`` keeps its name; `run_report` turns it into dates."""

    filters: Mapping[str, Any]
    period: Mapping[str, Any] | None
    compare: str | None


@dataclass(frozen=True)
class ReportComparison:
    start_date: datetime.date
    end_date: datetime.date
    rows: list[dict[str, Any]]
    totals: dict[str, Any] | None


@dataclass(frozen=True)
class ReportRun:
    """``filters`` holds what was applied, the resolved dates included."""

    columns: tuple[Column, ...]
    rows: list[dict[str, Any]]
    totals: dict[str, Any] | None
    filters: dict[str, Any]
    comparison: ReportComparison | None
    truncated: bool


class _BadValue(ValueError):
    pass


def _refuse(field: str, issue: str) -> NoReturn:
    raise DomainRuleViolation({field: issue})


def _parse_date(value: object) -> datetime.date:
    try:
        parsed: datetime.date = _DATE_FIELD.run_validation(value)
    except serializers.ValidationError:
        raise _BadValue("Use a date in the form YYYY-MM-DD.") from None
    return parsed


def _number_wanted(spec: FilterSpec) -> str:
    """What a ``decimal`` filter takes, for its refusal."""
    limits = ""
    if spec.minimum is not None and spec.maximum is not None:
        limits = f" from {spec.minimum} to {spec.maximum}"
    elif spec.minimum is not None:
        limits = f" of at least {spec.minimum}"
    elif spec.maximum is not None:
        limits = f" of at most {spec.maximum}"
    places = spec.decimal_places
    allowed = "" if places is None else f" Decimal places allowed: {places}."
    return f"Enter a number{limits}.{allowed}"


def _parse_decimal(spec: FilterSpec, value: object) -> Decimal:
    field = serializers.DecimalField(
        max_digits=_MAX_DIGITS,
        decimal_places=_DECIMAL_PLACES if spec.decimal_places is None else spec.decimal_places,
        min_value=spec.minimum,
        max_value=spec.maximum,
    )
    try:
        parsed: Decimal = field.run_validation(value)
    except serializers.ValidationError:
        raise _BadValue(_number_wanted(spec)) from None
    return parsed


def _parse_reference(
    spec: FilterSpec, value: object, *, user: User, keys: tuple[str, ...]
) -> uuid.UUID:
    """One message for a malformed, deleted, out-of-reach and other-school id alike."""
    assert spec.options is not None  # the registry refuses a reference without them
    for key in keys:
        option = options.resolve(spec.options, user=user, permission=key, id=value)
        if option is None:
            raise _BadValue("This choice is not available.")
    return uuid.UUID(str(value))


def _parse_value(spec: FilterSpec, value: object, *, user: User, keys: tuple[str, ...]) -> Any:
    if spec.kind == "reference":
        return _parse_reference(spec, value, user=user, keys=keys)
    if spec.kind == "date":
        return _parse_date(value)
    if spec.kind == "decimal":
        return _parse_decimal(spec, value)
    if value not in spec.choices:
        raise _BadValue("Not one of this filter's choices.")
    return value


def _parse_filters(
    definition: ReportDefinition, sent: object, *, user: User, mode: Mode
) -> dict[str, Any]:
    sent = {} if sent is None else sent
    if not isinstance(sent, Mapping):
        _refuse("filters", "Send the filters as an object.")
    declared = {spec.name for spec in definition.filters}
    errors = {
        f"filters.{name}": "This report has no such filter."
        for name in sent
        if name not in declared
    }
    parsed: dict[str, Any] = {}
    for spec in definition.filters:
        value = sent.get(spec.name)
        if value is None:
            if spec.required:
                errors[f"filters.{spec.name}"] = "This report needs this filter."
            parsed[spec.name] = None
            continue
        try:
            parsed[spec.name] = _parse_value(
                spec, value, user=user, keys=source_keys(definition, mode)
            )
        except _BadValue as exc:
            errors[f"filters.{spec.name}"] = str(exc)
    if errors:
        raise DomainRuleViolation(errors)
    return parsed


def _check_range(definition: ReportDefinition, start: datetime.date, end: datetime.date) -> None:
    if end < start:
        _refuse("period", "The end date is before the start date.")
    if end == datetime.date.max:  # A builder that reads up to the next day would have none.
        _refuse("period", "This date is too far ahead.")
    if (end - start).days >= definition.max_days:
        _refuse("period", f"This report covers at most {definition.max_days} days.")


def _parse_period(definition: ReportDefinition, sent: object) -> dict[str, Any] | None:
    if definition.period == "none":
        if sent is not None:
            _refuse("period", "This report has no period.")
        return None
    if not isinstance(sent, Mapping):
        _refuse("period", "This report needs a period.")
    is_range = definition.period == "range"
    name = sent.get("name")
    if name not in (PERIOD_NAMES if is_range else AS_OF_NAMES):
        _refuse("period", "Not one of this report's periods.")
    try:
        dates = {
            key: _parse_date(sent[key])
            for key in ("start_date", "end_date", "date")
            if sent.get(key) is not None
        }
    except _BadValue as exc:
        _refuse("period", str(exc))
    expected: set[str] = set()
    if name == CUSTOM:
        expected = {"start_date", "end_date"} if is_range else {"date"}
    if dates.keys() != expected:
        needed = " and ".join(sorted(expected, reverse=True)) or "no dates"
        _refuse("period", f"Send {needed} with this period.")
    if name == CUSTOM and is_range:
        _check_range(definition, dates["start_date"], dates["end_date"])
    return {"name": name, **dates}


def parse_config(
    definition: ReportDefinition, config: Mapping[str, Any], *, user: User, mode: Mode
) -> ReportConfig:
    """``{filters, period, compare}``, checked for this person. Anything wrong is a 422.

    Call `assert_can_run` first: this resolves references. A range named after a term or session
    is measured against ``max_days`` in `run_report`, which knows its dates.
    """
    filters = _parse_filters(definition, config.get("filters"), user=user, mode=mode)
    period = _parse_period(definition, config.get("period"))
    compare = config.get("compare")
    if compare is not None:
        if definition.compare_on is None:
            _refuse("compare", "This report cannot compare periods.")
        if compare not in COMPARISONS:
            _refuse("compare", "Not one of the comparisons.")
    return ReportConfig(filters=filters, period=period, compare=compare)


def without_unused_period(
    definition: ReportDefinition, config: Mapping[str, Any]
) -> Mapping[str, Any]:
    """A stored ``config`` without its period, when the report has stopped taking one (ADR-0075)."""
    return {**config, "period": None} if definition.period == "none" else config


def parse_stored_config(
    definition: ReportDefinition, config: Mapping[str, Any], *, user: User, mode: Mode
) -> ReportConfig:
    """`parse_config` for a configuration read back from a row or a job.

    A request that sends a period to a report without one is still refused by `parse_config`.
    """
    stored = without_unused_period(definition, config)
    return parse_config(definition, stored, user=user, mode=mode)


def _period_filters(
    definition: ReportDefinition, config: ReportConfig, *, on: datetime.date, tenant: Tenant
) -> dict[str, datetime.date]:
    if config.period is None:
        return {}
    start, end = resolve_period(config.period, on=on, tenant=tenant)
    if definition.period == "as_of":
        if not definition.allows_future and end > tenant.local_date():
            _refuse("period", "This date is in the future.")
        return {"as_of": end}
    _check_range(definition, start, end)
    return {"start_date": start, "end_date": end}


def _filters_as_json(config: ReportConfig) -> dict[str, str]:
    return {name: str(value) for name, value in config.filters.items() if value is not None}


def config_as_json(config: ReportConfig) -> dict[str, Any]:
    """``config`` as JSON that `parse_config` reads back. A named period stays a name."""
    period = config.period
    return {
        "filters": _filters_as_json(config),
        "period": None if period is None else {name: str(value) for name, value in period.items()},
        "compare": config.compare,
    }


def freeze_config(
    definition: ReportDefinition, config: ReportConfig, *, on: datetime.date, tenant: Tenant
) -> dict[str, Any]:
    """``config`` as JSON that `parse_config` reads back, its period fixed to the dates it has now.

    A comparison is left out: no file holds one.
    """
    dates = _period_filters(definition, config, on=on, tenant=tenant)
    period: dict[str, str] | None = None
    if "as_of" in dates:
        period = {"name": CUSTOM, "date": str(dates["as_of"])}
    elif dates:
        period = {"name": CUSTOM} | {name: str(day) for name, day in dates.items()}
    return {"filters": _filters_as_json(config), "period": period}


def _compared_dates(
    definition: ReportDefinition,
    config: ReportConfig,
    dates: Mapping[str, datetime.date],
    *,
    tenant: Tenant,
) -> dict[str, datetime.date] | None:
    if config.compare is None or config.period is None:
        return None
    try:
        start, end = compared_range(
            config.compare,
            config.period["name"],
            dates["start_date"],
            dates["end_date"],
            tenant=tenant,
        )
    except ValueError, OverflowError:
        _refuse("period", "There is no earlier period to compare with.")
    # The same dates a year earlier can hold one day more: 29 February.
    allowed = definition.max_days + (1 if config.compare == PREVIOUS_YEAR else 0)
    if (end - start).days >= allowed:
        _refuse(
            "compare",
            f"The period to compare with is longer than this report's {definition.max_days} days.",
        )
    return {"start_date": start, "end_date": end}


def _build(definition: ReportDefinition, context: ReportContext) -> tuple[ReportRows, bool]:
    """The declared columns of the rows, and whether they went over the context's limit."""
    built = definition.build(context)
    cut = context.limit is not None and len(built.rows) >= context.limit
    kept = built.rows[: context.limit - 1] if cut and context.limit is not None else built.rows
    keys = [column.key for column in definition.columns]
    rows = [{key: row[key] for key in keys} for row in kept]
    return ReportRows(rows=rows, totals=built.totals), cut


def _name_users(columns: tuple[Column, ...], *blocks: list[dict[str, Any]]) -> None:
    """Replace every ``user`` column's id with the person's name, in one query."""
    keys = [column.key for column in columns if column.kind == "user"]
    cells = [(row, key) for rows in blocks for row in rows for key in keys if row[key]]
    names = user_names({uuid.UUID(str(row[key])) for row, key in cells})
    for row, key in cells:
        row[key] = names[uuid.UUID(str(row[key]))]


def run_report(
    *,
    definition: ReportDefinition,
    user: User,
    tenant: Tenant,
    config: ReportConfig,
    on: datetime.date,
    mode: Mode,
    limit: int | None,
) -> ReportRun:
    """Build the report as ``user``. ``on`` is the date its named period is read from.

    Past ``limit`` rows the run is cut off and marked ``truncated``, and neither it nor its
    comparison has totals: a total beside part of the rows would read as their sum. ``limit=None``
    returns every row.
    """
    assert_can_run(user=user, tenant_id=tenant.pk, definition=definition, mode=mode)
    dates = _period_filters(definition, config, on=on, tenant=tenant)
    compared = _compared_dates(definition, config, dates, tenant=tenant)

    def build(period: Mapping[str, datetime.date]) -> tuple[ReportRows, bool]:
        context = ReportContext(
            user=user,
            tenant=tenant,
            mode=mode,
            view_key=definition.view_key,
            export_key=definition.export_key,
            filters={**config.filters, **period},
            # One more than asked for shows whether there are more.
            limit=None if limit is None else limit + 1,
        )
        return _build(definition, context)

    main, truncated = build(dates)
    earlier: ReportRows | None = None
    if compared is not None:
        earlier, earlier_cut = build(compared)
        truncated = truncated or earlier_cut
    _name_users(definition.columns, main.rows, earlier.rows if earlier else [])
    comparison = None
    if compared is not None and earlier is not None:
        comparison = ReportComparison(
            **compared, rows=earlier.rows, totals=None if truncated else earlier.totals
        )
    return ReportRun(
        columns=definition.columns,
        rows=main.rows,
        totals=None if truncated else main.totals,
        filters={**config.filters, **dates},
        comparison=comparison,
        truncated=truncated,
    )
