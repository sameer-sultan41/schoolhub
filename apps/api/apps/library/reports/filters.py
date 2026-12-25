"""What a report was asked for, with every default already filled in."""

from __future__ import annotations

import datetime
from dataclasses import asdict, dataclass
from typing import Self
from uuid import UUID


@dataclass(frozen=True)
class ReportFilters:
    #: The school's date when the report was asked for; an export keeps it.
    as_of: datetime.date
    campus_id: UUID | None = None
    category_id: UUID | None = None
    class_id: UUID | None = None
    member_type: str | None = None
    start_date: datetime.date | None = None
    end_date: datetime.date | None = None
    view: str | None = None

    def as_payload(self) -> dict[str, str]:
        """The filters as strings, for a job's JSON payload."""
        return {name: str(value) for name, value in asdict(self).items() if value is not None}

    @classmethod
    def from_payload(cls, payload: dict[str, str]) -> Self:
        def id_of(name: str) -> UUID | None:
            return UUID(payload[name]) if name in payload else None

        def date_of(name: str) -> datetime.date | None:
            return datetime.date.fromisoformat(payload[name]) if name in payload else None

        return cls(
            as_of=datetime.date.fromisoformat(payload["as_of"]),
            campus_id=id_of("campus_id"),
            category_id=id_of("category_id"),
            class_id=id_of("class_id"),
            member_type=payload.get("member_type"),
            start_date=date_of("start_date"),
            end_date=date_of("end_date"),
            view=payload.get("view"),
        )
