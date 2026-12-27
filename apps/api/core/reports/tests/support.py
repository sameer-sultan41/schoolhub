"""Fake reports for tests, registered alone and removed afterwards."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from unittest import mock

from core.rbac.registry import registry as permission_registry
from core.reports import options
from core.reports.registry import registry
from core.reports.tiles import TileDefinition, tiles
from core.reports.types import Column, ReportContext, ReportDefinition, ReportRows
from core.tenancy.features import registry as feature_registry

SOURCE_FEATURE = "module.library"
VIEW_KEY = "library.report.view"
SOURCE_EXPORT_KEY = "library.report.export"
ALSO_KEY = "library.book.view"


def no_rows(context: ReportContext) -> ReportRows:
    return ReportRows(rows=[])


def fake_report(**overrides: Any) -> ReportDefinition:
    """A report over the library's real keys and flag, with one text column."""
    fields: dict[str, Any] = {
        "key": "library.fake",
        "title": "Fake report",
        "description": "Used in tests.",
        "features": (SOURCE_FEATURE,),
        "view_key": VIEW_KEY,
        "export_key": SOURCE_EXPORT_KEY,
        "filters": (),
        "period": "none",
        "columns": (Column("name", "text"),),
        "build": no_rows,
    }
    return ReportDefinition(**(fields | overrides))


@contextmanager
def only_reports(*definitions: ReportDefinition) -> Iterator[None]:
    """Hold exactly ``definitions`` in the registry, so real reports cannot affect a test."""
    with mock.patch.dict(registry._definitions, clear=True):
        for definition in definitions:
            registry.register(definition)
        yield


def fake_tile(**overrides: Any) -> TileDefinition:
    """A tile that opens `fake_report`, which the test registers. Its one figure is 3."""
    fields: dict[str, Any] = {
        "key": "library.fake-tile",
        "title": "Fake tile",
        "features": (SOURCE_FEATURE,),
        "view_key": VIEW_KEY,
        "report_key": "library.fake",
        "figures": (Column("overdue_loans", "integer"),),
        "value": lambda context: {"overdue_loans": 3},
    }
    return TileDefinition(**(fields | overrides))


@contextmanager
def only_tiles(*definitions: TileDefinition) -> Iterator[None]:
    """`only_reports`, for tiles."""
    with mock.patch.dict(tiles._definitions, clear=True):
        for definition in definitions:
            tiles.register(definition)
        yield


def undeclared_names(definition: ReportDefinition) -> set[str]:
    """Permission keys, flags and filter options the report names that nothing registers."""
    keys = {definition.view_key, definition.export_key, *definition.also_keys}
    providers = {spec.options for spec in definition.filters if spec.options is not None}
    return (
        (keys - {spec.key for spec in permission_registry.all()})
        | (set(definition.features) - feature_registry.keys())
        | (providers - options.names())
    )
