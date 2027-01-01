"""`GET /routes/{id}/manifest`: who rides a run on a day (transport.md §13)."""

from __future__ import annotations

import datetime
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.student_management.tests.factories import EmergencyContactFactory
from apps.transport.models import AssignmentStatus, Route, RouteStop
from apps.transport.routes.manifest import MANIFEST_COLUMNS
from apps.transport.tests.assignment_base import DAY, AssignmentTestCase
from apps.transport.tests.factories import (
    CampusFactory,
    UserFactory,
    authenticate,
    grant,
    grant_default_role,
)
from apps.transport.tests.route_base import ROUTES, UPDATE, VIEW
from core.rbac.models import RecordScope
from core.rbac.permissions import effective_permission_keys
from core.tenancy.context import tenant_context

REPORT_VIEW = "transport.report.view"


class ManifestTests(AssignmentTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, REPORT_VIEW)

    def manifest(self, route: Route | None = None, **params):
        return self.client.get(
            f"{ROUTES}/{(route or self.line).pk}/manifest", {"shift": "morning", **params}
        )

    def read(self, **params) -> dict:
        response = self.manifest(**params)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]

    def names(self, **params) -> list[str]:
        return [row["student_name"] for row in self.read(**params)["riders"]]

    def set_stop(self, stop: RouteStop, **fields) -> None:
        with tenant_context(self.tenant.id):
            RouteStop.objects.filter(pk=stop.pk).update(**fields)

    def test_riders_are_listed_in_stop_order_with_the_first_contacts_phone(self) -> None:
        self.set_stop(self.gate, sequence=2, pickup_time=datetime.time(7, 20))
        early = self.stop(self.line, name="Bridge", sequence=1, pickup_time=datetime.time(7, 0))
        ali = self.student(first_name="Ali", last_name="Khan")
        sara = self.student(first_name="Sara", last_name="Noor")
        with tenant_context(self.tenant.id):
            for priority, phone in ((2, "+922222"), (1, "+921111")):
                EmergencyContactFactory(
                    tenant=self.tenant, student=sara, priority=priority, phone=phone
                )
        self.ride(ali)
        self.ride(sara, pickup_stop=early)

        manifest = self.read()

        self.assertEqual(manifest["date"], self.today.isoformat())
        first, second = manifest["riders"]
        self.assertEqual(
            (first["student_name"], first["stop_name"], first["time"], first["emergency_phone"]),
            ("Sara Noor", "Bridge", "07:00:00", "+921111"),
        )
        self.assertEqual(first["class_name"], self.school_class.name)
        self.assertTrue(first["section_name"])
        self.assertEqual((second["student_name"], second["emergency_phone"]), ("Ali Khan", None))
        self.assertEqual(set(first), set(MANIFEST_COLUMNS))

    def test_afternoon_manifest_uses_drop_stop(self) -> None:
        # The bus drops in reverse, so the last pickup stop comes first.
        self.set_stop(self.gate, sequence=1, drop_time=datetime.time(15, 0))
        market = self.stop(self.line, name="Market", sequence=2, drop_time=datetime.time(14, 30))
        stays = self.student(first_name="Ali", last_name="Khan")
        moves = self.student(first_name="Sara", last_name="Noor")
        self.ride(stays)
        self.ride(moves, drop_stop=market)

        riders = self.read(shift="afternoon")["riders"]

        self.assertEqual(
            [(row["student_name"], row["stop_name"], row["time"]) for row in riders],
            [("Sara Noor", "Market", "14:30:00"), ("Ali Khan", "Gate", "15:00:00")],
        )

    def test_manifest_for_past_date_shows_riders_of_that_day(self) -> None:
        last_week = self.today - 7 * DAY
        gone = self.student(first_name="Gone", last_name="Then")
        new = self.student(first_name="New", last_name="Now")
        asked = self.student(first_name="Asked", last_name="Only")
        self.ride(gone, end_date=last_week, status=AssignmentStatus.ENDED)
        self.ride(new, start_date=self.today)
        self.ride(asked, status=AssignmentStatus.PENDING)

        self.assertEqual(self.names(date=last_week.isoformat()), ["Gone Then"])
        self.assertEqual(self.names(), ["New Now"])

    def test_the_crew_open_todays_riders_only(self) -> None:
        for slot in ("driver", "attendant"):
            user = self.sign_in(VIEW)
            mine = self.route(**{slot: getattr(self, slot)(user=user)})
            for days in (-1, 1):
                day = (self.today + days * DAY).isoformat()
                for file_format in ("json", "pdf"):
                    with self.subTest(slot=slot, days=days, format=file_format):
                        refused = self.manifest(mine, date=day, format=file_format)
                        self.assert_refused(refused, 400, "date")
            with self.subTest(slot=slot, day="today"):
                today = self.manifest(mine, date=self.today.isoformat())
                self.assertEqual(today.status_code, 200, today.content)

    def test_a_managing_or_report_key_opens_any_day_even_for_the_driver(self) -> None:
        self.ride()
        yesterday = (self.today - DAY).isoformat()
        for key in (UPDATE, REPORT_VIEW):
            for drives in (False, True):
                with self.subTest(key=key, drives=drives):
                    user = self.sign_in(VIEW, key)
                    driver = self.driver(user=user) if drives else None
                    with tenant_context(self.tenant.id):
                        Route.objects.filter(pk=self.line.pk).update(driver=driver)

                    self.assertEqual(len(self.names(date=yesterday)), 1)

    def test_managing_another_campus_does_not_open_other_days_of_ones_own_run(self) -> None:
        with tenant_context(self.tenant.id):
            far = CampusFactory(tenant=self.tenant)
        user = self.sign_in(VIEW)
        grant(user, UPDATE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        driven = self.route(campus=far, driver=self.driver(user=user))
        managed = self.route(campus=self.campus)
        yesterday = (self.today - DAY).isoformat()

        self.assert_refused(self.manifest(driven, date=yesterday), 400, "date")
        self.assertEqual(self.manifest(managed, date=yesterday).status_code, 200)

    def test_driver_cannot_open_other_manifest(self) -> None:
        user = UserFactory(tenant=self.tenant)
        driver = self.driver(user=user)
        mine = self.route()
        with tenant_context(self.tenant.id):
            Route.objects.filter(pk=mine.pk).update(driver=driver)
        grant(user, VIEW)
        authenticate(self.client, user)

        self.assertEqual(self.manifest(mine).status_code, 200)
        self.assertEqual(self.manifest().status_code, 404)

    def test_the_default_driver_role_reads_its_riders_without_the_student_key(self) -> None:
        user = UserFactory(tenant=self.tenant)
        driver = self.driver(user=user)
        with tenant_context(self.tenant.id):
            Route.objects.filter(pk=self.line.pk).update(driver=driver)
        self.ride(self.student(first_name="Ali", last_name="Khan"))
        grant_default_role(user, "transport_staff")
        authenticate(self.client, user)

        self.assertEqual(self.names(), ["Ali Khan"])
        self.assertNotIn("students.student.view", effective_permission_keys(user))

    def test_guardian_refused_on_their_child_route_manifest(self) -> None:
        self.ride()
        user = UserFactory(tenant=self.tenant)
        grant(user, VIEW, REPORT_VIEW, is_restricted_principal=True)
        authenticate(self.client, user)

        self.assertEqual(self.manifest().status_code, 403)

    def test_a_shift_the_route_does_not_run_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            Route.objects.filter(pk=self.line.pk).update(shift="afternoon")

        self.assert_refused(self.manifest(), 422, "shift")
        self.assertEqual(self.manifest(shift="afternoon").status_code, 200)
        self.assert_refused(self.manifest(shift="both"), 400, "shift")

    def test_manifest_escapes_student_name_html(self) -> None:
        self.ride(self.student(first_name="<b>Ali</b>", last_name="Khan"))

        with mock.patch(
            "apps.transport.routes.manifest.render_pdf", return_value=b"%PDF"
        ) as render:
            response = self.manifest(format="pdf")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "application/pdf")
        (page,) = render.call_args.args
        self.assertIn("&lt;b&gt;Ali&lt;/b&gt; Khan", page)
        self.assertNotIn("<b>Ali", page)

    def test_the_number_of_queries_does_not_grow_with_the_riders(self) -> None:
        self.ride()
        self.read()
        with CaptureQueriesContext(connection) as one:
            self.read()
        for _ in range(3):
            self.ride()

        with self.assertNumQueries(len(one)):
            self.read()
