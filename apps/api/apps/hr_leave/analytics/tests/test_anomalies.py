"""AI-HRL-01: the three anomaly rules and `GET /hr-anomalies` (hr-leave.md §14, ADR-0044)."""

from __future__ import annotations

import datetime
import uuid
from decimal import Decimal

from django.utils import timezone
from rest_framework import status

from apps.attendance.models import (
    LeaveAppliesTo,
    LeaveRequest,
    LeaveStatus,
    RequesterType,
    StaffAttendance,
    StaffAttendanceStatus,
)
from apps.attendance.tests.factories import configure_academic, holiday
from apps.hr_leave.analytics import anomalies
from apps.hr_leave.analytics.anomalies import AnomalyRule
from apps.hr_leave.tests.base import KARACHI, HrAPITestCase
from apps.hr_leave.tests.factories import (
    CampusFactory,
    LeaveTypeFactory,
    StaffFactory,
    configure_hr,
    disable_feature,
    enable_feature,
    grant,
)
from apps.school_organization.tests.factories import DepartmentFactory
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

URL = "/api/v1/hr-anomalies"
AS_OF = datetime.date(2026, 6, 30)
MON_1, MON_8, MON_15 = (datetime.date(2026, 6, day) for day in (1, 8, 15))
WED_3, WED_10, WED_17 = (datetime.date(2026, 6, day) for day in (3, 10, 17))


class AnomalyTestCase(HrAPITestCase):
    """The school keeps the default Monday-to-Friday week."""

    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.sick = LeaveTypeFactory(tenant=self.tenant, name="Sick Leave")
            self.casual = LeaveTypeFactory(tenant=self.tenant, name="Casual Leave")

    def configure_sick(self, value) -> None:
        configure_hr(self.tenant, anomaly_rules={"sick_leave_type_ids": value})

    def make_staff(self, **fields):
        fields.setdefault("campus", self.campus)
        with tenant_context(self.tenant.id):
            return StaffFactory(tenant=self.tenant, **fields)

    def leave(self, staff, *days: datetime.date, leave_type=None) -> None:
        with tenant_context(self.tenant.id):
            for day in days:
                LeaveRequest.objects.create(
                    tenant=self.tenant,
                    requester_type=RequesterType.STAFF,
                    staff=staff,
                    leave_type=leave_type or self.sick,
                    start_date=day,
                    end_date=day,
                    days_count=Decimal("1.0"),
                    reason="Unwell.",
                    submitted_by=uuid.uuid4(),
                    status=LeaveStatus.APPROVED,
                    current_approval_level=1,
                )

    def late(self, staff, minutes: list[int], *, days_back: int = 0) -> None:
        """One late mark per day, going back from ``days_back`` days before AS_OF."""
        with tenant_context(self.tenant.id):
            for offset, value in enumerate(minutes, start=days_back):
                StaffAttendance.objects.create(
                    tenant=self.tenant,
                    staff=staff,
                    attendance_date=AS_OF - datetime.timedelta(days=offset),
                    status=StaffAttendanceStatus.LATE,
                    late_minutes=value,
                    marked_by=uuid.uuid4(),
                )

    def flagged(self, rule: str) -> set:
        with tenant_context(self.tenant.id):
            found = anomalies.detect(as_of=AS_OF)
        return {anomaly.staff_id for anomaly in found if anomaly.rule == rule}


