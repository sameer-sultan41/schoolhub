"""One suite that holds a module's catalog reports to its own endpoint and export (ADR-0053)."""

from __future__ import annotations

import datetime
import json
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field, replace
from decimal import Decimal
from functools import partial
from typing import TYPE_CHECKING, Any
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response
from rest_framework.test import APIClient

from apps.reporting_analytics.catalog.periods import resolve_period
from apps.school_organization.models import Campus
from apps.school_organization.tests.factories import UserFactory, authenticate, grant
from core.exports import tabular
from core.files.storage import NullPresigner
from core.jobs.tests.base import run_on_commit
from core.rbac.models import RecordScope, User
from core.reports.registry import registry
from core.reports.tiles import TileContext, TileDefinition, TileValue, tiles
from core.reports.types import ColumnKind, Mode, ReportContext, ReportDefinition
from core.tenancy.context import tenant_context

type Rows = list[dict[str, Any]]
type Totals = dict[str, Any] | None

#: What reads a value of each kind that JSON shows as text.
PARSERS: Mapping[ColumnKind, Callable[[str], object]] = {
    "date": datetime.date.fromisoformat,
    "datetime": datetime.datetime.fromisoformat,
    "decimal": Decimal,
    "money": Decimal,
    "percent": Decimal,
    "user": uuid.UUID,
}


def _parses(parse: Callable[[str], object], value: str) -> bool:
    try:
        parse(value)
    except ArithmeticError, ValueError:
        return False
    return True


def fits(kind: ColumnKind, value: Any) -> bool:
    """Whether a column of ``kind`` may hold ``value``, as JSON shows it; null always may."""
    if value is None:
        return True
    if kind == "integer":
        # Not isinstance: a bool is an int too.
        return type(value) is int
    if kind == "boolean":
        return isinstance(value, bool)
    if kind in PARSERS:
        return _parses(PARSERS[kind], str(value))
    # An id in a text column would reach the reader as it is: only ``user`` becomes a name.
    return isinstance(value, str) and not _parses(uuid.UUID, value)


@dataclass(frozen=True)
class ParityCase:
    """One report. ``filters`` is what the engine would give its builder, period included.

    ``choices`` has a value for every filter the report declares, each keeping some of the rows
    but not all. ``left_out`` names the source's fields that are deliberately not columns.
    """

    key: str
    filters: Mapping[str, Any] = field(default_factory=dict)
    choices: Mapping[str, Any] = field(default_factory=dict)
    left_out: frozenset[str] = frozenset()


@dataclass(frozen=True)
class TileCase:
    """One home-page tile. ``total`` works out its figures from the report's rows and totals.

    ``instead`` names another report to compare with, for a tile whose own report does not show
    the figure. A figure ``total`` leaves out is not compared.
    """

    key: str
    total: Callable[[Rows, Totals], Mapping[str, Any]]
    instead: ParityCase | None = None


