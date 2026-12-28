"""The hourly transport sweep: expiring papers, due work, uncovered routes (transport.md §12)."""

from __future__ import annotations

import datetime
from unittest import mock

from django.conf import settings
from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.staff_management.models import EmploymentStatus
from apps.student_management.tests.portal_helpers import linked_guardian, portal_account
from apps.transport import notifications, reminders
from apps.transport.models import DriverStatus, MaintenanceStatus, Route, VehicleStatus
from apps.transport.tasks import transport_daily_notices
from apps.transport.tests.assignment_base import AssignmentTestCase
from apps.transport.tests.factories import (
    CampusFactory,
    TenantFactory,
    UserFactory,
    VehicleFactory,
    VehicleMaintenanceFactory,
    disable_feature,
    enable_feature,
    grant,
)
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

EXPIRY = "transport.compliance-expiry"
DUE = "transport.vehicle-maintenance-due"
UNCOVERED = "transport.route-uncovered"
ROUTE_CHANGED = "transport.route-changed"
VEHICLE_VIEW = "transport.vehicle.view"
DRIVER_VIEW = "transport.driver.view"
MAINTENANCE_VIEW = "transport.maintenance.view"
MAINTENANCE_UPDATE = "transport.maintenance.update"
ROUTE_VIEW = "transport.route.view"
ROUTE_UPDATE = "transport.route.update"
DAY = datetime.timedelta(days=1)


class ReminderTestCase(AssignmentTestCase):
    def holder(self, *keys: str, tenant=None, **scope):
        user = UserFactory(tenant=tenant or self.tenant)
        grant(user, *keys, **scope)
        return user

    def sweep(self, on: datetime.date | None = None) -> int:
        with tenant_context(self.tenant.id):
            return reminders.send_daily_notices(self.tenant.pk, today=on or self.today)

    def notices(self, event_key: str, tenant=None) -> list[Notification]:
        with tenant_context((tenant or self.tenant).id):
            return list(Notification.objects.filter(event_key=event_key).order_by("created_at"))

    def told(self, event_key: str, tenant=None) -> list:
        return sorted(notice.user_id for notice in self.notices(event_key, tenant))


