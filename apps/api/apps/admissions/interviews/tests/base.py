"""Shared setup for the interview tests: an application under review and an interviewer."""

from __future__ import annotations

import datetime

from apps.admissions.applications.tests.base import ApplicationsTestCase
from apps.admissions.models import ApplicationStatus, Interview
from apps.admissions.tests.factories import InterviewFactory, StaffFactory, UserFactory
from core.tenancy.context import tenant_context

URL = "/api/v1/interviews"
VIEW = "admissions.interview.view"
CREATE = "admissions.interview.create"
UPDATE = "admissions.interview.update"
SCHEDULED_EVENT = "admissions.interview-scheduled"

UTC = datetime.UTC
#: 10:00 in Asia/Karachi (UTC+5), years ahead so it is always in the future.
TEN_AM_KARACHI = datetime.datetime(2031, 3, 4, 5, 0, tzinfo=UTC)


class InterviewsTestCase(ApplicationsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.interviewer_user = UserFactory(tenant=self.tenant)
        self.interviewer = self.make_interviewer(user=self.interviewer_user)
        with tenant_context(self.tenant.id):
            self.application.status = ApplicationStatus.UNDER_REVIEW
            self.application.guardian_email = "parent@example.com"
            self.application.save()

    def make_interviewer(self, *, user=None, **overrides):
        user = user or UserFactory(tenant=self.tenant)
        fields = {"tenant": self.tenant, "campus": self.campus, "user_id": user.pk}
        fields.update(overrides)
        with tenant_context(self.tenant.id):
            return StaffFactory(**fields)

    def make_interview(self, application=None, **overrides) -> Interview:
        fields = {
            "tenant": self.tenant,
            "application": application or self.application,
            "interviewer": self.interviewer,
            "scheduled_at": TEN_AM_KARACHI,
        }
        fields.update(overrides)
        with tenant_context(self.tenant.id):
            return InterviewFactory(**fields)

    def body(self, **overrides) -> dict:
        body = {
            "application_id": str(self.application.pk),
            "interviewer_id": str(self.interviewer.pk),
            "scheduled_at": TEN_AM_KARACHI.isoformat(),
            "duration_minutes": 30,
            "mode": "in_person",
            "location": "Room 4",
        }
        body.update(overrides)
        return body

    def interviews(self, **filters) -> list[Interview]:
        with tenant_context(self.tenant.id):
            return list(Interview.objects.filter(**filters).order_by("created_at"))
