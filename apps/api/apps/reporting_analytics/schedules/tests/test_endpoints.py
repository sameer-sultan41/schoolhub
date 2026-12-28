"""Schedules: what can be scheduled, to whom, and who may touch one."""

from __future__ import annotations

import datetime
import json
from typing import Any
from unittest import mock

from django.db import connection
from django.test import override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.fees_finance.tests.factories import disable_feature, enable_feature
from apps.reporting_analytics.models import ReportDelivery
from apps.reporting_analytics.schedules.recipients import resolve_recipients
from apps.reporting_analytics.schedules.tests.base import (
    OVERSEE,
    OVERSEER_KEYS,
    OWNER_KEYS,
    SCHEDULE_VIEW,
    ScheduleTestCase,
)
from apps.reporting_analytics.schedules.viewset import ReportScheduleViewSet
from apps.reporting_analytics.tests.base import RUN, SAVED, SCHEDULE_KEYS, SCHEDULES
from apps.school_organization.tests.factories import TenantFactory, UserFactory, grant
from core.audit.models import AuditLog
from core.rbac.models import Role, User
from core.reports.tests.support import (
    SOURCE_EXPORT_KEY,
    SOURCE_FEATURE,
    VIEW_KEY,
    fake_report,
    only_reports,
)
from core.reports.types import FilterSpec
from core.tenancy.context import tenant_context
from core.tenancy.tests.clock import school_clock


class CreateScheduleTests(ScheduleTestCase):
    def test_a_schedule_shows_what_was_sent(self) -> None:
        with school_clock(self.tenant, datetime.datetime(2026, 9, 1, 6, 0)):
            schedule = self.schedule(frequency="weekly", run_at={"time": "07:15", "weekday": 2})

        self.assertEqual(schedule["run_at"], {"time": "07:15", "weekday": 2, "day": None})
        self.assertEqual(schedule["next_run_at"], "2026-09-02T02:15:00Z")
        self.assertEqual(schedule["timezone"], "Asia/Karachi")
        self.assertEqual(
            schedule["recipient_users"], [{"id": str(self.user.pk), "name": "Test Staff"}]
        )
        self.assertIsNone(schedule["paused_reason"])
        self.assertIsNone(schedule["last_run_status"])

    def test_time_off_the_quarter_hour_refused(self) -> None:
        for time in ("07:10", "24:00", "7:00", "07:00:00"):
            with self.subTest(time):
                response = self.request_schedule(run_at={"time": time})
                self.assertEqual(response.status_code, 400, response.content)
                field = response.json()["error"]["details"][0]["field"]
                self.assertEqual(field, "run_at.time")

    def test_each_frequency_takes_only_its_own_day(self) -> None:
        cases = (
            ("weekly", {"time": "07:00"}),
            ("weekly", {"time": "07:00", "weekday": 1, "day": 1}),
            ("monthly", {"time": "07:00", "weekday": 1}),
            ("daily", {"time": "07:00", "day": 1}),
        )
        for frequency, run_at in cases:
            with self.subTest(frequency=frequency, run_at=run_at):
                response = self.request_schedule(frequency=frequency, run_at=run_at)
                self.assertEqual(response.status_code, 400, response.content)

    def test_a_new_frequency_alone_keeps_the_time(self) -> None:
        schedule = self.schedule(frequency="weekly", run_at={"time": "07:15", "weekday": 2})
        changed = self.change(schedule, frequency="daily").json()["data"]
        self.assertEqual(changed["run_at"], {"time": "07:15", "weekday": None, "day": None})

    def test_cannot_schedule_someone_elses_report(self) -> None:
        _, colleague = self.staff(*OWNER_KEYS)
        shared = self.save_report(colleague, name="Shared", visibility="tenant")

        self.assert_refused(self.request_schedule(report=shared), "saved_report_id")

        copied = self.client.post(f"{SAVED}/{shared['id']}:copy", {}, format="json").json()["data"]
        self.schedule(report=copied)

    def test_pdf_schedule_for_library_report_refused(self) -> None:
        with only_reports(fake_report(formats=("csv", "xlsx"))):
            self.assert_refused(self.request_schedule(format="pdf"), "format")
            schedule = self.schedule(format="xlsx")
            self.assert_refused(self.change(schedule, format="pdf"), "format")

    def test_an_owner_who_may_only_view_cannot_schedule(self) -> None:
        keys = [key for key in OWNER_KEYS if key != "reports.report.export"]
        _, client = self.staff(*keys)
        self.assertEqual(self.request_schedule(client).status_code, 403)

    def test_a_report_with_a_broken_filter_cannot_be_scheduled(self) -> None:
        with only_reports(fake_report(filters=(FilterSpec("since", "date"),))):
            report = self.save_report(config={"filters": {"since": "2026-01-01"}})
        self.assert_refused(self.request_schedule(report=report), "filters.since")

    def test_a_named_period_longer_than_the_report_allows_is_refused(self) -> None:
        week = {"period": {"name": "last_7_days"}}
        with only_reports(fake_report(period="range")):
            schedule = self.schedule(report=self.save_report(config=week))
            self.act(schedule, "pause")

        self.register(period="range", max_days=5)

        report = self.save_report(name="Another", config=week)
        self.assert_refused(self.request_schedule(report=report), "period")
        self.assert_refused(self.act(schedule, "resume"), "period")

    def test_delete_with_schedule_returns_409(self) -> None:
        report = self.save_report()
        schedule = self.schedule(report=report)
        self.assertEqual(self.act(schedule, "pause").status_code, 200)

        # Paused or not, it still sends the report.
        self.assertEqual(self.client.delete(f"{SAVED}/{report['id']}").status_code, 409)
        self.assertEqual(self.client.delete(f"{SCHEDULES}/{schedule['id']}").status_code, 204)
        self.assertEqual(self.client.delete(f"{SAVED}/{report['id']}").status_code, 204)


