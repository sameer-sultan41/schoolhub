"""Schedules: what can be scheduled, to whom, and who may touch one."""

from __future__ import annotations

import datetime

from django.test import override_settings
from django.utils import timezone

from apps.reporting_analytics.models import ReportDelivery
from apps.reporting_analytics.schedules.recipients import resolve_recipients
from apps.reporting_analytics.schedules.tests.base import OVERSEE, OWNER_KEYS, ScheduleTestCase
from apps.reporting_analytics.tests.base import RUN, SAVED, SCHEDULES
from apps.school_organization.tests.factories import TenantFactory, UserFactory, grant
from core.audit.models import AuditLog
from core.rbac.models import Role, User
from core.reports.tests.support import VIEW_KEY, fake_report, only_reports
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
        self.assertEqual(admin.get(f"{SCHEDULES}?mine=true").json()["data"], [])
        self.assertEqual(self.change(schedule, admin, format="xlsx").status_code, 404)
        self.assertEqual(admin.delete(f"{SCHEDULES}/{schedule['id']}").status_code, 404)

        self.assertEqual(self.act(schedule, "pause", admin).status_code, 200)
        self.assertEqual(self.act(schedule, "resume", admin).status_code, 404)
        # The private saved report itself stays closed to them.
        report = f"{SAVED}/{schedule['saved_report_id']}"
        self.assertEqual(admin.get(report).status_code, 404)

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