class AdjacentWeekendRuleTests(AnomalyTestCase):
    def test_adjacent_weekend_rule_needs_both_thresholds(self) -> None:
        """Three Mondays of five sick days (60%) trips it; two Mondays (too few) and three of
        six (50%) do not."""
        self.configure_sick([str(self.sick.pk)])
        both = self.make_staff()
        too_few = self.make_staff()
        too_spread = self.make_staff()
        self.leave(both, MON_1, MON_8, MON_15, WED_3, WED_10)
        self.leave(too_few, MON_1, MON_8)
        self.leave(too_spread, MON_1, MON_8, MON_15, WED_3, WED_10, WED_17)
        # Casual leave on Mondays is not sick leave.
        self.leave(too_few, MON_15, leave_type=self.casual)

        self.assertEqual(self.flagged(AnomalyRule.ADJACENT_WEEKEND_SICK), {both.pk})

    def test_adjacent_weekend_rule_off_without_sick_types(self) -> None:
        """Unset, or not a list of UUID strings of alive staff types: the rule is off, and the
        config says why, telling "none set" from "set but no longer valid"."""
        staff = self.make_staff()
        self.leave(staff, MON_1, MON_8, MON_15)
        with tenant_context(self.tenant.id):
            student_type = LeaveTypeFactory(tenant=self.tenant, applies_to=LeaveAppliesTo.STUDENT)
            deleted = LeaveTypeFactory(tenant=self.tenant, deleted_at=timezone.now())
        unset, invalid = anomalies.SICK_TYPES_UNSET, anomalies.SICK_TYPES_INVALID
        for value, reason in (
            (None, unset),
            ([], unset),
            ("not-a-list", invalid),
            (["not-a-uuid"], invalid),
            ([str(self.sick.pk), 7], invalid),
            ([str(student_type.pk)], invalid),
            ([str(self.sick.pk), str(deleted.pk)], invalid),
            ([str(uuid.uuid4())], invalid),
        ):
            with self.subTest(value=value):
                self.configure_sick(value)

                with tenant_context(self.tenant.id):
                    config = anomalies.anomaly_config()

                self.assertFalse(config.weekend_rule_on)
                self.assertEqual(self.flagged(AnomalyRule.ADJACENT_WEEKEND_SICK), set())
                state = config.rule_states()[0]
                self.assertEqual(state["rule"], AnomalyRule.ADJACENT_WEEKEND_SICK)
                self.assertFalse(state["enabled"])
                self.assertEqual(state["reason"], reason)

        self.configure_sick([str(self.sick.pk)])
        self.assertEqual(self.flagged(AnomalyRule.ADJACENT_WEEKEND_SICK), {staff.pk})

    def test_thresholds_come_from_anomaly_rules(self) -> None:
        configure_hr(
            self.tenant,
            anomaly_rules={
                "sick_leave_type_ids": [str(self.sick.pk)],
                "adjacent_weekend_min_days": 2,
            },
        )
        staff = self.make_staff()
        self.leave(staff, MON_1, MON_8)

        self.assertEqual(self.flagged(AnomalyRule.ADJACENT_WEEKEND_SICK), {staff.pk})

    def test_a_stored_value_outside_the_write_bounds_reads_as_the_default(self) -> None:
        """The reader keeps to the same bounds `PATCH /hr-settings` enforces."""
        config = anomalies.anomaly_config({"lateness_sd_multiplier": 1000})
        at_max = anomalies.anomaly_config({"lateness_sd_multiplier": 10})

        self.assertEqual(config.lateness_sd, anomalies.DEFAULT_LATENESS_SD)
        self.assertEqual(at_max.lateness_sd, 10.0)


class PreHolidayRuleTests(AnomalyTestCase):
    def test_pre_holiday_cluster_needs_two_starts_a_working_day_before(self) -> None:
        """Wednesday the 17th and Monday the 8th are holidays. A start on Tuesday the 16th, or
        on Friday the 5th (the weekend between), is one working day before; Monday the 15th and
        Thursday the 4th are two."""
        configure_academic(
            self.tenant, holidays=[holiday("2026-06-17", "Eid"), holiday("2026-06-08", "Bank")]
        )
        two = self.make_staff()
        one = self.make_staff()
        early = self.make_staff()
        tue_16, fri_5 = datetime.date(2026, 6, 16), datetime.date(2026, 6, 5)
        self.leave(two, tue_16, fri_5, leave_type=self.casual)
        self.leave(one, tue_16, leave_type=self.casual)
        self.leave(early, MON_15, datetime.date(2026, 6, 4), leave_type=self.casual)

        self.assertEqual(self.flagged(AnomalyRule.PRE_HOLIDAY_CLUSTER), {two.pk})


