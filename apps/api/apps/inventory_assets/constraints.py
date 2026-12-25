"""Turns a violated unique constraint into a refusal that names the field."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

from django.db import IntegrityError, transaction
from psycopg.errors import UniqueViolation

from core.api.exceptions import DomainRuleViolation


@contextmanager
def refuse_duplicate(constraint: str, *, field: str, message: str) -> Iterator[None]:
    """Run a write in a savepoint; a duplicate of ``constraint`` is a 422 on ``field``.

    The database decides, so two requests racing for one name get the same answer.
    """
    try:
        with transaction.atomic():
            yield
    except IntegrityError as exc:
        cause = exc.__cause__
        if isinstance(cause, UniqueViolation) and cause.diag.constraint_name == constraint:
            raise DomainRuleViolation({field: message}) from exc
        raise
