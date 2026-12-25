"""Where other modules add charges to an invoice run, without finance importing them (ADR-0052).

A module registers from its `AppConfig.ready()`. A source runs inside the run's transaction, under
the school's `STUDENT_CHARGES` lock and with the students' rows locked, raises charges through
`services.raise_student_charges` and returns the ids the run may bill. A pending charge no source
returns stays unbilled.
"""

from __future__ import annotations

import datetime
import uuid
from collections.abc import Callable, Collection
from dataclasses import dataclass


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

_charge_sources: list[ChargeSource] = []


def register_charge_source(fn: ChargeSource) -> None:
    if fn not in _charge_sources:
        _charge_sources.append(fn)


def confirmed_charge_ids(run: ChargeRun) -> set[uuid.UUID]:
    return {charge_id for source in _charge_sources for charge_id in source(run)}