class RecipientTests(ScheduleTestCase):
    def _member(self, role: Role, **fields) -> User:
        user = UserFactory(tenant=self.tenant, **fields)
        user.user_roles.create(role=role, tenant=self.tenant)
        return user

    def _role(self, slug: str, **fields) -> Role:
        return Role.objects.create(**{"tenant": self.tenant, "slug": slug, "name": slug, **fields})

    def test_student_or_other_school_recipient_refused(self) -> None:
        guardian = UserFactory(tenant=self.tenant)
        grant(guardian, is_restricted_principal=True)
        people = {
            "other school": UserFactory(tenant=TenantFactory()),
            "guardian": guardian,
            "deactivated": UserFactory(tenant=self.tenant, is_active=False),
            "platform": UserFactory(tenant=None, is_platform=True),
        }
        for kind, person in people.items():
            with self.subTest(kind):
                ids = [str(self.user.pk), str(person.pk)]
                response = self.request_schedule(recipients={"user_ids": ids})
                self.assert_refused(response, "recipients.user_ids")

    def test_other_school_and_platform_roles_refused(self) -> None:
        roles = {
            "other school": self._role("theirs", tenant=TenantFactory()),
            "platform": self._role("ops-test", tenant=None, is_platform=True),
            "guardian": self._role("family", is_restricted_principal=True),
        }
        for kind, role in roles.items():
            with self.subTest(kind):
                response = self.request_schedule(recipients={"role_ids": [str(role.pk)]})
                self.assert_refused(response, "recipients.role_ids")

    def test_a_stored_recipient_who_left_does_not_block_a_change(self) -> None:
        role, new_role = self._role("office"), self._role("closed")
        leaver, joiner, gone = (UserFactory(tenant=self.tenant) for _ in range(3))
        schedule = self.schedule(
            recipients={"user_ids": [str(leaver.pk)], "role_ids": [str(role.pk)]}
        )
        User.objects.filter(pk__in=[leaver.pk, gone.pk]).update(is_active=False)
        Role.objects.filter(pk__in=[role.pk, new_role.pk]).update(deleted_at=timezone.now())

        people, roles = [str(leaver.pk), str(joiner.pk)], [str(role.pk)]
        kept = self.change(schedule, recipients={"user_ids": people, "role_ids": roles})
        self.assertEqual(kept.status_code, 200, kept.content)
        self.assertEqual(
            self.row(schedule).recipients, {"user_ids": sorted(people), "role_ids": roles}
        )

        # One that was not stored is still refused.
        added = {"user_ids": [*people, str(gone.pk)], "role_ids": roles}
        self.assert_refused(self.change(schedule, recipients=added), "recipients.user_ids")
        added = {"user_ids": people, "role_ids": [*roles, str(new_role.pk)]}
        self.assert_refused(self.change(schedule, recipients=added), "recipients.role_ids")

    def test_nobody_is_refused(self) -> None:
        self.assert_refused(self.request_schedule(recipients={}), "recipients")

    @override_settings(REPORT_SCHEDULE_RECIPIENTS=2)
    def test_more_than_50_recipients_refused(self) -> None:
        role = self._role("office")
        first, second = self._member(role), self._member(role)

        self.assert_refused(
            self.request_schedule(
                recipients={"user_ids": [str(self.user.pk)], "role_ids": [str(role.pk)]}
            ),
            "recipients",
        )
        # Someone named who also holds the role is one person.
        self.schedule(recipients={"user_ids": [str(first.pk)], "role_ids": [str(role.pk)]})
        self.assertNotEqual(first.pk, second.pk)

    def test_recipients_are_resolved_when_asked(self) -> None:
        shared = self._role("shared-default", tenant=None)
        member, leaver, removed = (self._member(shared) for _ in range(3))
        schedule = self.schedule(
            recipients={"user_ids": [str(member.pk)], "role_ids": [str(shared.pk)]}
        )
        # Another school's holder of the same default role is never one of them.
        other = TenantFactory()
        UserFactory(tenant=other).user_roles.create(role=shared, tenant=other)
        User.objects.filter(pk=leaver.pk).update(is_active=False)
        removed.user_roles.update(deleted_at=timezone.now())
        joiner = self._member(shared)

        found = resolve_recipients(self.row(schedule))

        self.assertCountEqual([user.pk for user in found], [member.pk, joiner.pk])

    def test_options_hold_only_the_schools_staff(self) -> None:
        guardian = UserFactory(tenant=self.tenant, first_name="Amina", last_name="Parent")
        grant(guardian, is_restricted_principal=True)
        UserFactory(tenant=TenantFactory(), first_name="Amina", last_name="Elsewhere")
        staff = UserFactory(tenant=self.tenant, first_name="Amina", last_name="Khan")
        office = self._role("amina-office")
        self._role("amina-family", is_restricted_principal=True)

        data = self.client.get(f"{SCHEDULES}/recipient-options?search=amina").json()["data"]

        self.assertEqual(data["users"], [{"id": str(staff.pk), "label": "Amina Khan"}])
        self.assertEqual(data["roles"], [{"id": str(office.pk), "label": "amina-office"}])


