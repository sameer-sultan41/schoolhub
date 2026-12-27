"""What a module declares for each of its reports, and what its builder is given."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from decimal import Decimal
from typing import TYPE_CHECKING, Any, Literal, get_args

from core.exports import tabular

if TYPE_CHECKING:
    from core.rbac.models import User
    from core.tenancy.models import Tenant

type Mode = Literal["view", "export"]

ColumnKind = Literal[
    "text", "date", "datetime", "integer", "decimal", "money", "percent", "boolean", "enum", "user"
]
FilterKind = Literal["reference", "enum", "date", "decimal"]
PeriodKind = Literal["range", "as_of", "none"]
ChartKind = Literal["bar", "line"]

# The same values for serializers and the OpenAPI enum names.
COLUMN_KINDS: tuple[str, ...] = get_args(ColumnKind)
FILTER_KINDS: tuple[str, ...] = get_args(FilterKind)
PERIOD_KINDS: tuple[str, ...] = get_args(PeriodKind)
CHART_KINDS: tuple[str, ...] = get_args(ChartKind)

#: Names the engine puts in `ReportContext.filters` for the period.
PERIOD_FILTERS = frozenset({"start_date", "end_date", "as_of"})


@dataclass(frozen=True)
class Column:
    """``user`` holds a `users(id)`; the engine turns it into the person's name.

    ``percent`` is out of 100.
    """

    key: str
    kind: ColumnKind


@dataclass(frozen=True)
class FilterSpec:
    """``options`` names a provider in `core.reports.options`, for a ``reference``.

    The last three are for a ``decimal``; both limits are themselves allowed values.
    """

    name: str
    kind: FilterKind
    required: bool = False
    choices: tuple[str, ...] = ()
    options: str | None = None
    minimum: Decimal | None = None
    maximum: Decimal | None = None
    decimal_places: int | None = None


@dataclass(frozen=True)
class ChartSpec:
    kind: ChartKind
    x: str
    series: tuple[str, ...]


@dataclass(frozen=True)
class ReportContext:
    """One build of a report.

    ``filters`` is parsed: a reference is a UUID, and every declared filter is present, None
    when it was not sent. It also holds the period: ``start_date`` and ``end_date``, or ``as_of``.
    The builder scopes its rows by ``view_key`` or ``export_key``, as its own module does.
    """

    user: User
    tenant: Tenant
    mode: Mode
    view_key: str
    export_key: str
    filters: Mapping[str, Any]
    limit: int | None

    @property
    def scope_key(self) -> str:
        """The key most modules scope by: the export key for an export, else the view key."""
        return self.export_key if self.mode == "export" else self.view_key


@dataclass(frozen=True)
class ReportRows:
    rows: list[dict[str, Any]]
    totals: dict[str, Any] | None = None


@dataclass(frozen=True, kw_only=True)
class ReportDefinition:
    """One report. ``compare_on`` is the column that pairs the rows of two compared periods.

    ``allows_future`` False makes the engine refuse an ``as_of`` after the school's today.
    """

    key: str
    title: str
    description: str
    features: tuple[str, ...]
    view_key: str
    export_key: str
    also_keys: tuple[str, ...] = ()
    filters: tuple[FilterSpec, ...]
    period: PeriodKind
    max_days: int = 366
    allows_future: bool = True
    columns: tuple[Column, ...]
    formats: tuple[str, ...] = tuple(tabular.FORMATS)
    chart: ChartSpec | None = None
    compare_on: str | None = None
    build: Callable[[ReportContext], ReportRows]
