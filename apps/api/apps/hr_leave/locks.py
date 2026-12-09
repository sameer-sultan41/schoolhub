"""The per-staff leave lock (hr-leave.md §15, decision 7).

Every path that touches one staff member's leave takes this first, then locks the balance
row with `select_for_update`. Code that locks several staff members takes the locks in
`staff_id` order, so two sweeps over overlapping sets cannot deadlock.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable

from core.tenancy.locks import AdvisoryLockNamespace, advisory_xact_lock


def staff_leave_lock(staff_id: uuid.UUID) -> None:
    """Block until this transaction holds the leave lock for ``staff_id``."""
    advisory_xact_lock(AdvisoryLockNamespace.HR_LEAVE, staff_id)


def staff_leave_locks(staff_ids: Iterable[uuid.UUID]) -> None:
    """Take the leave lock of every staff member, in sorted order and once each."""
    for staff_id in sorted(set(staff_ids)):
        staff_leave_lock(staff_id)
