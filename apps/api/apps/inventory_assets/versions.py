"""An action names the version of the record its user saw (ADR-0051)."""

from __future__ import annotations

import datetime

from django.db.models import Model

from core.api.exceptions import Conflict


def assert_version(seen: datetime.datetime, row: Model) -> None:
    """409 when ``row``, locked by the caller, changed after the user read it."""
    if row.updated_at != seen:
        raise Conflict("This record changed since you opened it. Reload it and check again.")
