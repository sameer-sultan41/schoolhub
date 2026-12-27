"""Throwaway: how long 5,000 guardians take. Never merged."""

from __future__ import annotations

import sys
import time
from unittest import mock

from django.db import connection
from django.test import TransactionTestCase
from rest_framework.test import APIClient

from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.student_management.models import Guardian, Student, StudentEnrollment, StudentGuardian
from apps.student_management.portal_invitations import send
from apps.student_management.tasks import send_portal_invitations_task
from apps.student_management.tests.factories import enable_feature
from apps.student_management.tests.portal_helpers import (
    INVITE_KEY,
    PORTAL_FEATURE,
    enrolled_student,
    linked_guardian,
)
from core.jobs.services import create_job
from core.rbac.invitations.tasks import send_invitation_email
from core.tenancy.context import tenant_atomic

COUNT = 5_000


def copies(model, original, changes):
    names = [f.attname for f in model._meta.concrete_fields if not f.primary_key]
    base = {name: getattr(original, name) for name in names}
    return model.objects.bulk_create(
        [model(**{**base, **changes(n)}) for n in range(COUNT)], batch_size=1000
    )


class Measure(TransactionTestCase):
    def test_five_thousand(self) -> None:
        tenant = TenantFactory()
        with tenant_atomic(tenant.id):
            enable_feature(tenant, "module.students")
            enable_feature(tenant, PORTAL_FEATURE)
            actor = UserFactory(tenant=tenant)
            grant(actor, INVITE_KEY, "students.guardian.view")
            campus = CampusFactory(tenant=tenant)
            student = enrolled_student(tenant, campus)
            linked_guardian(tenant, student, email="first@example.test")
            enrollment = StudentEnrollment.objects.get()
            link = StudentGuardian.objects.get()
            students = copies(Student, student, lambda n: {"admission_number": f"M-{n}"})
            guardians = copies(
                Guardian, link.guardian, lambda n: {"email": f"parent{n}@example.test"}
            )
            copies(
                StudentEnrollment,
                enrollment,
                lambda n: {"student_id": students[n].pk, "roll_number": f"R{n}"},
            )
            copies(
                StudentGuardian,
                link,
                lambda n: {"student_id": students[n].pk, "guardian_id": guardians[n].pk},
            )
        with connection.cursor() as cursor:
            cursor.execute("ANALYZE")
        client = APIClient()
        authenticate(client, actor)

        def timed(label, call):
            start = time.monotonic()
            result = call()
            print(f"MEASURE {label}: {time.monotonic() - start:.2f}s", file=sys.stderr, flush=True)
            return result

        url = "/api/v1/guardian-invitations"
        for attempt in (1, 2):
            page = timed(f"list {attempt}", lambda: client.get(url, {"state": "ready"}))
            self.assertEqual(page.status_code, 200)
            summary = timed(f"summary {attempt}", lambda: client.get(f"{url}/summary"))
            self.assertEqual(summary.status_code, 200)
        found = timed("selection of 5,001 (refused)", lambda: client.get(f"{url}/selection"))
        self.assertEqual(found.status_code, 422)
        with tenant_atomic(tenant.id):
            Guardian.objects.filter(email="first@example.test").update(email=None)
        found = timed("selection of 5,000", lambda: client.get(f"{url}/selection"))
        items = found.json()["data"]["items"]
        self.assertEqual(len(items), COUNT)
        with tenant_atomic(tenant.id):
            job = create_job(
                tenant_id=tenant.id,
                job_type=send.BULK_INVITE_JOB,
                payload={"guardians": items},
                actor_id=actor.pk,
            )
        with mock.patch.object(send_invitation_email, "apply_async"):
            timed(
                "job of 5,000",
                lambda: send_portal_invitations_task(
                    tenant_id=str(tenant.id), job_id=str(job.pk), actor_id=str(actor.pk)
                ),
            )
        with tenant_atomic(tenant.id):
            job.refresh_from_db()
        print(f"MEASURE result: {job.status} {job.result['invited']}", file=sys.stderr, flush=True)
        self.assertEqual(job.result["invited"], COUNT)
