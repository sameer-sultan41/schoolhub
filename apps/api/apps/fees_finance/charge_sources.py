"""Where other modules add charges to an invoice run, without finance importing them (ADR-0052).

A module registers from its `AppConfig.ready()`. A source runs inside the run's transaction, under
the school's `STUDENT_CHARGES` lock and with the students' rows locked, raises charges through
`services.raise_student_charges` and returns the ids the run may bill. A pending charge no source
returns stays unbilled. A source that does not apply to the school is not called, and when none
applies the run locks no student.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass
from typing import NamedTuple


@dataclass(frozen=True)
class ChargeRun:
    tenant_id: uuid.UUID
    session_id: uuid.UUID
    # Exactly the students this run will bill.
    student_ids: tuple[uuid.UUID, ...]
    # The period billed, both ends inclusive, clamped to the session.
    window: tuple[datetime.date, datetime.date]
    actor_id: uuid.UUID | None


ChargeSource = Callable[[ChargeRun], Collection[uuid.UUID]]


class _Registered(NamedTuple):
    fn: ChargeSource
    applies: Callable[[uuid.UUID], bool]


_charge_sources: list[_Registered] = []


def _always(tenant_id: uuid.UUID) -> bool:
    return True


def register_charge_source(
    fn: ChargeSource, *, applies: Callable[[uuid.UUID], bool] = _always
) -> None:
    """``applies`` says cheaply whether the school (its tenant id) can have charges at all."""
    if all(source.fn != fn for source in _charge_sources):
        _charge_sources.append(_Registered(fn, applies))


def applicable_sources(tenant_id: uuid.UUID) -> list[ChargeSource]:
    return [source.fn for source in _charge_sources if source.applies(tenant_id)]


def confirmed_charge_ids(run: ChargeRun, sources: Sequence[ChargeSource]) -> set[uuid.UUID]:
    return {charge_id for source in sources for charge_id in source(run)}
