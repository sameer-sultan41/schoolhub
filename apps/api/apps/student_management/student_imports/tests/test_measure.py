"""Throwaway: times a check and a save of 2,000 rows, and an upload of 5,000."""

from __future__ import annotations

import time

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TransactionTestCase
from rest_framework.test import APIClient

from apps.school_organization.tests.factories import (
    CampusFactory,
    ClassFactory,
    SectionFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.student_management.models import Guardian, Student, StudentEnrollment
from apps.student_management.student_imports.columns import IMPORT_PERMISSION
from apps.student_management.student_imports.tests.base import (
    SECOND_GUARDIAN,
    URL,
    ImportSchoolMixin,
    csv_file,
)
from apps.student_management.tests.factories import enable_feature
from core.jobs.models import BackgroundJob
from core.tenancy.context import tenant_atomic

CLASSES = 14
SECTIONS = 10


class MeasureImport(ImportSchoolMixin, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        self.client = APIClient()
        with tenant_atomic(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)
            grant(self.user, IMPORT_PERMISSION)
            enable_feature(self.tenant, "module.students")
        self.build_school()
        with tenant_atomic(self.tenant.id):
            for grade in range(CLASSES):
                school_class = ClassFactory(tenant=self.tenant, name=f"Class {grade}")
                for section in range(SECTIONS):
                    SectionFactory(
                        tenant=self.tenant,
                        school_class=school_class,
                        campus=self.campus,
                        name=f"S{section}",
                        capacity=40,
                    )
        authenticate(self.client, self.user)

    def rows(self, count: int, start: int = 0) -> bytes:
        """Two children to a family, two guardians for half of them, half with a number."""
        return csv_file(
            *(
                {
                    "first_name": f"Child{n}",
                    "last_name": f"Family{n // 2}",
                    "admission_number": f"GR-{n}" if n % 2 else "",
                    "class": f"Class {n % CLASSES}",
                    "section": f"S{n // CLASSES % SECTIONS}",
                    "guardian_first_name": f"Parent{n // 2}",
                    "guardian_phone": f"0300 {n // 2:07d}",
                    **(
                        {**SECOND_GUARDIAN, "guardian2_first_name": f"Mother{n // 2}"}
                        if n % 4 < 2
                        else {}
                    ),
                }
                for n in range(start, start + count)
            )
        )

    def measure(self, label: str, content: bytes, mode: str) -> BackgroundJob:
        started = time.monotonic()
        response = self.client.post(
            URL, {"file": SimpleUploadedFile("s.csv", content), "mode": mode}, format="multipart"
        )
        total = time.monotonic() - started
        self.assertEqual(response.status_code, 202, response.content)
        with tenant_atomic(self.tenant.id):
            job = BackgroundJob.objects.get(pk=response.json()["data"]["job_id"])
        ran = (job.finished_at - job.started_at).total_seconds()
        counts = {name: job.result[name] for name in ("total", "succeeded", "failed", "skipped")}
        print(f"MEASURED {label}: request {total - ran:.1f}s, job {ran:.1f}s, {counts}")
        return job

    def test_measure(self) -> None:
        content = self.rows(2000)
        self.measure("check 2000", content, "check")
        self.measure("save 2000", content, "save")
        self.measure("save 2000 again", content, "save")
        self.measure("check 5000 in a school of 2000", self.rows(5000, start=0), "check")
        with tenant_atomic(self.tenant.id):
            print(
                "MEASURED rows:",
                Student.objects.count(),
                Guardian.objects.count(),
                StudentEnrollment.objects.count(),
            )
