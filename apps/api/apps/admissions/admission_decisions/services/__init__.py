"""Admission decision services (module doc §7.1, §11; D7, D8, D9).

`draft.py` drafts; `approve.py` approves and returns; `enroll.py` hands an accepted
applicant to student-management (D11). Locks are taken in one order
everywhere: the campaign's seat lock (approval and enrollment), then the application, then the
decision rows.
"""

from apps.admissions.admission_decisions.services.approve import (
    Approved,
    DrafterCannotApprove,
    SeatTargetExceeded,
    approve_decision,
    return_decision,
)
from apps.admissions.admission_decisions.services.draft import draft_decision
from apps.admissions.admission_decisions.services.enroll import (
    DOCUMENT_TYPE_MAP,
    AlreadyEnrolled,
    DocumentUnavailable,
    DuplicateStudent,
    NewGuardian,
    OfferNotConfirmed,
    enroll_applicant,
    enrollment_campus,
)

__all__ = [
    "DOCUMENT_TYPE_MAP",
    "AlreadyEnrolled",
    "Approved",
    "DocumentUnavailable",
    "DrafterCannotApprove",
    "DuplicateStudent",
    "NewGuardian",
    "OfferNotConfirmed",
    "SeatTargetExceeded",
    "approve_decision",
    "draft_decision",
    "enroll_applicant",
    "enrollment_campus",
    "return_decision",
]
