"""What is unfinished before a promotion batch executes or its session closes (ADR-0064)."""

from __future__ import annotations

import uuid

from apps.academics.models import PromotionStatus, StudentPromotion
from apps.academics.promotions.services import batch_queryset
from apps.academics.views import FEATURE
from apps.examinations.services import unpublished_results
from apps.school_organization.models import AcademicSession
from apps.school_organization.session_readiness import (
    MAX_NAMES,
    UnfinishedCode,
    UnfinishedWork,
)
from apps.student_management.models import EnrollmentStatus, StudentEnrollment
from core.tenancy.dates import local_date_for
from core.tenancy.features import is_feature_enabled

OPEN_BATCH_STATUSES = (
    PromotionStatus.DRAFT,
    PromotionStatus.PENDING_APPROVAL,
    PromotionStatus.APPROVED,
)


def unfinished_before_execute(batch_id: uuid.UUID) -> list[UnfinishedWork]:
    """Nothing when no row is left to execute, so running a finished batch again stays a no-op."""
    row = (
        batch_queryset(batch_id)
        .filter(status=PromotionStatus.APPROVED)
        .select_related("from_academic_session")
        .first()
    )
    if row is None:
        return []
    session = row.from_academic_session
    unfinished = []
    # The last day is still a school day: its register needs the enrollments open.
    if local_date_for(row.tenant_id) <= session.end_date:
        unfinished.append(
            UnfinishedWork(
                code=UnfinishedCode.SESSION_NOT_ENDED,
                count=1,
                names=(session.name,),
                ends_on=session.end_date,
            )
        )
    return unfinished + unpublished_results(session, class_id=row.from_class_id)


def unfinished_promotions(session: AcademicSession) -> list[UnfinishedWork]:
    """School-wide by design: closing ends the year for every campus."""
    if not is_feature_enabled(FEATURE, tenant_id=session.tenant_id):
        return []
    unfinished = []
    batches = list(
        StudentPromotion.objects.alive()
        .filter(from_academic_session=session, status__in=OPEN_BATCH_STATUSES)
        .order_by("from_class__level", "batch_id")
        .values_list("batch_id", "from_class__name")
        .distinct()
    )
    if batches:
        unfinished.append(
            UnfinishedWork(
                code=UnfinishedCode.PENDING_PROMOTIONS,
                count=len(batches),
                names=tuple(name for _, name in batches[:MAX_NAMES]),
            )
        )
    # A student deleted before deletion removed the enrollment can hold a live one, on no screen.
    students = (
        StudentEnrollment.objects.alive()
        .filter(
            academic_session=session,
            status=EnrollmentStatus.ACTIVE,
            student__deleted_at__isnull=True,
        )
        .count()
    )
    if students:
        unfinished.append(UnfinishedWork(code=UnfinishedCode.STUDENTS_NOT_PROMOTED, count=students))
    return unfinished
