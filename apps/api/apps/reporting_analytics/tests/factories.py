"""Fake report builders for the reporting tests."""

from __future__ import annotations

from typing import Any

from core.reports.types import ReportContext, ReportRows


class RecordingBuilder:
    """Returns ``rows`` up to the context's limit, and keeps each context it was given."""

    def __init__(
        self, rows: list[dict[str, Any]] | None = None, totals: dict[str, Any] | None = None
    ) -> None:
        self.rows = rows or []
        self.totals = totals
        self.contexts: list[ReportContext] = []

    def __call__(self, context: ReportContext) -> ReportRows:
        self.contexts.append(context)
        return ReportRows(rows=self.rows[: context.limit], totals=self.totals)

    @property
    def filters(self) -> dict[str, Any]:
        """The filters of the only build so far."""
        (context,) = self.contexts
        return dict(context.filters)
