"""Two schedulers cannot double-book one interviewer (L30).

`TransactionTestCase`, as in `applications/tests/test_concurrency.py`: the first booking
holds its transaction open on this connection while a second thread books the same
interviewer for an overlapping slot on its own connection, and `pg_locks` shows when it
waits. Without the lock on the interviewer, the second booking reads no overlap (the
first is not committed yet) and both succeed.
"""

from __future__ import annotations

import datetime
import time
from concurrent.futures import Future, ThreadPoolExecutor

from django.db import connection, connections
from django.test import TransactionTestCase
from rest_framework.exceptions import ValidationError

from apps.admissions.models import ApplicationStatus, Interview, InterviewStatus
from apps.admissions.tests.factories import (
    AcademicSessionFactory,
    AdmissionCampaignFactory,
    ApplicationFactory,
    CampusFactory,
    ClassFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
)
from core.tenancy.context import tenant_atomic

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05
AT = datetime.datetime(2031, 3, 4, 5, 0, tzinfo=datetime.UTC)


class DoubleBookingRaceTests(TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_atomic(self.tenant.id):
            campus = CampusFactory(tenant=self.tenant)
            school_class = ClassFactory(tenant=self.tenant)
            campaign = AdmissionCampaignFactory(
                tenant=self.tenant,
                academic_session=AcademicSessionFactory(tenant=self.tenant, is_current=True),
                target_class_ids=[str(school_class.pk)],
            )
            self.first, self.second = (
                ApplicationFactory(
                    tenant=self.tenant,
                    admission_campaign=campaign,
                    school_class=school_class,
                    status=ApplicationStatus.UNDER_REVIEW,
                )
                for _ in range(2)
            )
            self.interviewer = StaffFactory(
                tenant=self.tenant,
                campus=campus,
                user_id=UserFactory(tenant=self.tenant).pk,
            )

    def schedule(self, application, at: datetime.datetime) -> Interview:
        from apps.admissions.interviews.services import schedule_interview

        return schedule_interview(
            application=application,
            scheduled_at=at,
            interviewer=self.interviewer,
            duration_minutes=30,
            mode="in_person",
            location="",
            actor_id=None,
        )

    def wait_until_blocked(self, contending: Future) -> None:
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while time.monotonic() < deadline:
            with connection.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM pg_locks WHERE NOT granted")
                (waiting,) = cursor.fetchone()
            if waiting:
                return
            self.assertFalse(contending.done(), "the second booking returned without waiting")
            time.sleep(LOCK_POLL_SECONDS)
        self.fail("the second booking never waited on the interviewer")

    def test_two_concurrent_overlapping_bookings_yield_one_interview(self) -> None:
        def contender() -> object:
            try:
                with tenant_atomic(self.tenant.id):
                    return self.schedule(self.second, AT + datetime.timedelta(minutes=15))
            except ValidationError as exc:
                return exc
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                self.schedule(self.first, AT)
                contending = pool.submit(contender)
                self.wait_until_blocked(contending)
            second = contending.result(timeout=LOCK_WAIT_SECONDS)

        self.assertIsInstance(second, ValidationError)
        with tenant_atomic(self.tenant.id):
            booked = list(
                Interview.objects.filter(
                    interviewer=self.interviewer, status=InterviewStatus.SCHEDULED
                ).values_list("application_id", flat=True)
            )
        self.assertEqual(booked, [self.first.pk])