class CatalogParityTests:
    """Mix in before the module's `APITestCase`, which sets ``tenant`` and turns the module on.

    The test case creates rows for every case, some of them in the campus ``here`` and some not.
    It has the methods declared under ``TYPE_CHECKING``, its own or a base class's. The two after
    them are optional, and only the test class itself can override them.
    """

    # Not defined at run time: this class comes first, so they would hide a base class's.
    if TYPE_CHECKING:
        here: Campus

        def parity_cases(self) -> list[ParityCase]: ...

        def source_rows(self, client: APIClient, case: ParityCase) -> Rows:
            """Every row the module's own endpoint answers ``client`` for the case."""

        def request_source_export(self, client: APIClient, case: ParityCase) -> Response:
            """The 202 of the module's own export for the case."""

        def add_rows(self) -> None:
            """Add rows to, or change the figures of, every report. Called more than once."""

    def source_totals(self, client: APIClient, case: ParityCase) -> Totals:
        """The endpoint's totals under the catalog's names; None for a report without any."""
        return None

    def as_wire_rows(self, case: ParityCase, rows: Rows) -> Rows:
        """The rows of the module's export file, named and formatted as its endpoint does."""
        return rows

    def tile_cases(self) -> list[TileCase]:
        """One for each tile the module registers. Its figures must differ between campuses."""
        return []

    # -- helpers -----------------------------------------------------------------------------

    def _reader(
        self, case: ParityCase, *everywhere: str, here: str | None = None
    ) -> tuple[User, APIClient]:
        """Someone holding ``everywhere`` for the whole school and ``here`` for one campus.

        They hold the report's ``also_keys`` for the whole school too.
        """
        user = UserFactory(tenant=self.tenant)
        whole_school = (*everywhere, *registry.get(case.key).also_keys)
        if whole_school:
            grant(user, *whole_school)
        if here is not None:
            grant(user, here, scope=RecordScope.CAMPUS, scope_ref=self.here.pk)
        client = APIClient()
        authenticate(client, user)
        return user, client

    def _build(
        self, user: User, case: ParityCase, *, mode: Mode = "view", limit: int | None = None
    ) -> Rows:
        return self._build_with_totals(user, case, mode=mode, limit=limit)[0]

    def _build_with_totals(
        self, user: User, case: ParityCase, *, mode: Mode = "view", limit: int | None = None
    ) -> tuple[Rows, Totals]:
        definition = registry.get(case.key)
        unset = {spec.name: None for spec in definition.filters}
        with tenant_context(self.tenant.pk):
            built = definition.build(
                ReportContext(
                    user=user,
                    tenant=self.tenant,
                    mode=mode,
                    view_key=definition.view_key,
                    export_key=definition.export_key,
                    filters={**unset, **case.filters},
                    limit=limit,
                )
            )
        return self._columns(definition, built.rows), self._as_json(built.totals)

    def _as_json(self, value: Any) -> Any:
        # DRF renders None as an empty body, not as `null`.
        return None if value is None else json.loads(JSONRenderer().render(value))

    def _columns(self, definition: ReportDefinition, rows: Rows) -> Rows:
        """The report's columns of each row, as JSON shows them."""
        plain = self._as_json(list(rows))
        return [{column.key: row[column.key] for column in definition.columns} for row in plain]

    def _source(self, client: APIClient, case: ParityCase) -> Rows:
        return self._columns(registry.get(case.key), self.source_rows(client, case))

    def _exported(self, send: Callable[[], Response]) -> Rows:
        """The rows the module's export job wrote to its file."""
        presigner = mock.Mock(spec=NullPresigner)
        with (
            mock.patch("core.files.services.get_presigner", return_value=presigner),
            mock.patch("core.exports.tabular.render", wraps=tabular.render) as render,
        ):
            response = run_on_commit(self, send)
        self.assertEqual(response.status_code, 202, response.content)
        render.assert_called_once()
        return render.call_args.args[0]

    # -- tests -------------------------------------------------------------------------------

    def test_rows_match_source_endpoint_for_all_scope(self) -> None:
        for case in self.parity_cases():
            with self.subTest(case.key):
                user, client = self._reader(case, registry.get(case.key).view_key)
                shown = self._source(client, case)
                rows, totals = self._build_with_totals(user, case)

                self.assertTrue(shown)
                self.assertEqual(rows, shown)
                self.assertEqual(totals, self.source_totals(client, case))

    def test_rows_match_source_endpoint_for_campus_scope(self) -> None:
        for case in self.parity_cases():
            with self.subTest(case.key):
                view_key = registry.get(case.key).view_key
                user, client = self._reader(case, here=view_key)
                shown = self._source(client, case)
                rows, totals = self._build_with_totals(user, case)

                self.assertEqual(rows, shown)
                self.assertEqual(totals, self.source_totals(client, case))
                # Otherwise a builder that ignores the scope would pass.
                everyone, _ = self._reader(case, view_key)
                all_rows, all_totals = self._build_with_totals(everyone, case)
                self.assertNotEqual(all_rows, shown)
                if totals is not None:
                    self.assertNotEqual(all_totals, totals)

    def test_each_filter_narrows_as_the_source_does(self) -> None:
        for case in self.parity_cases():
            definition = registry.get(case.key)
            user, client = self._reader(case, definition.view_key)
            self.assertEqual(set(case.choices), {spec.name for spec in definition.filters})
            unfiltered = self._build(user, case)
            for name, value in case.choices.items():
                with self.subTest(case.key, filter=name):
                    narrowed = replace(case, filters={**case.filters, name: value})
                    shown = self._source(client, narrowed)

                    self.assertTrue(shown)
                    self.assertNotEqual(shown, unfiltered)
                    self.assertEqual(self._build(user, narrowed), shown)

    def test_export_rows_match_source_export(self) -> None:
        for case in self.parity_cases():
            definition = registry.get(case.key)
            keys = (definition.view_key, definition.export_key)
            for narrow, wide in (keys, keys[::-1]):
                with self.subTest(case.key, campus_only=narrow):
                    user, client = self._reader(case, wide, here=narrow)
                    written = self._exported(partial(self.request_source_export, client, case))

                    self.assertEqual(
                        self._build(user, case, mode="export"),
                        self._columns(definition, self.as_wire_rows(case, written)),
                    )

    def test_declared_columns_match_row_keys(self) -> None:
        for case in self.parity_cases():
            with self.subTest(case.key):
                definition = registry.get(case.key)
                user, client = self._reader(case, definition.view_key)
                columns = {column.key for column in definition.columns}

                for row in self.source_rows(client, case):
                    self.assertEqual(set(row), columns | case.left_out)
                self.assertEqual(columns & case.left_out, set())

                for row in self._build(user, case):
                    for column in definition.columns:
                        value = row[column.key]
                        self.assertTrue(
                            fits(column.kind, value), f"{column.key}: {value!r} is no {column.kind}"
                        )

    def test_builder_stops_at_the_limit(self) -> None:
        for case in self.parity_cases():
            with self.subTest(case.key):
                user, _ = self._reader(case, registry.get(case.key).view_key)

                self.assertEqual(self._build(user, case, limit=1), self._build(user, case)[:1])

    def _figures(self, user: User, tile: TileDefinition) -> TileValue:
        with tenant_context(self.tenant.pk):
            return tile.value(TileContext(user=user, tenant=self.tenant, view_key=tile.view_key))

    def _report_of(self, tile: TileDefinition) -> ParityCase:
        """The tile's report over the period the tile opens it with."""
        kind = registry.get(tile.report_key).period
        if kind == "none":
            return ParityCase(tile.report_key)
        start, end = resolve_period(
            {"name": tile.report_period}, on=self.tenant.local_date(), tenant=self.tenant
        )
        dates = {"as_of": end} if kind == "as_of" else {"start_date": start, "end_date": end}
        return ParityCase(tile.report_key, dates)

    def test_tile_value_equals_its_report_total(self) -> None:
        cases = self.tile_cases()
        modules = {case.key.split(".")[0] for case in self.parity_cases()}
        self.assertEqual(
            {case.key for case in cases},
            {tile.key for tile in tiles.all() if tile.key.split(".")[0] in modules},
        )
        for case in cases:
            with self.subTest(case.key):
                tile = tiles.get(case.key)
                report = case.instead or self._report_of(tile)
                everyone, _ = self._reader(report, tile.view_key)
                campus_only, _ = self._reader(report, here=tile.view_key)
                seen = []
                for user in (everyone, campus_only):
                    expected = case.total(*self._build_with_totals(user, report))
                    figures = self._figures(user, tile)
                    self.assertEqual({key: figures[key] for key in expected}, expected)
                    seen.append(expected)
                # Otherwise a tile that ignores the scope would pass.
                self.assertNotEqual(*seen)

    def test_constant_number_of_queries(self) -> None:
        # One of every kind of row first, so the second call only adds more of the same.
        self.add_rows()
        few: dict[str, tuple[User, Rows, int]] = {}
        for case in self.parity_cases():
            user, _ = self._reader(case, registry.get(case.key).view_key)
            self._build(user, case)  # fills the caches of the person's keys
            few[case.key] = (user, *self._counted(user, case))
        self.add_rows()

        for case in self.parity_cases():
            with self.subTest(case.key):
                user, before, queries = few[case.key]
                after, more_queries = self._counted(user, case)

                self.assertNotEqual(after, before)
                self.assertEqual(more_queries, queries)

    def _counted(self, user: User, case: ParityCase) -> tuple[Rows, int]:
        with CaptureQueriesContext(connection) as queries:
            rows = self._build(user, case)
        return rows, len(queries)
