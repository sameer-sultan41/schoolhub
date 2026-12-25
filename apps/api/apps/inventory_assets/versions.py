"""An action names the version of the record its user saw (ADR-0051)."""

from __future__ import annotations

import datetime

from core.api.exceptions import Conflict
from core.tenancy.models import TimestampedModel


def assert_version(seen: datetime.datetime, row: TimestampedModel) -> None:
    """409 when ``row``, locked by the caller, changed after the user read it."""
    if row.updated_at != seen:
        raise Conflict("This record changed since you opened it. Reload it and check again.")
