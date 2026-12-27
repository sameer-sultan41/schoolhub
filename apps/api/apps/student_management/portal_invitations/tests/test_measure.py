"""Throwaway: how long 5,000 guardians take. Never merged."""

from __future__ import annotations

import sys
import time
from collections import Counter

from django.db import connection
from django.test import TransactionTestCase
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from apps.school_organization.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.student_management.models import Guardian, Student, StudentEnrollment, StudentGuardian
from apps.student_management.portal_invitations.review import with_invite_state
from apps.student_management.tests.factories import enable_feature
from apps.student_management.tests.portal_helpers import (
    INVITE_KEY,
    PORTAL_FEATURE,
    enrolled_student,
    linked_guardian,
)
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

        def show(label, path, explain, **params):
            with CaptureQueriesContext(connection) as captured:
                timed(label, lambda: client.get(f"{url}{path}", params))
            for query in captured.captured_queries:
                if float(query["time"]) < 0.1:
                    continue
                print(f"MEASURE   sql {query['time']}s", file=sys.stderr)
                for jit in ("on", "off") if explain else ():
                    with tenant_atomic(tenant.id), connection.cursor() as cursor:
                        cursor.execute(f"SET LOCAL jit = {jit}")
                        cursor.execute("EXPLAIN (ANALYZE, BUFFERS OFF) " + query["sql"])
                        for (line,) in cursor.fetchall():
                            print(f"MEASURE     {jit}| {line[:170]}", file=sys.stderr)
            sys.stderr.flush()

        for explain in (False, True):
            show("list, no filter", "", False)
            show("list state=ready", "", explain, state="ready")
            show("summary", "/summary", explain)

        def rows():
            with tenant_atomic(tenant.id):
                return Counter(
                    with_invite_state(Guardian.objects.all(), tenant_id=tenant.id)
                    .order_by()
                    .values_list("invite_state", "invite_problem")
                )

        print(timed("summary counted in python", rows), file=sys.stderr, flush=True)
