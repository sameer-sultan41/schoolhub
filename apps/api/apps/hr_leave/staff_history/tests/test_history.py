"""`GET /staff/{id}/history` and `services.timeline`."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.utils import timezone
from rest_framework import status

from apps.attendance.models import (
    LeaveRequest,
    LeaveStatus,
    RequesterType,
    StaffAttendance,
    StaffAttendanceStatus,
)
from apps.hr_leave.staff_history import services
from apps.hr_leave.staff_history.serializers import AttendanceMonthDetailSerializer
from apps.hr_leave.tests.base import KARACHI, HrAPITestCase
from apps.hr_leave.tests.factories import (
    CampusFactory,
    LeaveTypeFactory,
    StaffFactory,
    UserFactory,
    authenticate,
    disable_feature,
    enable_feature,
    grant,
)
from apps.staff_management.models import EmploymentStatus
from apps.staff_management.tests.factories import (
    DesignationFactory,
    FileFactory,
    StaffDocumentFactory,
    StaffQualificationFactory,
)
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context
from core.tenancy.models import Tenant

HISTORY = "hr.staff-history.view"
STAFF_VIEW = "staff.staff.view"
QUALIFICATION_VIEW = "staff.qualification.view"
DOCUMENT_VIEW = "staff.document.view"
# With the view keys, these reach a colleague's records rather than only your own.
MANAGE = ("staff.qualification.verify", "staff.document.manage")


def url(staff) -> str:
    return f"/api/v1/staff/{staff.pk}/history"


class StaffHistoryTestCase(HrAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        # Qualification and document events also need staff-management on.
        enable_feature(self.tenant, "module.staff")
        self.allow(HISTORY, STAFF_VIEW, QUALIFICATION_VIEW, DOCUMENT_VIEW, *MANAGE)
        with tenant_context(self.tenant.id):
            self.leave_type = LeaveTypeFactory(tenant=self.tenant, name="Casual")

    def add_events(self, staff, *, count: int) -> None:
        """`count` events of every kind the database holds, for `staff`."""
        today = timezone.localdate()
        with tenant_context(self.tenant.id):
            for n in range(count):
                StaffQualificationFactory(tenant=self.tenant, staff=staff)
                StaffDocumentFactory(
                    tenant=self.tenant, staff=staff, file=FileFactory(tenant=self.tenant)
                )
                LeaveRequest.objects.create(
                    tenant=self.tenant,
                    requester_type=RequesterType.STAFF,
                    staff=staff,
                    leave_type=self.leave_type,
                    start_date=datetime.date(2025, 1, 6 + n),
                    end_date=datetime.date(2025, 1, 6 + n),
                    days_count=Decimal("1.0"),
                    reason="Approved.",
                    submitted_by=uuid.uuid4(),
                    status=LeaveStatus.APPROVED,
                    decided_at=timezone.now(),
                )
                StaffAttendance.objects.create(
                    tenant=self.tenant,
                    staff=staff,
                    attendance_date=today.replace(day=1) - datetime.timedelta(days=n * 31),
                    status=StaffAttendanceStatus.PRESENT,
                    marked_by=uuid.uuid4(),
                )
                AuditLog.objects.create(
                    tenant=self.tenant,
                    action="update",
                    resource_type="staff_management.staff",
                    resource_id=staff.pk,
                    before={"designation_id": None, "department_id": None},
                    after={"designation_id": str(uuid.uuid4()), "department_id": str(uuid.uuid4())},
                )

    def zone(self) -> ZoneInfo:
        return ZoneInfo(self.tenant.timezone)

    def kinds(self, response) -> list[str]:
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        return [event["kind"] for event in response.json()["data"]]


class TimelineTests(StaffHistoryTestCase):
    def test_history_uses_constant_queries(self) -> None:
        """One query per source (audit, qualifications, documents, leave, attendance)."""
        for count in (1, 4):
            with self.subTest(count=count):
                with tenant_context(self.tenant.id):
                    staff = StaffFactory(tenant=self.tenant, campus=self.campus)
                self.add_events(staff, count=count)

                with tenant_context(self.tenant.id), self.assertNumQueries(5):
                    events = services.timeline(staff, zone=self.zone())

                self.assertEqual(
                    sum(event["kind"] == "qualification_added" for event in events), count
                )
                self.assertEqual(
                    sum(event["kind"] == "designation_changed" for event in events), count
                )

    def test_every_kind_is_served_in_date_order(self) -> None:
        self.allow("staff.staff.update")  # shows the reason they left
        with tenant_context(self.tenant.id):
            self.staff.exit_date = timezone.localdate()
            self.staff.exit_reason = "Moved city."
            self.staff.employment_status = EmploymentStatus.RESIGNED
            self.staff.save(
                update_fields=["exit_date", "exit_reason", "employment_status", "updated_at"]
            )
        self.add_events(self.staff, count=1)

        response = self.client.get(url(self.staff))

        kinds = self.kinds(response)
        self.assertEqual(set(kinds), set(services.KINDS))
        self.assertEqual(kinds[0], "joined")
        self.assertEqual(kinds[-1], "exited")
        dates = [event["date"] for event in response.json()["data"]]
        self.assertEqual(dates, sorted(dates))
        exited = response.json()["data"][-1]["detail"]
        self.assertEqual(exited, {"reason": "Moved city.", "employment_status": "resigned"})

    def test_the_reason_they_left_is_hidden_as_the_staff_record_hides_it(self) -> None:
        with tenant_context(self.tenant.id):
            self.staff.exit_date = timezone.localdate()
            self.staff.exit_reason = "Moved city."
            self.staff.employment_status = EmploymentStatus.RESIGNED
            self.staff.save()

        response = self.client.get(url(self.staff))

        self.assertEqual(self.kinds(response)[-1], "exited")
        exited = response.json()["data"][-1]["detail"]
        self.assertEqual(exited, {"reason": None, "employment_status": "resigned"})

    def test_a_late_evening_decision_is_dated_on_the_school_date(self) -> None:
        """22:00 UTC on 6 January is 03:00 on 7 January in Karachi."""
        Tenant.objects.filter(pk=self.tenant.pk).update(timezone=str(KARACHI))
        with tenant_context(self.tenant.id):
            LeaveRequest.objects.create(
                tenant=self.tenant,
                requester_type=RequesterType.STAFF,
                staff=self.staff,
                leave_type=self.leave_type,
                start_date=datetime.date(2025, 1, 13),
                end_date=datetime.date(2025, 1, 13),
                days_count=Decimal("1.0"),
                reason="Approved.",
                submitted_by=uuid.uuid4(),
                status=LeaveStatus.APPROVED,
                decided_at=datetime.datetime(2025, 1, 6, 22, tzinfo=datetime.UTC),
            )

        response = self.client.get(url(self.staff))

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        leave = [e for e in response.json()["data"] if e["kind"] == "leave_approved"]
        self.assertEqual([event["date"] for event in leave], ["2025-01-07"])

    def test_attendance_month_counts_each_status_and_stops_at_twelve_months(self) -> None:
        this_month = timezone.localdate().replace(day=1)
        # Last month: the timeline stops at today, so this month's first days may not have come.
        month = (this_month - datetime.timedelta(days=1)).replace(day=1)
        too_old = this_month - datetime.timedelta(days=366)
        with tenant_context(self.tenant.id):
            for offset, state in enumerate(
                (StaffAttendanceStatus.PRESENT, StaffAttendanceStatus.PRESENT, "absent")
            ):
                StaffAttendance.objects.create(
                    tenant=self.tenant,
                    staff=self.staff,
                    attendance_date=month + datetime.timedelta(days=offset),
                    status=state,
                    marked_by=uuid.uuid4(),
                )
            StaffAttendance.objects.create(
                tenant=self.tenant,
                staff=self.staff,
                attendance_date=too_old,
                status=StaffAttendanceStatus.ABSENT,
                marked_by=uuid.uuid4(),
            )
            events = [
                e
                for e in services.timeline(self.staff, zone=self.zone())
                if e["kind"] == "attendance_month"
            ]

        self.assertEqual([event["date"] for event in events], [month])
        self.assertEqual(events[0]["detail"]["present"], 2)
        self.assertEqual(events[0]["detail"]["absent"], 1)

    def test_the_month_detail_names_every_staff_status(self) -> None:
        self.assertEqual(
            set(AttendanceMonthDetailSerializer().fields), set(StaffAttendanceStatus.values)
        )

    def test_a_designation_change_through_staff_patch_is_an_event(self) -> None:
        """The audit row `PATCH /staff/{id}` really writes is what the timeline reads."""
        enable_feature(self.tenant, "module.staff")
        self.allow("staff.staff.update")
        with tenant_context(self.tenant.id):
            before = DesignationFactory(tenant=self.tenant, name="Teacher")
            after = DesignationFactory(tenant=self.tenant, name="Senior Teacher")
            self.staff.designation = before
            self.staff.save(update_fields=["designation", "updated_at"])

        patched = self.client.patch(
            f"/api/v1/staff/{self.staff.pk}", {"designation_id": str(after.pk)}, format="json"
        )
        self.assertEqual(patched.status_code, status.HTTP_200_OK, patched.json())

        events = [
            event
            for event in self.client.get(url(self.staff)).json()["data"]
            if event["kind"] in ("designation_changed", "department_changed")
        ]
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["kind"], "designation_changed")
        self.assertEqual(
            events[0]["detail"],
            {
                "from_id": str(before.pk),
                "from_name": "Teacher",
                "to_id": str(after.pk),
                "to_name": "Senior Teacher",
                "changed_by": str(self.user.pk),
            },
        )


class HistoryAccessTests(StaffHistoryTestCase):
    def as_new_user(self, *grants: tuple[tuple[str, ...], str, object]) -> None:
        user = UserFactory(tenant=self.tenant)
        for keys, scope, ref in grants:
            grant(user, *keys, scope=scope, scope_ref=ref)
        authenticate(self.client, user)
        self.reader = user

    def test_history_campus_a_holder_cannot_read_campus_b_staff(self) -> None:
        with tenant_context(self.tenant.id):
            campus_b = CampusFactory(tenant=self.tenant)
            staff_b = StaffFactory(tenant=self.tenant, campus=campus_b)
        campus_a = (RecordScope.CAMPUS, self.campus.pk)
        everywhere = (RecordScope.ALL, None)
        mixes = {
            "both keys on campus A": [((HISTORY, STAFF_VIEW), *campus_a)],
            "history on A, staff view everywhere": [
                ((HISTORY,), *campus_a),
                ((STAFF_VIEW,), *everywhere),
            ],
            "staff view on A, history everywhere": [
                ((STAFF_VIEW,), *campus_a),
                ((HISTORY,), *everywhere),
            ],
        }
        for name, grants in mixes.items():
            with self.subTest(name):
                self.as_new_user(*grants)

                self.assertEqual(self.client.get(url(staff_b)).status_code, 404)
                self.assertEqual(self.client.get(url(self.staff)).status_code, 200)

    def test_the_history_key_alone_reads_no_staff(self) -> None:
        self.as_new_user(((HISTORY,), RecordScope.ALL, None))

        self.assertEqual(self.client.get(url(self.staff)).status_code, 404)

    def test_without_the_history_key_403(self) -> None:
        self.as_new_user(((STAFF_VIEW,), RecordScope.ALL, None))

        self.assertEqual(self.client.get(url(self.staff)).status_code, 403)

    def test_qualifications_and_documents_need_their_own_keys(self) -> None:
        self.add_events(self.staff, count=1)
        self.as_new_user(((HISTORY, STAFF_VIEW), RecordScope.ALL, None))

        kinds = self.kinds(self.client.get(url(self.staff)))

        self.assertNotIn("qualification_added", kinds)
        self.assertNotIn("document_added", kinds)
        self.assertIn("leave_approved", kinds)

    def test_the_view_keys_alone_show_only_your_own_qualifications_and_documents(self) -> None:
        """Every staff member holds both view keys, for their own record."""
        with tenant_context(self.tenant.id):
            mine = StaffFactory(tenant=self.tenant, campus=self.campus)
        self.add_events(self.staff, count=1)
        self.add_events(mine, count=1)
        keys = (HISTORY, STAFF_VIEW, QUALIFICATION_VIEW, DOCUMENT_VIEW)
        self.as_new_user((keys, RecordScope.ALL, None))
        with tenant_context(self.tenant.id):
            mine.user_id = self.reader.pk
            mine.save(update_fields=["user_id"])
        guarded = {"qualification_added", "document_added"}

        self.assertFalse(set(self.kinds(self.client.get(url(self.staff)))) & guarded)
        self.assertEqual(set(self.kinds(self.client.get(url(mine)))) & guarded, guarded)

    def test_qualifications_and_documents_hidden_while_staff_module_off(self) -> None:
        """Staff-management answers 403 `module_disabled` for both records while it is off,
        so the timeline drops them too, whatever keys the caller holds."""
        self.add_events(self.staff, count=1)
        disable_feature(self.tenant, "module.staff")

        kinds = self.kinds(self.client.get(url(self.staff)))

        self.assertNotIn("qualification_added", kinds)
        self.assertNotIn("document_added", kinds)
        self.assertIn("leave_approved", kinds)
        enable_feature(self.tenant, "module.staff")
        kinds = self.kinds(self.client.get(url(self.staff)))
        self.assertIn("qualification_added", kinds)
        self.assertIn("document_added", kinds)

    def test_both_modules_must_be_on(self) -> None:
        for flag in ("module.hr", "module.attendance"):
            with self.subTest(flag=flag):
                disable_feature(self.tenant, flag)

                response = self.client.get(url(self.staff))

                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
                self.assertEqual(response.json()["error"]["code"], "module_disabled")
                enable_feature(self.tenant, flag)
