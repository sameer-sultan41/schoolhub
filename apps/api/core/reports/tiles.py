"""Home-page figures: each module declares its own next to its reports.

A tile is one or two numbers that a report of the same module shows in full. It is guarded as that
report is (`core.reports.access`), and its value is scoped by the same key, so it never tells a
person more than the report would.
"""

from __future__ import annotations

import calendar
import datetime
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from decimal import Decimal
from functools import cached_property
from typing import TYPE_CHECKING

from core.reports.registry import KEY_PATTERN
from core.reports.types import Column

if TYPE_CHECKING:
    from core.rbac.models import User
    from core.tenancy.models import Tenant

#: The kinds of number a tile can show.
FIGURE_KINDS = ("integer", "money", "percent")

#: A number per figure the tile declares, by its key. None when there is nothing to measure yet.
type TileValue = Mapping[str, Decimal | int | None]


@dataclass(frozen=True)
class TileContext:
    """One reading of a tile. ``value`` scopes its rows by ``view_key``."""

    user: User
    tenant: Tenant
    view_key: str

    @cached_property
    def today(self) -> datetime.date:
        """The school's own date."""
        return self.tenant.local_date()

    @property
    def this_month(self) -> tuple[datetime.date, datetime.date]:
        """The first and last day of the school's current month."""
        last = calendar.monthrange(self.today.year, self.today.month)[1]
        return self.today.replace(day=1), self.today.replace(day=last)


@dataclass(frozen=True, kw_only=True)
class TileDefinition:
    """One tile. ``features`` and ``view_key`` are those of the report it opens.

    ``report_period`` is the named period in which that report covers the same records. It is
    None when the report takes no period, or no period of it does. ``value`` runs on every visit
    to the home page: use a few aggregate queries, never the report's rows.
    """

    key: str
    title: str
    features: tuple[str, ...]
    view_key: str
    report_key: str
    report_period: str | None = None
    figures: tuple[Column, ...]
    value: Callable[[TileContext], TileValue]


class TileRegistry:
    def __init__(self) -> None:
        self._definitions: dict[str, TileDefinition] = {}

    def register(self, definition: TileDefinition) -> TileDefinition:
        if definition.key in self._definitions:
            raise ValueError(f"Duplicate tile {definition.key!r}")
        if not re.fullmatch(KEY_PATTERN, definition.key):
            raise ValueError(
                f"Tile {definition.key!r}: its key is not <module>.<tile> in lower-case letters "
                "and hyphens"
            )
        kinds = {figure.kind for figure in definition.figures}
        keys = {figure.key for figure in definition.figures}
        if not keys or len(keys) != len(definition.figures) or not kinds <= set(FIGURE_KINDS):
            raise ValueError(
                f"Tile {definition.key!r}: it has no figures, one twice, or one that is no number"
            )
        self._definitions[definition.key] = definition
        return definition

    def get(self, key: str) -> TileDefinition:
        try:
            return self._definitions[key]
        except KeyError:
            raise LookupError(f"No tile {key!r} is registered") from None

    def all(self) -> list[TileDefinition]:
        return sorted(self._definitions.values(), key=lambda definition: definition.key)

    def keys(self) -> list[str]:
        return sorted(self._definitions)

    def figure_keys(self) -> list[str]:
        """Every figure key any tile uses, once each."""
        return sorted({figure.key for tile in self.all() for figure in tile.figures})


tiles = TileRegistry()