class LatenessRuleTests(AnomalyTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.department = DepartmentFactory(tenant=self.tenant)

    def peers(self, count: int) -> None:
        for _ in range(count):
            self.late(self.make_staff(department=self.department), [4, 6] * 5)

    def test_lateness_outlier_needs_10_marks(self) -> None:
        self.peers(3)
        latecomer = self.make_staff(department=self.department)
        no_department = self.make_staff()
        self.late(latecomer, [60] * 9)
        self.late(no_department, [60] * 12)

        self.assertEqual(self.flagged(AnomalyRule.LATENESS_OUTLIER), set())

        self.late(latecomer, [60], days_back=20)

        self.assertEqual(self.flagged(AnomalyRule.LATENESS_OUTLIER), {latecomer.pk})

    def test_lateness_needs_three_peers_and_never_discloses_theirs(self) -> None:
        """With fewer than 3 colleagues with late marks the "department norm" is one or two
        people's own lateness: no comparison. When flagged, the evidence holds only the
        person's own figures."""
        self.peers(1)
        latecomer = self.make_staff(department=self.department)
        self.late(latecomer, [60] * 12)

        with tenant_context(self.tenant.id):
            self.assertEqual(anomalies.detect(as_of=AS_OF), [])

        self.peers(2)
        with tenant_context(self.tenant.id):
            [anomaly] = anomalies.detect(as_of=AS_OF)

        self.assertEqual(anomaly.staff_id, latecomer.pk)
        self.assertEqual(
            anomaly.evidence,
            {
                "late_marks": 12,
                "mean_late_minutes": 60.0,
                "department_id": str(self.department.pk),
                "above_department_norm": True,
            },
        )


class AnomaliesEndpointTests(AnomalyTestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "ai.hr-anomalies")
        self.configure_sick([str(self.sick.pk)])

    def get(self, **params):
        return self.client.get(URL, {"as_of": AS_OF.isoformat(), **params})

    def test_needs_the_report_key(self) -> None:
        self.assertEqual(self.get().status_code, status.HTTP_403_FORBIDDEN)

        self.allow("hr.report.view")

        self.assertEqual(self.get().status_code, status.HTTP_200_OK)

    def test_off_without_the_flag(self) -> None:
        self.allow("hr.report.view")
        disable_feature(self.tenant, "ai.hr-anomalies")

        response = self.get()

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_lists_anomalies_and_rule_states(self) -> None:
        self.allow("hr.report.view")
        staff = self.make_staff()
        self.leave(staff, MON_1, MON_8, MON_15)

        data = self.get().json()["data"]

        self.assertEqual(data["window_days"], anomalies.DEFAULT_WINDOW_DAYS)
        self.assertEqual(
            [(row["rule"], row["enabled"]) for row in data["rules"]],
            [
                (AnomalyRule.ADJACENT_WEEKEND_SICK, True),
                (AnomalyRule.PRE_HOLIDAY_CLUSTER, True),
                (AnomalyRule.LATENESS_OUTLIER, True),
            ],
        )
        [row] = data["anomalies"]
        self.assertEqual(row["staff_id"], str(staff.pk))
        self.assertEqual(row["evidence"]["adjacent_days"], 3)

    def test_a_campus_scoped_reader_sees_only_their_campus(self) -> None:
        grant(self.user, "hr.report.view", scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        with tenant_context(self.tenant.id):
            elsewhere = CampusFactory(tenant=self.tenant)
        mine = self.make_staff()
        theirs = self.make_staff(campus=elsewhere)
        self.leave(mine, MON_1, MON_8, MON_15)
        self.leave(theirs, MON_1, MON_8, MON_15)

        data = self.get().json()["data"]

        self.assertEqual([row["staff_id"] for row in data["anomalies"]], [str(mine.pk)])

    def test_an_own_scoped_reader_sees_only_their_own_row(self) -> None:
        grant(self.user, "hr.report.view", scope=RecordScope.OWN)
        me = self.make_staff(user_id=self.user.pk)
        colleague = self.make_staff()
        self.leave(me, MON_1, MON_8, MON_15)
        self.leave(colleague, MON_1, MON_8, MON_15)

        data = self.get().json()["data"]

        self.assertEqual([row["staff_id"] for row in data["anomalies"]], [str(me.pk)])

    def test_as_of_is_the_school_date(self) -> None:
        """At 02:00 in Karachi it is still yesterday in UTC."""
        self.allow("hr.report.view")
        today = timezone.localdate()

        with self.school_clock(datetime.datetime.combine(today, datetime.time(2), KARACHI)):
            default = self.client.get(URL)
            same_day = self.client.get(URL, {"as_of": today.isoformat()})

        self.assertEqual(default.status_code, status.HTTP_200_OK, default.json())
        self.assertEqual(default.json()["data"]["as_of"], today.isoformat())
        self.assertEqual(same_day.status_code, status.HTTP_200_OK, same_day.json())

    def test_a_future_as_of_is_refused(self) -> None:
        self.allow("hr.report.view")

        response = self.get(as_of=(timezone.localdate() + datetime.timedelta(days=1)).isoformat())

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
