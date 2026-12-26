"""`POST /routes/{id}:report-delay` (transport.md §12)."""

from __future__ import annotations

import uuid

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.transport.models import AssignmentStatus, Route
from apps.transport.tasks import send_delay_notices
from apps.transport.tests.assignment_base import DAY
from apps.transport.tests.factories import UserFactory, authenticate, grant
from apps.transport.tests.route_base import ROUTES, VIEW, locked_tables
from apps.transport.tests.test_notifications import NoticeTestCase
from core.audit.models import AuditLog
from core.idempotency.models import IdempotencyRecord
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

ALERT = "transport.trip-alert"
REPORT = "transport.trip-alert.create"


class DelayTests(NoticeTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(REPORT)

    def report(self, route: Route | None = None, *, key: str | None = None, **body):
        return self.client.post(
            f"{ROUTES}/{(route or self.line).pk}:report-delay",
            {"shift": "morning", "minutes": 20, "reason": "traffic", **body},
            format="json",
            headers={"Idempotency-Key": key or str(uuid.uuid4())},
        )

    def test_delay_reaches_todays_riders_only(self) -> None:
        self.ride(self.child)
        elsewhere, tomorrow, asked = (self.student() for _ in range(3))
        self.ride(elsewhere, self.route())
        self.ride(tomorrow, start_date=self.today + DAY)
        self.ride(asked, status=AssignmentStatus.PENDING)
        for student in (elsewhere, tomorrow, asked):
            self.guardian_of(student)

        response = self.send(self.report)

        self.assertEqual(response.json()["data"], {"riders": 1})
        self.assertEqual(self.told(ALERT), [self.parent.pk])
        with tenant_context(self.tenant.id):
            notice = Notification.objects.get(event_key=ALERT)
            audit = AuditLog.objects.get(action="report_delay")
        for part in (self.line.name, "morning", "20 minutes", "Traffic"):
            self.assertIn(part, notice.body)
        self.assertEqual(audit.after["minutes"], 20)

    def test_a_parent_of_two_riders_is_told_once(self) -> None:
        sibling = self.student()
        both = self.guardian_of(self.child, sibling)
        self.ride(self.child)
        self.ride(sibling)

        self.send(self.report)

        self.assertEqual(self.told(ALERT), sorted([self.parent.pk, both.pk]))

    def test_repeat_delay_with_same_key_sends_once(self) -> None:
        self.ride(self.child)
        key = str(uuid.uuid4())

        first = self.send(lambda: self.report(key=key))
        again = self.send(lambda: self.report(key=key))

        self.assertEqual(again.json()["data"], first.json()["data"])
        self.assertEqual(self.told(ALERT), [self.parent.pk])
        self.send(self.report)
        self.assertEqual(self.told(ALERT), [self.parent.pk] * 2)

    def test_two_requests_with_one_key_at_once_tell_families_once(self) -> None:
        """The second one ran before the first had stored its answer."""
        self.ride(self.child)
        key = str(uuid.uuid4())

        self.send(lambda: self.report(key=key))
        with tenant_context(self.tenant.id):
            IdempotencyRecord.objects.all().delete()
        self.send(lambda: self.report(key=key))

        self.assertEqual(self.told(ALERT), [self.parent.pk])

    def test_a_delivery_waits_for_another_of_the_same_report(self) -> None:
        self.ride(self.child)

        with CaptureQueriesContext(connection) as captured:
            self.send(self.report)

        self.assertIn("routes", locked_tables(captured))

    def test_a_delay_is_reported_on_a_day_off_too(self) -> None:
        self.ride(self.child)
        holiday = {"start_date": self.today.isoformat()}
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant, defaults={"academic": {"holidays": [holiday]}}
            )

        self.send(self.report)

        self.assertEqual(self.told(ALERT), [self.parent.pk])

    def test_a_repeated_delivery_tells_nobody_twice(self) -> None:
        self.ride(self.child)

        for _ in range(2):
            send_delay_notices(
                tenant_id=str(self.tenant.pk),
                route_id=str(self.line.pk),
                report_id="7d0f4a52-3a52-4c8f-9d2e-0f6f4f1f3c11",
                on=self.today.isoformat(),
                shift="morning",
                minutes=20,
                reason="traffic",
            )

        self.assertEqual(self.told(ALERT), [self.parent.pk])

    def test_the_key_is_required(self) -> None:
        self.ride(self.child)

        response = self.client.post(
            f"{ROUTES}/{self.line.pk}:report-delay",
            {"shift": "morning", "minutes": 20, "reason": "traffic"},
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["error"]["code"], "idempotency_key_required")

    def test_driver_can_report_only_own_route(self) -> None:
        user = UserFactory(tenant=self.tenant)
        driver = self.driver(user=user)
        mine, other = self.route(), self.route()
        with tenant_context(self.tenant.id):
            Route.objects.filter(pk=mine.pk).update(driver=driver)
        grant(user, VIEW, REPORT)
        authenticate(self.client, user)

        self.assertEqual(self.report(mine).status_code, 200)
        self.assertEqual(self.report(other).status_code, 404)

    def test_the_reporting_key_is_needed_and_keeps_its_campus(self) -> None:
        self.sign_in(VIEW, "transport.route.update")
        self.assertEqual(self.report().status_code, 403)
        far = self.route(campus=self.campus)
        user = self.sign_in(VIEW, "transport.route.update")
        grant(user, REPORT, scope=RecordScope.CAMPUS, scope_ref=uuid.uuid4())

        self.assertEqual(self.report(far).status_code, 404)

    def test_the_form_takes_a_listed_reason_and_a_sensible_delay(self) -> None:
        for field, value in (("reason", "The driver overslept"), ("minutes", 4), ("minutes", 181)):
            with self.subTest(field=field, value=value):
                self.assert_refused(self.report(**{field: value}), 400, field)
        with tenant_context(self.tenant.id):
            Route.objects.filter(pk=self.line.pk).update(shift="afternoon")

        self.assert_refused(self.report(shift="morning"), 422, "shift")
        self.assertEqual(self.report(shift="afternoon").status_code, 200)
