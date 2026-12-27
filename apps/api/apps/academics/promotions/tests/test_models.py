"""Database-level guarantees for the promotion state machine.

These assert the constraints rather than the services, because a constraint is
what still holds when a future importer, shell session or Celery task writes the
row without going through `services`.
"""

from __future__ import annotations

import uuid

from django.db import IntegrityError, transaction
from django.test import TestCase

from apps.academics.models import PromotionDecision, PromotionStatus, StudentPromotion
from apps.academics.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    ClassFactory,
    SectionFactory,
    TenantFactory,
)
from apps.student_management.tests.factories import StudentEnrollmentFactory, StudentFactory
from core.tenancy.context import tenant_context


class PromotionConstraintTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_context(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)
            self.session = AcademicSessionFactory(tenant=self.tenant)
            self.next_session = AcademicSessionFactory(tenant=self.tenant)
            self.school_class = ClassFactory(tenant=self.tenant, level=6)
            self.next_class = ClassFactory(tenant=self.tenant, level=7)
            self.section = SectionFactory(
                tenant=self.tenant, school_class=self.school_class, campus=self.campus
            )
            self.student = StudentFactory(tenant=self.tenant, campus=self.campus)
            self.enrollment = StudentEnrollmentFactory(
                tenant=self.tenant,
                student=self.student,
                academic_session=self.session,
                school_class=self.school_class,
                section=self.section,
            )

    def _promotion(self, **overrides) -> StudentPromotion:
        defaults = {
            "tenant": self.tenant,
            "batch_id": uuid.uuid4(),
            "student": self.student,
            "from_enrollment": self.enrollment,
            "from_academic_session": self.session,
            "to_academic_session": self.next_session,
            "from_class": self.school_class,
            "to_class": self.next_class,
            "decision": PromotionDecision.PROMOTED,
            "status": PromotionStatus.DRAFT,
        }
        defaults.update(overrides)
        return StudentPromotion.objects.create(**defaults)

    def test_one_decision_per_student_per_batch(self) -> None:
        batch = uuid.uuid4()
        with tenant_context(self.tenant.id):
            self._promotion(batch_id=batch)
            with self.assertRaises(IntegrityError), transaction.atomic():
                self._promotion(batch_id=batch)

    def test_a_graduating_student_may_not_have_a_target_class(self) -> None:
        with tenant_context(self.tenant.id), self.assertRaises(IntegrityError):
            self._promotion(decision=PromotionDecision.GRADUATED, to_class=self.next_class)

    def test_a_non_graduating_student_must_have_a_target_class(self) -> None:
        with tenant_context(self.tenant.id), self.assertRaises(IntegrityError):
            self._promotion(decision=PromotionDecision.PROMOTED, to_class=None)

    def test_graduated_with_no_target_class_is_accepted(self) -> None:
        with tenant_context(self.tenant.id):
            row = self._promotion(decision=PromotionDecision.GRADUATED, to_class=None)
        self.assertIsNone(row.to_class_id)

    def test_an_undecided_student_has_no_target_class(self) -> None:
        with tenant_context(self.tenant.id):
            row = self._promotion(decision=PromotionDecision.UNDECIDED, to_class=None)
            self.assertIsNone(row.to_class_id)
            with self.assertRaises(IntegrityError), transaction.atomic():
                self._promotion(
                    decision=PromotionDecision.UNDECIDED,
                    to_class=self.next_class,
                    status=PromotionStatus.REVERTED,
                )

    def test_a_student_cannot_sit_in_two_live_batches_for_one_session_pair(self) -> None:
        """What survives two `create_promotion_batch` calls racing each other.

        The batch itself cannot carry a unique index — one row per student means
        (from_session, to_session, from_class) repeats by design — so the
        enforceable half of "one batch per class per rollover" is per student.
        """
        with tenant_context(self.tenant.id):
            self._promotion(batch_id=uuid.uuid4())
            with self.assertRaises(IntegrityError), transaction.atomic():
                self._promotion(batch_id=uuid.uuid4())

    def test_a_reverted_batch_frees_its_students_to_be_proposed_again(self) -> None:
        """Otherwise a withdrawn rollover would block the corrected one."""
        with tenant_context(self.tenant.id):
            self._promotion(batch_id=uuid.uuid4(), status=PromotionStatus.REVERTED)
            again = self._promotion(batch_id=uuid.uuid4())

        self.assertEqual(again.status, PromotionStatus.DRAFT)

    def test_approval_fields_move_together(self) -> None:
        """An approver with no timestamp, or a timestamp with no approver, is a
        half-written approval trail — the audit question is "who and when"."""
        from django.db import transaction
        from django.utils import timezone

        # Each half needs its own `atomic` block. A constraint violation marks
        # the surrounding transaction unusable, so without one the second
        # assertion never reaches the database — it fails with
        # TransactionManagementError and would pass for the wrong reason if the
        # constraint were dropped.
        for fields in (
            {"approved_by": uuid.uuid4(), "approved_at": None},
            {"approved_by": None, "approved_at": timezone.now()},
        ):
            with (
                self.subTest(**{k: v is not None for k, v in fields.items()}),
                # tenant_context outermost: its `SET LOCAL app.tenant_id` must
                # be set before the savepoint, or rolling the savepoint back
                # would unbind the tenant for whatever runs next.
                tenant_context(self.tenant.id),
                # assertRaises outside atomic, so atomic sees the exception,
                # rolls the savepoint back and re-raises. The other order lets
                # assertRaises swallow it and atomic then tries to commit a
                # transaction the database has already marked unusable.
                self.assertRaises(IntegrityError),
                transaction.atomic(),
            ):
                self._promotion(**fields)