class LifecycleTests(ScheduleTestCase):
    def test_pause_and_resume(self) -> None:
        with school_clock(self.tenant, datetime.datetime(2026, 9, 1, 6, 0)):
            schedule = self.schedule()
            paused = self.act(schedule, "pause").json()["data"]
        self.assertEqual(
            (paused["is_active"], paused["paused_reason"], paused["next_run_at"]),
            (False, "by_user", None),
        )
        self.assertEqual(self.act(schedule, "pause").status_code, 409)

        with school_clock(self.tenant, datetime.datetime(2026, 9, 5, 8, 0)):
            resumed = self.act(schedule, "resume").json()["data"]
        # Its next future time, not the ones it missed.
        self.assertEqual(
            (resumed["is_active"], resumed["paused_reason"], resumed["next_run_at"]),
            (True, None, "2026-09-06T02:00:00Z"),
        )
        self.assertEqual(self.act(schedule, "resume").status_code, 409)
        audited = AuditLog.objects.filter(resource_id=schedule["id"])
        self.assertEqual(
            set(audited.values_list("action", flat=True)), {"create", "pause", "resume"}
        )

    def test_no_name_reaches_the_audit_rows(self) -> None:
        schedule = self.schedule(report=self.save_report(name="Fees of Ayesha"))
        self.change(schedule, format="xlsx")
        self.act(schedule, "pause")
        self.act(schedule, "resume")
        self.client.delete(f"{SCHEDULES}/{schedule['id']}")

        rows = AuditLog.objects.filter(resource_id=schedule["id"])
        self.assertCountEqual(
            rows.values_list("action", flat=True),
            ["create", "update", "pause", "resume", "delete"],
        )
        written = json.dumps(list(rows.values_list("before", "after")))
        self.assertNotIn("Ayesha", written)
        self.assertNotIn("Test Staff", written)
        self.assertEqual(rows.get(action="update").after["changed_fields"], ["format"])

    def test_the_audited_state_is_the_one_read_under_the_lock(self) -> None:
        schedule = self.schedule()
        stale = self.row(schedule)
        self.act(schedule, "pause")

        # A request that read the row before the pause was saved.
        with mock.patch.object(ReportScheduleViewSet, "get_object", return_value=stale):
            self.assertEqual(self.act(schedule, "resume").status_code, 200)

        entry = AuditLog.objects.get(resource_id=schedule["id"], action="resume")
        self.assertEqual((entry.before["is_active"], entry.after["is_active"]), (False, True))

    def test_resume_without_access_refused(self) -> None:
        schedule = self.schedule()
        self.act(schedule, "pause")
        self.lose_all_keys(self.user)
        grant(self.user, *(key for key in OWNER_KEYS if key != VIEW_KEY))

        self.assertEqual(self.act(schedule, "resume").status_code, 403)
        self.assertFalse(self.row(schedule).is_active)

    @override_settings(REPORT_SCHEDULES_PER_SCHOOL=1)
    def test_resume_counts_against_the_limit(self) -> None:
        first = self.schedule()
        refused = self.request_schedule()
        self.assertEqual(refused.status_code, 409, refused.content)
        self.assertEqual(refused.json()["error"]["code"], "schedule_limit_reached")

        # A paused one frees its place, and needs one to start again.
        self.act(first, "pause")
        self.schedule()
        resumed = self.act(first, "resume")
        self.assertEqual(resumed.status_code, 409, resumed.content)
        self.assertEqual(resumed.json()["error"]["code"], "schedule_limit_reached")

    def test_colleagues_schedule_is_404(self) -> None:
        schedule = self.schedule()
        _, client = self.staff(*OWNER_KEYS)

        self.assertEqual(client.get(SCHEDULES).json()["data"], [])
        for name, response in {
            "read": client.get(f"{SCHEDULES}/{schedule['id']}"),
            "runs": client.get(f"{SCHEDULES}/{schedule['id']}/runs"),
            "change": self.change(schedule, client, format="xlsx"),
            "delete": client.delete(f"{SCHEDULES}/{schedule['id']}"),
            "pause": self.act(schedule, "pause", client),
            "resume": self.act(schedule, "resume", client),
        }.items():
            with self.subTest(name):
                self.assertEqual(response.status_code, 404)

    def test_an_overseer_sees_and_pauses_all_but_changes_none(self) -> None:
        schedule = self.schedule()
        _, admin = self.staff(*OWNER_KEYS, OVERSEE)

        (listed,) = admin.get(SCHEDULES).json()["data"]
        self.assertEqual((listed["id"], listed["is_own"]), (schedule["id"], False))
        self.assertTrue(listed["owner_can_use"])
        self.assertEqual(admin.get(f"{SCHEDULES}?mine=true").json()["data"], [])
        self.assertEqual(self.change(schedule, admin, format="xlsx").status_code, 404)

        self.assertEqual(self.act(schedule, "pause", admin).status_code, 200)
        self.assertEqual(self.act(schedule, "resume", admin).status_code, 404)
        # The private saved report itself stays closed to them.
        report = f"{SAVED}/{schedule['saved_report_id']}"
        self.assertEqual(admin.get(report).status_code, 404)

    def _assert_overseer_deletes(self, schedule: dict[str, Any]) -> None:
        # Overseeing is enough: the delete key covers only a person's own.
        overseer, client = self.staff(*OVERSEER_KEYS)
        path = f"{SCHEDULES}/{schedule['id']}"
        self.assertFalse(client.get(path).json()["data"]["owner_can_use"])

        self.assertEqual(client.delete(path).status_code, 204)

        self.assertIsNotNone(self.row(schedule).deleted_at)
        entry = AuditLog.objects.get(resource_id=schedule["id"], action="delete")
        self.assertEqual(entry.actor_id, overseer.pk)

    def test_an_overseer_deletes_the_schedule_of_someone_who_left(self) -> None:
        schedule = self.schedule()
        # Paused by hand first, so no sweep ever records that the owner left.
        self.act(schedule, "pause")
        User.objects.filter(pk=self.user.pk).update(is_active=False)

        self._assert_overseer_deletes(schedule)

    def test_an_overseer_deletes_the_schedule_of_someone_who_may_not_export_it(self) -> None:
        schedule = self.schedule()
        self.lose_all_keys(self.user)
        grant(self.user, *(key for key in OWNER_KEYS if key != SOURCE_EXPORT_KEY))

        self._assert_overseer_deletes(schedule)

    def test_an_overseer_deletes_the_schedule_of_someone_who_cannot_stop_it(self) -> None:
        # Each keeps the export keys, so the schedule itself would still send.
        to_act = tuple(key for key in SCHEDULE_KEYS if key != SCHEDULE_VIEW)
        for lost in (SCHEDULE_KEYS, (SCHEDULE_VIEW,), to_act):
            with self.subTest(lost=lost):
                self.lose_all_keys(self.user)
                grant(self.user, *OWNER_KEYS)
                schedule = self.schedule()
                self.lose_all_keys(self.user)
                grant(self.user, *(key for key in OWNER_KEYS if key not in lost))

                self._assert_overseer_deletes(schedule)

    def test_an_owner_who_can_only_pause_or_only_delete_can_still_use_it(self) -> None:
        schedule = self.schedule()
        _, admin = self.staff(*OVERSEER_KEYS)
        for lost in ("reports.report-schedule.update", "reports.report-schedule.delete"):
            with self.subTest(lost=lost):
                self.lose_all_keys(self.user)
                grant(self.user, *(key for key in OWNER_KEYS if key != lost))

                refused = admin.delete(f"{SCHEDULES}/{schedule['id']}")

                self.assertEqual(refused.status_code, 409, refused.content)

    def test_an_overseer_cannot_delete_a_schedule_its_owner_can_use(self) -> None:
        schedule = self.schedule()
        _, admin = self.staff(*OWNER_KEYS, OVERSEE)
        # A module that is off is the school's doing, not the owner's.
        for switch in (enable_feature, disable_feature):
            with self.subTest(switch.__name__):
                switch(self.tenant, SOURCE_FEATURE)
                refused = admin.delete(f"{SCHEDULES}/{schedule['id']}")
                self.assertEqual(refused.status_code, 409, refused.content)
                self.assertEqual(refused.json()["error"]["code"], "conflict")
        self.assertIsNone(self.row(schedule).deleted_at)

    def test_someone_without_the_oversee_key_cannot_delete_a_leavers_schedule(self) -> None:
        schedule = self.schedule()
        User.objects.filter(pk=self.user.pk).update(is_active=False)
        _, client = self.staff(*OWNER_KEYS)

        self.assertEqual(client.delete(f"{SCHEDULES}/{schedule['id']}").status_code, 404)
        self.assertIsNone(self.row(schedule).deleted_at)

    def test_overseeing_does_not_replace_the_delete_key_for_your_own(self) -> None:
        schedule = self.schedule()
        self.lose_all_keys(self.user)
        kept = (key for key in OWNER_KEYS if key != "reports.report-schedule.delete")
        grant(self.user, *kept, OVERSEE)

        response = self.client.delete(f"{SCHEDULES}/{schedule['id']}")

        self.assertEqual(response.status_code, 403, response.content)
        self.assertIsNone(self.row(schedule).deleted_at)

    def test_the_list_checks_owners_without_a_query_for_each_schedule(self) -> None:
        _, admin = self.staff(*OWNER_KEYS, OVERSEE)

        def queries() -> int:
            admin.get(SCHEDULES)  # fills the caches
            with CaptureQueriesContext(connection) as captured:
                self.assertEqual(admin.get(SCHEDULES).status_code, 200)
            return len(captured.captured_queries)

        self.schedule()
        one = queries()
        for _ in range(2):
            self.schedule()
        self.schedule(self.staff(*OWNER_KEYS)[1])

        self.assertEqual(queries(), one)

    def test_runs_show_each_recipients_result(self) -> None:
        schedule = self.schedule()
        self.add_run(schedule, datetime.date(2026, 9, 1))
        latest = self.add_run(schedule, datetime.date(2026, 9, 2))
        with tenant_context(self.tenant.id):
            ReportDelivery.objects.create(
                tenant=self.tenant,
                run=latest,
                user=self.user,
                report_key="library.fake",
                status="skipped",
                reason="filter_out_of_reach",
            )

        rows = self.client.get(f"{SCHEDULES}/{schedule['id']}/runs").json()["data"]

        self.assertEqual([row["local_date"] for row in rows], ["2026-09-02", "2026-09-01"])
        self.assertEqual(
            rows[0]["deliveries"],
            [
                {
                    "user_id": str(self.user.pk),
                    "user_name": "Test Staff",
                    "status": "skipped",
                    "reason": "filter_out_of_reach",
                    "delivered_at": None,
                }
            ],
        )

    def test_the_view_key_alone_changes_nothing(self) -> None:
        _, client = self.staff(RUN, "reports.report-schedule.view")
        self.assertEqual(client.get(SCHEDULES).status_code, 200)
        self.assertEqual(client.post(SCHEDULES, {}, format="json").status_code, 403)
        self.assertEqual(client.get(f"{SCHEDULES}/recipient-options").status_code, 403)
