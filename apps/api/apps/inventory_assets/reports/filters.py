"""What a report is asked for, and the moments its local days stand for."""

from __future__ import annotations

import datetime
import uuid
from dataclasses import asdict, dataclass
from typing import Any
from zoneinfo import ZoneInfo

from django.db.models import Q
from django.utils import timezone as django_timezone


@dataclass(frozen=True)
class InventoryReportFilters:
    campus_id: uuid.UUID | None = None
    asset_category_id: uuid.UUID | None = None
    status: str | None = None
    holder_staff_id: uuid.UUID | None = None
    date_from: datetime.date | None = None
    date_to: datetime.date | None = None
    as_of: datetime.date | None = None
    timezone: str = "UTC"

    def to_payload(self) -> dict[str, str | None]:
        """For a job's JSON payload; `from_payload` reads it back."""
        return {name: None if value is None else str(value) for name, value in asdict(self).items()}

    @classmethod
    def from_payload(cls, payload: dict[str, Any]) -> InventoryReportFilters:
        def as_id(name: str) -> uuid.UUID | None:
            return uuid.UUID(payload[name]) if payload[name] else None

        def as_day(name: str) -> datetime.date | None:
            return datetime.date.fromisoformat(payload[name]) if payload[name] else None

        return cls(
            campus_id=as_id("campus_id"),
            asset_category_id=as_id("asset_category_id"),
            status=payload["status"],
            holder_staff_id=as_id("holder_staff_id"),
            date_from=as_day("date_from"),
            date_to=as_day("date_to"),
            as_of=as_day("as_of"),
            timezone=payload["timezone"],
        )

    @property
    def zone(self) -> ZoneInfo:
        return ZoneInfo(self.timezone)

    @property
    def period_start(self) -> datetime.datetime | None:
        return self._start_of(self.date_from) if self.date_from else None

    @property
    def period_end(self) -> datetime.datetime | None:
        """The first moment after the period."""
        return self._end_of(self.date_to) if self.date_to else None

    @property
    def as_of_moment(self) -> datetime.datetime:
        """The last moment of the local day, or now without one."""
        end = self._end_of(self.as_of) if self.as_of else None
        return end - datetime.timedelta(microseconds=1) if end else django_timezone.now()

    def in_period(self, field: str) -> Q:
        """The rows whose ``field`` falls in the period, both of its days included."""
        condition = Q()
        if self.period_start is not None:
            condition &= Q(**{f"{field}__gte": self.period_start})
        if self.period_end is not None:
            condition &= Q(**{f"{field}__lt": self.period_end})
        return condition

    def on_campus(self, field: str) -> Q:
        return Q(**{field: self.campus_id}) if self.campus_id else Q()

    def _start_of(self, day: datetime.date) -> datetime.datetime:
        return datetime.datetime.combine(day, datetime.time.min, tzinfo=self.zone)

    def _end_of(self, day: datetime.date) -> datetime.datetime | None:
        if day == datetime.date.max:  # There is no next day to stop at.
            return None
        return self._start_of(day + datetime.timedelta(days=1))
