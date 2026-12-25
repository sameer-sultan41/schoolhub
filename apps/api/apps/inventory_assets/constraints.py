"""Turns a violated unique constraint into a refusal."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import AbstractContextManager, contextmanager

from django.db import IntegrityError, transaction
from psycopg.errors import UniqueViolation
from rest_framework.exceptions import APIException

from core.api.exceptions import DomainRuleViolation


def refuse_duplicate(constraint: str, *, field: str, message: str) -> AbstractContextManager[None]:
    """Run a write in a savepoint; a duplicate of ``constraint`` is a 422 on ``field``."""
    return raise_on_duplicate(constraint, DomainRuleViolation({field: message}))


@contextmanager
def raise_on_duplicate(constraint: str, refusal: APIException) -> Iterator[None]:
    """Run a write in a savepoint; a duplicate of ``constraint`` raises ``refusal``.

    The database decides, so two requests racing for one name get the same answer.
    """
    try:
        with transaction.atomic():
            yield
    except IntegrityError as exc:
        cause = exc.__cause__
        if isinstance(cause, UniqueViolation) and cause.diag.constraint_name == constraint:
            raise refusal from exc
        raise
