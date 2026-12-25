"""One result per row of a bulk action: each row in its own savepoint, no error stops the rest."""

from __future__ import annotations

import uuid
from collections.abc import Callable, Iterable
from functools import partial
from logging import Logger
from typing import Any, NamedTuple

from django.db import transaction
from rest_framework.exceptions import APIException

from apps.certificates_documents.models import GeneratedDocument

BULK_MAX = 100

REFUSED = "refused"
NOT_FOUND = "not_found"
FAILED = "failed"
SERVER_ERROR = "server_error"


class Refusal(NamedTuple):
    """Why one row was not done; `code` is `SERVER_ERROR` when it broke instead of being refused."""

    code: str
    message: str


class Refused(Exception):
    """Raised by a row to give it a `Refusal` already found for a group of rows."""

    def __init__(self, refusal: Refusal) -> None:
        super().__init__(refusal.message)
        self.refusal = refusal


def attempt(act: Callable[[], Any], *, what: str, failed_message: str, log: Logger) -> Any:
    """Run `act` in a savepoint; its result, or the `Refusal` that undid it."""
    try:
        with transaction.atomic():
            return act()
    except Refused as exc:
        return exc.refusal
    except APIException as exc:
        return Refusal(str(exc.default_code), _message(exc))
    except Exception as exc:
        # No message or traceback: a database error can quote the row's merge values.
        log.exception("%s failed: %s", what, type(exc).__name__, exc_info=False)
        return Refusal(SERVER_ERROR, failed_message)


def run_each(
    documents: Iterable[GeneratedDocument],
    act: Callable[[GeneratedDocument], str],
    *,
    what: str,
    failed_message: str,
    log: Logger,
    order: Callable[[GeneratedDocument], Any] = lambda document: document.pk,
) -> dict[uuid.UUID, dict[str, Any]]:
    """`act` on each document, which returns the row's outcome.

    One order for every caller, so two overlapping batches cannot deadlock on the rows' locks.
    """
    outcomes: dict[uuid.UUID, dict[str, Any]] = {}
    for document in sorted(documents, key=order):
        done = attempt(
            partial(act, document),
            what=f"{what} of document {document.pk}",
            failed_message=failed_message,
            log=log,
        )
        if isinstance(done, Refusal):
            outcome = FAILED if done.code == SERVER_ERROR else REFUSED
            outcomes[document.pk] = bulk_outcome(document.pk, outcome, done.code, done.message)
        else:
            outcomes[document.pk] = bulk_outcome(document.pk, done)
    return outcomes


def in_order_sent(
    ids: Iterable[uuid.UUID], outcomes: dict[uuid.UUID, dict[str, Any]]
) -> list[dict[str, Any]]:
    """One result per id. An id the caller cannot see is `not_found`, as an unknown one is."""
    return [outcomes.get(pk) or bulk_outcome(pk, NOT_FOUND) for pk in ids]


def bulk_outcome(
    document_id: uuid.UUID, outcome: str, code: str | None = None, message: str | None = None
) -> dict[str, Any]:
    return {"id": document_id, "outcome": outcome, "code": code, "message": message}


def _message(exc: APIException) -> str:
    detail: object = exc.detail
    while isinstance(detail, dict | list) and detail:
        detail = next(iter(detail.values())) if isinstance(detail, dict) else detail[0]
    return str(detail) if detail else str(exc.default_detail)
