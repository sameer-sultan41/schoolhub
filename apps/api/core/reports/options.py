"""The choices of a report's reference filters, by name.

The module that owns a table registers its provider in its ``report_catalog.py``, so a report in
another module can offer campuses or exams without importing that module. A provider returns only
what ``permission`` reaches for the user. Call with the tenant bound.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Protocol

from django.db.models import Q, QuerySet

if TYPE_CHECKING:
    from core.rbac.models import User


@dataclass(frozen=True)
class Option:
    id: str
    label: str


class OptionSearch(Protocol):
    def __call__(self, *, user: User, permission: str, search: str, limit: int) -> list[Option]: ...


class OptionFind(Protocol):
    def __call__(self, *, user: User, permission: str, id: uuid.UUID) -> Option | None: ...


@dataclass(frozen=True)
class OptionProvider:
    search: OptionSearch
    find: OptionFind


_providers: dict[str, OptionProvider] = {}


def register(name: str, fn: OptionSearch, *, find: OptionFind) -> None:
    """``find`` looks one id up under the same reach, however long the list is."""
    if name in _providers:
        raise ValueError(f"Duplicate report options {name!r}")
    _providers[name] = OptionProvider(search=fn, find=find)


def register_queryset(
    name: str,
    reach: Callable[[User, str], QuerySet[Any]],
    *,
    label: Callable[[Any], str],
    search_fields: tuple[str, ...],
) -> None:
    """Register a provider over one ordered queryset: ``reach(user, permission)``.

    Every word of a search must match one of ``search_fields``.
    """

    def to_option(row: Any) -> Option:
        return Option(id=str(row.pk), label=label(row))

    def search_options(*, user: User, permission: str, search: str, limit: int) -> list[Option]:
        rows = reach(user, permission)
        for word in search.split():
            match = Q()
            for field in search_fields:
                match |= Q(**{f"{field}__icontains": word})
            rows = rows.filter(match)
        return [to_option(row) for row in rows[:limit]]

    def find_option(*, user: User, permission: str, id: uuid.UUID) -> Option | None:
        row = reach(user, permission).filter(pk=id).first()
        return None if row is None else to_option(row)

    register(name, search_options, find=find_option)


def names() -> set[str]:
    return set(_providers)


def _provider(name: str) -> OptionProvider:
    try:
        return _providers[name]
    except KeyError:
        raise LookupError(f"No report options {name!r} are registered") from None


def search(name: str, *, user: User, permission: str, search: str = "", limit: int) -> list[Option]:
    return _provider(name).search(user=user, permission=permission, search=search, limit=limit)


def resolve(name: str, *, user: User, permission: str, id: object) -> Option | None:
    """The option with this id, or None: malformed, unknown, out of reach or another school's."""
    provider = _provider(name)
    try:
        pk = uuid.UUID(str(id))
    except ValueError:
        return None
    return provider.find(user=user, permission=permission, id=pk)
