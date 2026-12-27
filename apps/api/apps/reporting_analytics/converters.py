"""The `{key}` of a report or a home-page tile, which always has a dot."""

from __future__ import annotations

from core.reports.registry import KEY_PATTERN


class ReportKeyConverter:
    regex = KEY_PATTERN

    def to_python(self, value: str) -> str:
        return value

    def to_url(self, value: str) -> str:
        return value
