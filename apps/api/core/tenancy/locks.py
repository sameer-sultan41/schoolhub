"""Transaction-scoped PostgreSQL advisory locks, shared across modules.

Session-level advisory locks are prohibited under PgBouncer transaction pooling
(database-architecture.md §1.1); `pg_advisory_xact_lock` releases itself at
commit or rollback, so it is the only form application code takes.

The two-int form keys a lock as (namespace, key). Postgres keeps that key space
apart from the single-bigint form, and each namespace below is declared once,
so two modules can never pick the same lock by accident.
"""

from __future__ import annotations

import hashlib
import uuid
from enum import IntEnum

from django.db import connection, transaction


class AdvisoryLockNamespace(IntEnum):
    """One value per lock purpose. Never renumber a member; add a new one."""

    # Every exam sitting write and `:publish-schedule` in one school (examinations).
    EXAM_SCHEDULE = 1
    # A school's usage of one quota metric, counted then written (core.tenancy.quotas).
    QUOTA = 2
    # Every custom-domain write in one school: the limit, the primary flag, activation (website).
    CUSTOM_DOMAINS = 3
    # One admission campaign's seats: approving a decision and enrolling (admissions).
    ADMISSION_SEATS = 4
    # A school's anonymous pending upload bytes, counted then reserved (core.files).
    PUBLIC_UPLOADS = 5
    # Everything that touches one staff member's leave: submit, decide, cancel, adjust, accrue,
    # year close (hr_leave). The key is the staff member's id.
    HR_LEAVE = 6
    # A school's student charges: every invoice run raises and bills them in turn (fees_finance).
    STUDENT_CHARGES = 7
    # A school's unfinished report exports and its active report schedules, each counted then
    # added to (reporting_analytics).
    REPORT_LIMITS = 8
    # A school's daily transport notices: overlapping hourly passes send them in turn (transport).
    TRANSPORT_NOTICES = 9


def advisory_lock_key(key: uuid.UUID) -> int:
    """A stable non-negative int4 for `key`.

    Two keys sharing a hash only serialise needlessly; they never skip a lock.
    Non-negative so the value renders the same in SQL as in Python.
    """
    digest = hashlib.blake2b(key.bytes, digest_size=4).digest()
    return int.from_bytes(digest, byteorder="big") & 0x7FFFFFFF


def advisory_xact_lock(namespace: AdvisoryLockNamespace, key: uuid.UUID) -> None:
    """Block until this transaction holds the (namespace, key) advisory lock.

    Must run inside a transaction: outside one the lock would release at once.
    """
    if not transaction.get_connection().in_atomic_block:
        raise RuntimeError("advisory_xact_lock() must run inside transaction.atomic().")
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(%s, %s)", [int(namespace), advisory_lock_key(key)]
        )
