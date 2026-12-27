"""Throwaway: how long 5,000 guardians take. Never merged."""

from __future__ import annotations

import sys
import time
from collections import Counter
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
from apps.student_management.portal_invitations.review import disable_jit
from apps.student_management.tests.factories import enable_feature
from apps.student_management.tests.portal_helpers import (
    INVITE_KEY,
    PORTAL_FEATURE,
    enrolled_student,
    linked_guardian,
)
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

        ready = {"state": "ready"}
        for path, params in (("", {}), ("", ready), ("/summary", {}), ("/selection", {})):
            answer = timed(
                f"{path or '/'} {params}", lambda p=path, q=params: client.get(f"{url}{p}", q)
            )
            self.assertIn(answer.status_code, (200, 422))

        with tenant_atomic(tenant.id):
            StudentGuardian.objects.filter(student_id=student.pk).update(has_portal_access=False)
        chosen = timed("selection of 5,000", lambda: client.get(f"{url}/selection"))
        items = chosen.json()["data"]["items"]
        sender = send._sender

        def without_jit(**kwargs):
            disable_jit()
            return sender(**kwargs)

        def send_some(batch):
            return Counter(
                send.send_one(item, tenant_id=tenant.id, actor_id=actor.pk) for item in batch
            )

        with mock.patch.object(send_invitation_email, "apply_async"):
            for round_ in range(2):
                part = items[round_ * 600 : (round_ + 1) * 600]
                timed("300 sent, compiling allowed", lambda p=part: send_some(p[:300]))
                with mock.patch.object(send, "_sender", side_effect=without_jit):
                    timed("300 sent, no compiling", lambda p=part: send_some(p[300:]))
