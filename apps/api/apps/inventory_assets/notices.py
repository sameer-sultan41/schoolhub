"""Keeps a notice that fails from undoing the change it reports."""

from __future__ import annotations

import logging
import uuid
from collections.abc import Iterator
from contextlib import contextmanager

from django.db import transaction


@contextmanager
def log_failed_notice(logger: logging.Logger, event: str, source_id: uuid.UUID) -> Iterator[None]:
    """Look up the recipients and notify in a savepoint; an error is logged, never raised."""
    try:
        with transaction.atomic():
            yield
    except Exception:
        logger.exception("%s notification failed for %s", event, source_id)