class ComplianceExpiryTests(ReminderTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.manager = self.holder(VEHICLE_VIEW)

    def test_sweep_twice_sends_once(self) -> None:
        vehicle = self.vehicle(insurance_expiry=self.today + 30 * DAY)

        self.assertEqual((self.sweep(), self.sweep()), (1, 0))

        (notice,) = self.notices(EXPIRY)
        self.assertEqual((notice.user_id, notice.source_id), (self.manager.pk, vehicle.pk))
        self.assertIn(vehicle.registration_no, notice.body)
        self.assertIn((self.today + 30 * DAY).isoformat(), notice.body)
        self.assertEqual(self.reload(vehicle).insurance_alert_stage, 30)

    def test_nothing_is_sent_before_thirty_days(self) -> None:
        self.vehicle(insurance_expiry=self.today + 31 * DAY)

        self.assertEqual(self.sweep(), 0)

    def test_missed_t30_still_sends_before_t7(self) -> None:
        vehicle = self.vehicle(fitness_expiry=self.today + 20 * DAY)

        self.assertEqual(self.sweep(), 1)
        self.assertEqual(self.sweep(self.today + 12 * DAY), 0)
        self.assertEqual(self.sweep(self.today + 14 * DAY), 1)

        self.assertEqual(self.reload(vehicle).fitness_alert_stage, 7)

    def test_an_expiry_first_seen_inside_seven_days_is_told_once(self) -> None:
        self.vehicle(insurance_expiry=self.today - DAY)

        self.assertEqual((self.sweep(), self.sweep()), (1, 0))

    def test_a_vehicles_paper_is_told_on_its_last_day_then_weekly_until_renewed(self) -> None:
        vehicle = self.vehicle(insurance_expiry=self.today + 7 * DAY)
        # Days from now, and whether that day's sweep sends. Day 7 is the expiry day.
        days = {0: 1, 6: 0, 7: 1, 8: 0, 13: 0, 14: 1, 20: 0, 21: 1, 45: 1, 46: 0}

        for day, sent in days.items():
            with self.subTest(day=day):
                self.assertEqual(self.sweep(self.today + day * DAY), sent)

        self.assertEqual(self.reload(vehicle).insurance_alert_stage, -35)

    def test_an_expired_licence_is_not_repeated(self) -> None:
        self.holder(DRIVER_VIEW)
        self.driver(license_expiry=self.today + 7 * DAY)

        sent = [self.sweep(self.today + day * DAY) for day in (0, 7, 14)]

        self.assertEqual(sent, [1, 0, 0])

    def test_renewed_insurance_resets_stage(self) -> None:
        self.allow("transport.vehicle.update", VEHICLE_VIEW)
        vehicle = self.vehicle(insurance_expiry=self.today + 5 * DAY)
        self.sweep()
        renewed = self.today + 365 * DAY
        response = self.client.patch(
            f"/api/v1/vehicles/{vehicle.pk}",
            {"insurance_expiry": renewed.isoformat()},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.content)

        self.assertEqual(self.sweep(), 0)
        self.assertEqual(self.sweep(renewed - 30 * DAY), 1)

    def test_a_retired_vehicle_is_not_reported(self) -> None:
        self.vehicle(insurance_expiry=self.today, status=VehicleStatus.RETIRED)

        self.assertEqual(self.sweep(), 0)

    def test_recipient_must_reach_the_vehicles_campus(self) -> None:
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
        near = self.holder(VEHICLE_VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        self.holder(VEHICLE_VIEW, scope=RecordScope.CAMPUS, scope_ref=other_campus.pk)
        self.vehicle(insurance_expiry=self.today, campus=self.campus)

        self.sweep()

        self.assertEqual(self.told(EXPIRY), sorted([self.manager.pk, near.pk]))

    def test_a_licence_is_told_only_to_those_who_can_read_drivers(self) -> None:
        reader = self.holder(DRIVER_VIEW)
        expiring = {"license_expiry": self.today + 7 * DAY}
        driver = self.driver(**expiring)
        self.driver(status=DriverStatus.INACTIVE, **expiring)
        gone = self.driver(**expiring)
        with tenant_context(self.tenant.id):
            gone.staff.employment_status = EmploymentStatus.TERMINATED
            gone.staff.save(update_fields=["employment_status"])

        self.sweep()

        (notice,) = self.notices(EXPIRY)
        self.assertEqual((notice.user_id, notice.source_id), (reader.pk, driver.pk))

    def test_one_failed_notice_does_not_stop_the_rest(self) -> None:
        first = self.vehicle(registration_no="AAA 1", insurance_expiry=self.today)
        second = self.vehicle(registration_no="BBB 2", insurance_expiry=self.today)
        real = reminders.notify_expiry

        def fail_first(**kwargs):
            if kwargs["source_id"] == first.pk:
                raise RuntimeError
            return real(**kwargs)

        with (
            mock.patch.object(reminders, "notify_expiry", side_effect=fail_first),
            self.assertLogs("apps.transport.reminders", level="ERROR"),
        ):
            self.assertEqual(self.sweep(), 1)

        self.assertIsNone(self.reload(first).insurance_alert_stage)
        self.assertEqual(self.reload(second).insurance_alert_stage, 0)


class MaintenanceDueTests(ReminderTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.manager = self.holder(MAINTENANCE_VIEW)
        self.bus = self.vehicle()

    def done(self, *, ago: int, due_in: int | None, **fields):
        due_on = None if due_in is None else self.today + due_in * DAY
        with tenant_context(self.tenant.id):
            return VehicleMaintenanceFactory(
                **{
                    "tenant": self.tenant,
                    "vehicle": self.bus,
                    "status": MaintenanceStatus.COMPLETED,
                    "performed_on": self.today - ago * DAY,
                    "next_due_on": due_on,
                    **fields,
                }
            )

    def test_due_work_is_told_once(self) -> None:
        job = self.done(ago=180, due_in=0)

        self.assertEqual(self.sweep(self.today - DAY), 0)
        self.assertEqual((self.sweep(), self.sweep(self.today + DAY)), (1, 0))

        (notice,) = self.notices(DUE)
        self.assertEqual((notice.user_id, notice.source_id), (self.manager.pk, job.pk))
        self.assertIn(self.bus.registration_no, notice.body)

    def test_only_the_latest_job_of_each_type_counts(self) -> None:
        self.done(ago=200, due_in=-20)
        self.done(ago=10, due_in=170)
        inspection = self.done(ago=200, due_in=-20, maintenance_type="inspection")

        self.sweep()

        self.assertEqual([notice.source_id for notice in self.notices(DUE)], [inspection.pk])

    def test_a_retired_vehicles_work_is_never_due(self) -> None:
        with tenant_context(self.tenant.id):
            retired = VehicleFactory(tenant=self.tenant, status=VehicleStatus.RETIRED)
        self.done(ago=180, due_in=-1, vehicle=retired)

        self.assertEqual(self.sweep(), 0)

    def test_starting_work_tells_the_other_managers_the_vehicle_is_down(self) -> None:
        self.allow(MAINTENANCE_VIEW, MAINTENANCE_UPDATE)
        with tenant_context(self.tenant.id):
            jobs = [
                VehicleMaintenanceFactory(tenant=self.tenant, vehicle=self.bus) for _ in range(2)
            ]

        for job in jobs:
            with self.captureOnCommitCallbacks(execute=True):
                response = self.client.post(
                    f"/api/v1/vehicle-maintenance/{job.pk}:start", {}, format="json"
                )
            self.assertEqual(response.status_code, 200, response.content)

        # The second job found the vehicle already off the road.
        (notice,) = self.notices(DUE)
        self.assertEqual((notice.user_id, notice.source_id), (self.manager.pk, jobs[0].pk))


class UncoveredRouteTests(ReminderTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.manager = self.holder(ROUTE_VIEW, ROUTE_UPDATE)
        # Whatever day the tests run on is a school day.
        self.calendar()

    def calendar(self, *holidays: dict, working_days=range(7)) -> None:
        academic = {"working_days": list(working_days), "holidays": list(holidays)}
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant, defaults={"academic": academic}
            )

    def test_an_uncovered_route_is_told_once_a_day(self) -> None:
        self.ride()

        self.assertEqual((self.sweep(), self.sweep()), (1, 0))

        (notice,) = self.notices(UNCOVERED)
        self.assertEqual((notice.user_id, notice.source_id), (self.manager.pk, self.line.pk))
        self.assertIn("no vehicle, no driver", notice.body)
        with tenant_context(self.tenant.id):
            Notification.objects.filter(pk=notice.pk).update(created_at=notice.created_at - 2 * DAY)
        self.assertEqual(self.sweep(), 1)

    def test_a_route_that_is_covered_or_empty_is_not_reported(self) -> None:
        vehicle, driver = self.vehicle(), self.driver()
        self.ride()
        self.route()
        with tenant_context(self.tenant.id):
            Route.objects.filter(pk=self.line.pk).update(vehicle=vehicle, driver=driver)

        self.assertEqual(self.sweep(), 0)

    def test_expired_papers_alone_do_not_report_the_route(self) -> None:
        expired = {"insurance_expiry": self.today - DAY, "fitness_expiry": self.today - DAY}
        self.ride(route=self.route(vehicle=self.vehicle(**expired), driver=self.driver()))

        self.sweep()

        self.assertEqual(self.notices(UNCOVERED), [])

    def test_an_uncovered_route_also_names_its_vehicles_expired_papers(self) -> None:
        route = self.route(vehicle=self.vehicle(fitness_expiry=self.today - DAY))
        self.ride(route=route)

        self.sweep()

        (notice,) = self.notices(UNCOVERED)
        self.assertEqual(
            notice.body,
            f"{route.name} cannot run as allocated on {self.today.isoformat()}: no driver."
            " Also: vehicle fitness certificate expired.",
        )

    def test_only_someone_who_can_open_and_change_the_route_is_told(self) -> None:
        self.holder(ROUTE_VIEW)
        self.holder(ROUTE_UPDATE)
        self.ride()

        self.sweep()

        self.assertEqual(self.told(UNCOVERED), [self.manager.pk])

    def test_nothing_is_uncovered_on_a_day_off(self) -> None:
        self.ride()
        today = self.today.isoformat()

        self.calendar(working_days={*range(7)} - {self.today.weekday()})
        self.assertEqual(self.sweep(), 0)
        self.calendar({"name": "Founders Day", "start_date": today})
        self.assertEqual(self.sweep(), 0)

        self.calendar()
        self.assertEqual(self.sweep(), 1)

    def test_a_campus_holiday_silences_only_the_routes_of_that_campus(self) -> None:
        with tenant_context(self.tenant.id):
            open_campus = CampusFactory(tenant=self.tenant)
        closed, running = self.route(campus=self.campus), self.route(campus=open_campus)
        for route in (closed, running, self.line):
            self.ride(route=route)
        self.calendar({"start_date": self.today.isoformat(), "campus_id": str(self.campus.pk)})

        self.sweep()

        # `line` has no campus, so only a holiday of the whole school stops it.
        self.assertCountEqual(
            [notice.source_id for notice in self.notices(UNCOVERED)], [running.pk, self.line.pk]
        )

    def reads_of_a_sweep_that_tells(self, routes: int) -> int:
        """Leaves out the sending: each notice has its own writes and savepoint."""
        with (
            mock.patch.object(reminders, "notify_uncovered") as notify,
            CaptureQueriesContext(connection) as queries,
        ):
            self.assertEqual(self.sweep(), routes)
        self.assertEqual(notify.call_count, routes)
        return sum("SAVEPOINT" not in query["sql"] for query in queries)

    def test_a_sweep_that_tells_more_routes_reads_no_more(self) -> None:
        def add_uncovered_route() -> None:
            vehicle = self.vehicle(status=VehicleStatus.IN_MAINTENANCE)
            driver = self.driver(status=DriverStatus.INACTIVE)
            self.ride(route=self.route(vehicle=vehicle, driver=driver))

        add_uncovered_route()
        # The first sweep also fills the caches.
        self.reads_of_a_sweep_that_tells(1)
        one = self.reads_of_a_sweep_that_tells(1)
        for _ in range(3):
            add_uncovered_route()

        self.assertEqual(self.reads_of_a_sweep_that_tells(4), one)


class DailySweepTests(ReminderTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.at(self.today, hour=reminders.NOTICE_HOURS[0])
        self.other = TenantFactory()
        enable_feature(self.other, "module.transport")
        for tenant in (self.tenant, self.other):
            self.holder(VEHICLE_VIEW, tenant=tenant)
            with tenant_context(tenant.id):
                VehicleFactory(tenant=tenant, insurance_expiry=self.today)

    def at(self, day: datetime.date, *, hour: int) -> None:
        """Set the clock to half past this hour, UTC."""
        moment = datetime.datetime.combine(day, datetime.time(hour, 30), tzinfo=datetime.UTC)
        patcher = mock.patch("django.utils.timezone.now", return_value=moment)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_a_school_is_told_from_five_until_six_in_the_evening_of_its_own_day(self) -> None:
        # Zones without daylight saving time, by their offset from UTC.
        for zone, offset in (("America/Phoenix", -7), ("Asia/Singapore", 8)):
            for hour, sent in ((4, 0), (5, 1), (17, 1), (18, 0)):
                with self.subTest(zone=zone, hour=hour):
                    school = TenantFactory(timezone=zone)
                    enable_feature(school, "module.transport")
                    self.holder(VEHICLE_VIEW, tenant=school)
                    with tenant_context(school.id):
                        VehicleFactory(tenant=school, insurance_expiry=self.today)
                    utc = datetime.datetime.combine(
                        self.today, datetime.time(hour, 30), tzinfo=datetime.UTC
                    ) - datetime.timedelta(hours=offset)
                    self.at(utc.date(), hour=utc.hour)

                    transport_daily_notices()

                    self.assertEqual(len(self.notices(EXPIRY, school)), sent)

    def test_later_passes_of_the_day_repeat_nothing(self) -> None:
        self.holder(ROUTE_VIEW, ROUTE_UPDATE)
        with tenant_context(self.tenant.id):
            TenantSettings.objects.update_or_create(
                tenant=self.tenant, defaults={"academic": {"working_days": list(range(7))}}
            )
        self.ride()
        for hour in reminders.NOTICE_HOURS:
            self.at(self.today, hour=hour)
            transport_daily_notices()

        self.assertEqual(len(self.notices(EXPIRY)), 1)
        self.assertEqual(len(self.notices(UNCOVERED)), 1)

    def test_disabled_tenant_is_skipped(self) -> None:
        disable_feature(self.other, "module.transport")

        result = transport_daily_notices()

        self.assertEqual((result["affected"], result["failed"]), (1, 0))
        self.assertEqual(self.notices(EXPIRY, self.other), [])

    def test_one_failing_tenant_does_not_stop_others(self) -> None:
        real = reminders.is_feature_enabled

        def fail_for_the_first(key, *, tenant_id):
            if tenant_id == self.tenant.pk:
                raise RuntimeError
            return real(key, tenant_id=tenant_id)

        with (
            mock.patch.object(reminders, "is_feature_enabled", side_effect=fail_for_the_first),
            self.assertLogs("core.tenancy.maintenance", level="ERROR"),
        ):
            result = transport_daily_notices()

        self.assertEqual((result["affected"], result["failed"]), (1, 1))
        self.assertEqual(len(self.notices(EXPIRY, self.other)), 1)

    def test_the_sweep_is_on_the_beat_schedule(self) -> None:
        (entry,) = [
            entry
            for entry in settings.CELERY_BEAT_SCHEDULE.values()
            if entry["task"] == "apps.transport.tasks.transport_daily_notices"
        ]

        # Every hour, or a school in another time zone would never be told.
        self.assertEqual(entry["schedule"].hour, set(range(24)))
        # Ticks that piled up while the workers were down are dropped, not run one after another.
        self.assertLess(entry["options"]["expires"], 60 * 60)


class LostRouteChangeTests(ReminderTestCase):
    """A change whose own task never ran (ADR-0077)."""

    def setUp(self) -> None:
        super().setUp()
        child = self.student()
        with tenant_context(self.tenant.id):
            self.parent = portal_account(linked_guardian(self.tenant, child))
        self.ride(child)

    def mark(self, due_at: datetime.datetime) -> None:
        with tenant_context(self.tenant.id):
            Route.objects.filter(pk=self.line.pk).update(families_notice_due_at=due_at)

    def test_any_hourly_pass_sends_it_once(self) -> None:
        # Outside the hours of the staff notices.
        night = datetime.datetime.combine(self.today, datetime.time(2, 30), tzinfo=datetime.UTC)
        minute = datetime.timedelta(minutes=1)
        with mock.patch("django.utils.timezone.now", return_value=night):
            self.mark(night + minute)
            transport_daily_notices()
            self.assertEqual(self.told(ROUTE_CHANGED), [])

            self.mark(night - minute)
            transport_daily_notices()
            transport_daily_notices()

        self.assertEqual(self.told(ROUTE_CHANGED), [self.parent.pk])

    def test_one_that_fails_stays_due_and_does_not_stop_the_staff_notices(self) -> None:
        self.holder(VEHICLE_VIEW)
        self.vehicle(insurance_expiry=self.today)
        morning = datetime.datetime.combine(self.today, datetime.time(5, 30), tzinfo=datetime.UTC)
        self.mark(morning)
        real = notifications.notify

        def fail_for_families(event_key, **kwargs):
            if event_key == ROUTE_CHANGED:
                raise RuntimeError
            return real(event_key, **kwargs)

        with (
            mock.patch("django.utils.timezone.now", return_value=morning),
            mock.patch.object(notifications, "notify", side_effect=fail_for_families),
            self.assertLogs("apps.transport.reminders", level="ERROR"),
        ):
            transport_daily_notices()

        self.assertEqual(self.reload(self.line).families_notice_due_at, morning)
        self.assertEqual(len(self.notices(EXPIRY)), 1)
