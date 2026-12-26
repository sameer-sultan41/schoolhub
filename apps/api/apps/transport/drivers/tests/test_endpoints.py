"""`/drivers`: transport staff records (transport.md §5.2, §11)."""

from __future__ import annotations

import datetime
from decimal import Decimal
from unittest import mock

from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework import status

from apps.attendance.models import LeaveRequest, LeaveStatus, RequesterType
from apps.hr_leave.tests.factories import LeaveTypeFactory
from apps.staff_management.models import EmploymentStatus, Staff
from apps.transport.drivers.services import unavailable_reasons
from apps.transport.drivers.viewset import DriverViewSet
from apps.transport.models import Driver, DriverStatus, TransportRole
from apps.transport.tests.base import TransportAPITestCase
from apps.transport.tests.factories import (
    CampusFactory,
    DriverFactory,
    StaffFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
    grant_default_role,
)
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock

DRIVERS = "/api/v1/drivers"
VIEW = "transport.driver.view"
CREATE = "transport.driver.create"
UPDATE = "transport.driver.update"
STAFF_VIEW = "staff.staff.view"
ALL_KEYS = (VIEW, CREATE, UPDATE, STAFF_VIEW)
DAY = datetime.timedelta(days=1)


class DriverTestCase(TransportAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.today = self.tenant.local_date()
        with tenant_context(self.tenant.id):
            self.campus = CampusFactory(tenant=self.tenant)

    def staff(self, **fields):
        with tenant_context(self.tenant.id):
            return StaffFactory(tenant=self.tenant, **{"campus": self.campus, **fields})

    def driver(self, *, staff=None, **fields) -> Driver:
        staff = staff or self.staff()
        with tenant_context(self.tenant.id):
            return DriverFactory(tenant=self.tenant, staff=staff, **fields)

    def reload(self, driver: Driver) -> Driver:
        with tenant_context(self.tenant.id):
            return Driver.objects.select_related("staff").get(pk=driver.pk)

    def create(self, staff, **fields):
        body = {
            "staff_id": str(staff.pk),
            "transport_role": "driver",
            "license_no": "LIC-1",
            "license_expiry": str(self.today + 365 * DAY),
            **fields,
        }
        return self.client.post(DRIVERS, body, format="json")

    def patch(self, driver: Driver, **fields):
        return self.client.patch(f"{DRIVERS}/{driver.pk}", fields, format="json")


class DriverTests(DriverTestCase):
    def test_create_returns_the_staff_members_name_and_is_audited(self) -> None:
        self.allow(*ALL_KEYS)
        staff = self.staff(first_name="Imran", last_name="Ali")

        response = self.create(staff)

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual((data["staff_name"], data["status"]), ("Imran Ali", "active"))
        entry = AuditLog.objects.get(resource_id=data["id"], action="create")
        self.assertEqual(entry.after["license_no"], "[redacted]")

    def test_each_write_needs_its_own_key(self) -> None:
        driver = self.driver()
        spare = self.staff()
        writes = {
            CREATE: lambda: self.create(spare),
            UPDATE: lambda: self.patch(driver, license_type="HTV"),
        }

        for key, write in writes.items():
            with self.subTest(key=key):
                user = UserFactory(tenant=self.tenant)
                authenticate(self.client, user)
                grant(user, *(other for other in ALL_KEYS if other != key))
                self.assertEqual(write().status_code, status.HTTP_403_FORBIDDEN)

                grant(user, key)
                self.assertIn(write().status_code, (status.HTTP_200_OK, status.HTTP_201_CREATED))

    def test_driver_role_requires_licence_attendant_does_not(self) -> None:
        self.allow(*ALL_KEYS)
        without = {"license_no": "", "license_expiry": None}

        refused = self.create(self.staff(), **without)
        attendant = self.create(self.staff(), transport_role="attendant", **without)
        promoted = self.client.patch(
            f"{DRIVERS}/{attendant.json()['data']['id']}",
            {"transport_role": "driver"},
            format="json",
        )

        self.assertEqual(refused.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(refused), {"license_no", "license_expiry"})
        self.assertEqual(attendant.status_code, status.HTTP_201_CREATED, attendant.json())
        self.assertEqual(promoted.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_the_database_refuses_a_driver_without_a_licence(self) -> None:
        staff = self.staff()

        with self.assertRaises(IntegrityError), transaction.atomic():
            self.driver(staff=staff, license_no="")

    def test_activation_refuses_expired_licence(self) -> None:
        self.allow(*ALL_KEYS)
        lapsed = self.driver(status=DriverStatus.INACTIVE, license_expiry=self.today)

        refused = self.patch(lapsed, status="active")
        renewed = self.patch(lapsed, status="active", license_expiry=str(self.today + DAY))

        self.assertEqual(refused.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(refused), {"license_expiry"})
        self.assertEqual(renewed.status_code, status.HTTP_200_OK, renewed.json())
        self.assertEqual(self.reload(lapsed).status, DriverStatus.ACTIVE)

    def test_a_lapsed_active_driver_can_still_be_corrected_or_deactivated(self) -> None:
        self.allow(*ALL_KEYS)
        driver = self.driver(license_expiry=self.today - DAY)

        self.assertEqual(self.patch(driver, license_type="HTV").status_code, status.HTTP_200_OK)
        self.assertEqual(self.patch(driver, status="inactive").status_code, status.HTTP_200_OK)

    def test_a_new_licence_date_clears_the_alert_stage(self) -> None:
        self.allow(*ALL_KEYS)
        driver = self.driver(license_alert_stage=30)

        self.patch(driver, license_type="HTV")
        self.assertEqual(self.reload(driver).license_alert_stage, 30)
        self.patch(driver, license_expiry=str(self.today + 900 * DAY))

        self.assertIsNone(self.reload(driver).license_alert_stage)

    def test_one_driver_record_per_staff(self) -> None:
        self.allow(*ALL_KEYS)
        staff = self.staff()
        self.driver(staff=staff)

        self.assertEqual(self.create(staff).status_code, status.HTTP_409_CONFLICT)

    def test_exited_staff_cannot_become_driver(self) -> None:
        self.allow(*ALL_KEYS)
        left = self.staff(employment_status=EmploymentStatus.RESIGNED)

        for state in ("active", "inactive"):
            with self.subTest(status=state):
                response = self.create(left, status=state)

                self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
                self.assertEqual(self.field_errors(response), {"staff_id"})

    def test_a_deleted_staff_members_record_cannot_be_activated(self) -> None:
        self.allow(*ALL_KEYS)
        driver = self.driver(
            staff=self.staff(deleted_at=timezone.now()), status=DriverStatus.INACTIVE
        )

        response = self.patch(driver, status="active")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(self.field_errors(response), {"staff_id"})

    def test_today_is_the_schools_date(self) -> None:
        self.allow(*ALL_KEYS)
        # 01:00 on 2 March in Karachi is still 1 March in UTC.
        with school_clock(self.tenant, datetime.datetime(2026, 3, 2, 1)):
            response = self.create(self.staff(), license_expiry="2026-03-02")

        self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_the_staff_member_cannot_be_swapped(self) -> None:
        self.allow(*ALL_KEYS)
        driver = self.driver()

        response = self.patch(driver, staff_id=str(self.staff().pk))

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.field_errors(response), {"staff_id"})

    def test_hr_staff_can_view_not_create(self) -> None:
        driver = self.driver()
        grant_default_role(self.user, "hr_staff")

        listed = self.client.get(DRIVERS)

        self.assertEqual([row["id"] for row in listed.json()["data"]], [str(driver.pk)])
        self.assertEqual(self.create(self.staff()).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(
            self.patch(driver, status="inactive").status_code, status.HTTP_403_FORBIDDEN
        )

    def test_filter_license_expiry_lte(self) -> None:
        self.allow(VIEW)
        due = self.driver(license_expiry=self.today + 30 * DAY)
        self.driver(license_expiry=self.today + 31 * DAY)

        response = self.client.get(DRIVERS, {"license_expiry__lte": self.today + 30 * DAY})

        self.assertEqual([row["id"] for row in response.json()["data"]], [str(due.pk)])

    def test_campus_manager_reaches_only_their_campus(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        grant(self.user, *ALL_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        mine = self.driver()
        hidden = self.driver(staff=self.staff(campus=elsewhere))

        listed = self.client.get(DRIVERS).json()["data"]
        refused = self.create(self.staff(campus=elsewhere))

        self.assertEqual([row["id"] for row in listed], [str(mine.pk)])
        self.assertEqual(
            self.patch(hidden, license_type="X").status_code, status.HTTP_404_NOT_FOUND
        )
        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.field_errors(refused), {"staff_id"})

    def patch_after(self, change, driver: Driver, **fields):
        """PATCH ``driver``, with ``change`` committed between the view's read and the lock."""
        found = DriverViewSet.get_object

        def then_changed(view):
            row = found(view)
            change()
            return row

        with mock.patch.object(DriverViewSet, "get_object", then_changed):
            return self.patch(driver, **fields)

    def test_a_driver_moved_out_of_reach_meanwhile_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        grant(self.user, *ALL_KEYS, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        driver = self.driver()

        response = self.patch_after(
            lambda: Staff.objects.filter(pk=driver.staff_id).update(campus=elsewhere),
            driver,
            status="inactive",
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.reload(driver).status, DriverStatus.ACTIVE)

    def test_the_audit_entry_leaves_out_a_colleagues_change(self) -> None:
        self.allow(VIEW, UPDATE)
        driver = self.driver(license_type="LTV")

        self.patch_after(
            lambda: Driver.objects.filter(pk=driver.pk).update(license_type="HTV"),
            driver,
            status="inactive",
        )

        entry = AuditLog.objects.get(resource_id=driver.pk, action="update")
        self.assertEqual(entry.before["license_type"], "HTV")

    def test_a_wide_create_role_cannot_name_staff_its_holder_may_not_read(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        self.allow(VIEW, CREATE)
        grant(self.user, STAFF_VIEW, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)

        refused = self.create(self.staff(campus=elsewhere))
        allowed = self.create(self.staff())

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.field_errors(refused), {"staff_id"})
        self.assertEqual(allowed.status_code, status.HTTP_201_CREATED, allowed.json())

    def test_an_edit_may_send_back_a_staff_id_the_caller_cannot_read(self) -> None:
        self.allow(VIEW, UPDATE)
        driver = self.driver()

        response = self.patch(driver, staff_id=str(driver.staff_id), license_type="HTV")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())


class UnavailableReasonsTests(DriverTestCase):
    def leave(self, staff, start, end, *, state=LeaveStatus.APPROVED) -> None:
        with tenant_context(self.tenant.id):
            LeaveRequest.objects.create(
                tenant=self.tenant,
                requester_type=RequesterType.STAFF,
                staff=staff,
                submitted_by=self.user.pk,
                leave_type=LeaveTypeFactory(tenant=self.tenant),
                start_date=start,
                end_date=end,
                days_count=Decimal("1"),
                reason="Family",
                status=state,
            )

    def reasons(self, driver: Driver, on: datetime.date) -> list[str]:
        fresh = self.reload(driver)
        with tenant_context(self.tenant.id):
            return [str(reason) for reason in unavailable_reasons([fresh], on=on)[driver.pk]]

    def test_on_leave_boundaries(self) -> None:
        driver = self.driver()
        first, last = self.today + 5 * DAY, self.today + 7 * DAY
        self.leave(driver.staff, first, last)

        self.assertEqual(self.reasons(driver, first - DAY), [])
        self.assertEqual(self.reasons(driver, first), ["on_leave"])
        self.assertEqual(self.reasons(driver, last), ["on_leave"])
        self.assertEqual(self.reasons(driver, last + DAY), [])

    def test_pending_leave_does_not_count(self) -> None:
        driver = self.driver()
        self.leave(driver.staff, self.today, self.today, state=LeaveStatus.PENDING)

        self.assertEqual(self.reasons(driver, self.today), [])

    def test_a_licence_is_good_through_its_expiry_day(self) -> None:
        driver = self.driver(license_expiry=self.today)

        self.assertEqual(self.reasons(driver, self.today), [])
        self.assertEqual(self.reasons(driver, self.today + DAY), ["license_expired"])

    def test_an_attendants_old_licence_does_not_count(self) -> None:
        attendant = self.driver(
            transport_role=TransportRole.ATTENDANT, license_expiry=self.today - DAY
        )

        self.assertEqual(self.reasons(attendant, self.today), [])

    def test_inactive_and_exited_are_both_reported(self) -> None:
        staff = self.staff(employment_status=EmploymentStatus.TERMINATED)
        driver = self.driver(staff=staff, status=DriverStatus.INACTIVE)

        self.assertEqual(self.reasons(driver, self.today), ["inactive", "staff_exited"])

    def test_a_deleted_staff_member_counts_as_exited(self) -> None:
        driver = self.driver(staff=self.staff(deleted_at=timezone.now()))

        self.assertEqual(self.reasons(driver, self.today), ["staff_exited"])

    def test_many_drivers_take_one_query(self) -> None:
        for _ in range(3):
            self.driver()
        with tenant_context(self.tenant.id):
            drivers = list(Driver.objects.select_related("staff"))
            with self.assertNumQueries(1):
                found = unavailable_reasons(drivers, on=self.today)

        self.assertEqual(found, {driver.pk: [] for driver in drivers})


class DriverCrossTenantTests(DriverTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*ALL_KEYS)
        other = TenantFactory()
        enable_feature(other, "module.transport")
        with tenant_context(other.id):
            self.foreign_staff = StaffFactory(tenant=other, campus=CampusFactory(tenant=other))
            self.foreign = DriverFactory(tenant=other, staff=self.foreign_staff)

    def test_cross_tenant_driver_is_404(self) -> None:
        self.assertEqual(
            self.client.get(f"{DRIVERS}/{self.foreign.pk}").status_code, status.HTTP_404_NOT_FOUND
        )
        self.assertEqual(
            self.patch(self.foreign, status="inactive").status_code, status.HTTP_404_NOT_FOUND
        )
        self.assertEqual(self.client.get(DRIVERS).json()["data"], [])

    def test_other_tenants_staff_id_is_refused(self) -> None:
        response = self.create(self.foreign_staff)

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.field_errors(response), {"staff_id"})
