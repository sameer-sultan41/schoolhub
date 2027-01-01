"""Where other modules add charges to an invoice run, without finance importing them (ADR-0052).

A module registers from its `AppConfig.ready()`. A source runs inside the run's transaction, under
the school's `STUDENT_CHARGES` lock and with the students' rows locked, raises charges through
`services.raise_student_charges` and returns the ids the run may bill. A pending charge no source
returns stays unbilled. A source that does not apply to the school is not called, and when none
applies the run locks no student.

A source may also give notes: what the run should warn about, such as riders with no price. They
are read after billing, whether or not the source applies, because not applying can be the
problem. A notes function only reads, takes no lock, makes a fixed number of queries and returns
nothing while its module is off.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Callable, Collection, Iterable, Sequence
from dataclasses import dataclass
from typing import NamedTuple, TypedDict


@dataclass(frozen=True)
class ChargeRun:
    tenant_id: uuid.UUID
    session_id: uuid.UUID
    # For a source, exactly the students this run will bill. For notes, every student it covers,
    # those already invoiced too, so a repeated run still warns.
    student_ids: tuple[uuid.UUID, ...]
    # The period billed, both ends inclusive, clamped to the session.
    window: tuple[datetime.date, datetime.date]
    actor_id: uuid.UUID | None


ChargeSource = Callable[[ChargeRun], Collection[uuid.UUID]]


class SourceNotes(NamedTuple):
    source_module: str
    # (code, number of students) pairs. The dashboard words each code.
    read: Callable[[ChargeRun], Iterable[tuple[str, int]]]


class RunWarning(TypedDict):
    """One warning in the run's job result."""

    source: str
    code: str
    count: int


class _Registered(NamedTuple):
    fn: ChargeSource
    applies: Callable[[uuid.UUID], bool]
    notes: SourceNotes | None


_charge_sources: list[_Registered] = []


def _always(tenant_id: uuid.UUID) -> bool:
    return True


def register_charge_source(
    fn: ChargeSource,
    *,
    applies: Callable[[uuid.UUID], bool] = _always,
    notes: SourceNotes | None = None,
) -> None:
    """``applies`` says cheaply whether the school (its tenant id) can have charges at all."""
    if all(source.fn != fn for source in _charge_sources):
        _charge_sources.append(_Registered(fn, applies, notes))


def applicable_sources(tenant_id: uuid.UUID) -> list[ChargeSource]:
    return [source.fn for source in _charge_sources if source.applies(tenant_id)]


def confirmed_charge_ids(run: ChargeRun, sources: Sequence[ChargeSource]) -> set[uuid.UUID]:
    return {charge_id for source in sources for charge_id in source(run)}


def run_warnings(run: ChargeRun) -> list[RunWarning]:
    """Every source's notes on a run that covers ``run.student_ids``, zero counts left out."""
    if not run.student_ids:
        return []
    return [
        {"source": source.notes.source_module, "code": code, "count": count}
        for source in _charge_sources
        if source.notes is not None
        for code, count in source.notes.read(run)
        if count > 0
    ]
