"""One recipient's delivery: their own access, retries, and one file and notice each."""

from __future__ import annotations

import datetime
from collections.abc import Callable
from typing import Any
from unittest import mock

from celery.exceptions import SoftTimeLimitExceeded
from django.utils import timezone

from apps.fees_finance.tests.factories import disable_feature
from apps.reporting_analytics.models import ReportDelivery
from apps.reporting_analytics.schedules import delivery as delivery_module
from apps.reporting_analytics.schedules import sweep as sweep_module
from apps.reporting_analytics.schedules.tests.base import (
    OVERSEE,
    OVERSEER_KEYS,
    OWNER_KEYS,
    SCHEDULE_VIEW,
)
from apps.reporting_analytics.schedules.tests.sending import (
    DELIVERED,
    EXPORTER_KEYS,
    FAILED,
    VIEWER_KEYS,
    SendingTestCase,
    at,
    named,
)
from apps.reporting_analytics.tasks import deliver_report
from apps.reporting_analytics.tests.base import RUN, SCHEDULES
from apps.school_organization.tests.factories import (
    CampusFactory,
    ClassFactory,
    SectionFactory,
    grant,
)
from apps.staff_management.tests.factories import StaffFactory
from core.api.exceptions import DomainRuleViolation
from core.audit.models import AuditLog
from core.files.models import File
from core.notifications.models import Notification
from core.rbac.models import RecordScope, User
from core.reports import options
from core.reports.types import FilterSpec, ReportContext, ReportRows
from core.tenancy.context import tenant_atomic, tenant_context
from core.tenancy.models import Tenant, TenantStatus


def choices_of(name: str):
    """A report whose rows are the ``name`` choices its reader reaches."""

    def build(context: ReportContext) -> ReportRows:
        reached = options.search(
            name, user=context.user, permission=context.export_key, limit=context.limit or 100
        )
        return ReportRows(rows=[{"name": option.label} for option in reached])

    return build


class RecipientAccessTests(SendingTestCase):
    def _campuses(self) -> tuple[Any, Any]:
        with tenant_context(self.tenant.id):
            return (
                CampusFactory(tenant=self.tenant, name="North"),
                CampusFactory(tenant=self.tenant, name="South"),
            )

    def test_campus_recipient_gets_only_their_campus_rows(self) -> None:
        _, south = self._campuses()
        self.register(build=choices_of("campus"))
        campus_admin, _ = self.staff(*EXPORTER_KEYS, scope=RecordScope.CAMPUS, scope_ref=south.pk)
        self.scheduled(self.user, campus_admin)

        self.sweep(at(10, 7))

        self.assertEqual(self.names_sent(), ["North", "South"])
        self.assertEqual(self.names_sent(campus_admin), ["South"])

    def test_assigned_recipient_gets_only_their_sections(self) -> None:
        north, _ = self._campuses()
        self.register(build=choices_of("section"))
        teacher, _ = self.staff(*EXPORTER_KEYS, scope=RecordScope.ASSIGNED)
        with tenant_context(self.tenant.id):
            grade = ClassFactory(tenant=self.tenant, name="Grade 5")
            staff = StaffFactory(tenant=self.tenant, campus=north, user_id=teacher.pk)
            shared = {"tenant": self.tenant, "school_class": grade, "campus": north}
            SectionFactory(name="A", class_teacher_staff_id=staff.pk, **shared)
            SectionFactory(name="B", **shared)
        self.scheduled(self.user, teacher)

        self.sweep(at(10, 7))

        self.assertEqual(self.names_sent(), ["Grade 5 A (North)", "Grade 5 B (North)"])
        self.assertEqual(self.names_sent(teacher), ["Grade 5 A (North)"])

    def test_recipient_outside_the_campus_filter_is_skipped_not_failed(self) -> None:
        north, south = self._campuses()
        self.register(filters=(FilterSpec("campus", "reference", options="campus"),))
        report = self.save_report(config={"filters": {"campus": str(north.pk)}})
        outsider, _ = self.staff(*EXPORTER_KEYS, scope=RecordScope.CAMPUS, scope_ref=south.pk)
        schedule = self.scheduled(self.user, outsider, report=report)

        self.sweep(at(10, 7))

        self.assert_delivery("skipped", "filter_out_of_reach", user=outsider)
        self.assert_delivery("delivered")
        self.assert_run(schedule, "succeeded")
        self.assertEqual(self.told(DELIVERED), [self.user.pk])

    def test_recipient_without_export_key_gets_link_and_no_file(self) -> None:
        viewer, _ = self.staff(*VIEWER_KEYS)
        self.scheduled(viewer)

        self.sweep(at(10, 7))

        delivery = self.delivery(viewer)
        self.assertEqual((delivery.status, delivery.file), ("delivered", None))
        self.presigner.put.assert_not_called()
        with tenant_context(self.tenant.id):
            notice = Notification.objects.get(event_key=DELIVERED)
        self.assertEqual(notice.user_id, viewer.pk)
        self.assertIn(f"/reports/deliveries/{delivery.pk}", notice.body)

    def test_recipient_without_view_key_is_skipped_with_reason(self) -> None:
        colleague, _ = self.staff(RUN)
        schedule = self.scheduled(colleague)

        self.sweep(at(10, 7))

        self.assertEqual(self.told(DELIVERED), [])
        self.assert_run(schedule, "skipped", "nobody_received")
        (run,) = self.client.get(f"{SCHEDULES}/{schedule['id']}/runs").json()["data"]
        (shown,) = run["deliveries"]
        self.assertEqual((shown["status"], shown["reason"]), ("skipped", "no_access"))
        self.assertEqual((run["status"], run["reason"]), ("skipped", "nobody_received"))

    def test_the_owner_is_told_once_when_nobody_received_it(self) -> None:
        colleagues = [self.staff(RUN)[0] for _ in range(2)]
        schedule = self.scheduled(*colleagues)

        self.sweep(at(10, 7))
        self.sweep(at(10, 7, 15))

        self.assert_run(schedule, "skipped", "nobody_received")
        self.assertEqual(self.told(FAILED), [self.user.pk])
        with tenant_context(self.tenant.id):
            notice = Notification.objects.get(event_key=FAILED)
        self.assertIn("It was sent to none of its recipients.", notice.body)
        self.assertIn(f"/reports/schedules/{schedule['id']}", notice.body)

    def test_nobody_is_told_when_only_some_were_skipped(self) -> None:
        colleague, _ = self.staff(RUN)
        schedule = self.scheduled(self.user, colleague)

        self.sweep(at(10, 7))

        self.assert_run(schedule, "succeeded")
        self.assertEqual(self.told(FAILED), [])

    def test_a_pdf_carries_the_schools_date_not_the_servers(self) -> None:
        self.scheduled(format="pdf", run_at={"time": "03:00"})

        # 03:00 in Karachi is 22:00 UTC the day before.
        with mock.patch("core.exports.tabular.render_pdf", return_value=b"%PDF") as render_pdf:
            self.sweep(at(10, 3))

        self.assert_delivery("delivered")
        (html,) = render_pdf.call_args.args
        self.assertIn("Generated 2026-09-10<", html)

    def test_the_file_is_audited_with_its_filters_and_rows(self) -> None:
        self.register(build=named("One", "Two"))
        self.scheduled()

        self.sweep(at(10, 7))

        entry = AuditLog.objects.get(action="export_succeeded")
        self.assertEqual(entry.actor_id, self.user.pk)
        self.assertEqual(
            {name: entry.after[name] for name in ("report", "format", "filters", "rows")},
            {"report": "library.fake", "format": "csv", "filters": {}, "rows": 2},
        )


class RetryTests(SendingTestCase):
    def _queued(self, *recipients: User, **body: Any) -> dict[str, Any]:
        """A schedule whose run on the 10th at 07:00 is started and not yet sent."""
        schedule = self.scheduled(*recipients, **body)
        with mock.patch.object(sweep_module, "send_deliveries"):
            self.sweep(at(10, 7))
        self.assert_delivery("pending", user=recipients[0] if recipients else None)
        return schedule

    def _claim(self) -> ReportDelivery:
        claimed = delivery_module._claim(tenant_id=self.tenant.pk, delivery_id=self.delivery().pk)
        assert claimed is not None
        return claimed

    def _deliver(self) -> None:
        deliver_report(tenant_id=str(self.tenant.pk), delivery_id=str(self.delivery().pk))

    def test_a_repeated_message_leaves_a_held_delivery_alone(self) -> None:
        self._queued()

        with self.clock(at(10, 7)):
            self._claim()
            self._deliver()

        self.assert_delivery("pending")
        self.assertEqual(self.delivery().attempts, 1)
        self.presigner.put.assert_not_called()

    def test_an_expired_message_is_sent_by_the_next_sweep(self) -> None:
        self.scheduled()

        # Celery drops an expired message without running it.
        with mock.patch.object(deliver_report, "apply_async") as queue:
            self.sweep(at(10, 7))
        self.assertLess(queue.call_args.kwargs["expires"], 15 * 60)
        self.assert_delivery("pending")
        self.sweep(at(10, 7, 15))

        self.assert_delivery("delivered")

    def test_crashed_delivery_is_retried(self) -> None:
        schedule = self._queued()
        with self.clock(at(10, 7)):
            self._claim()  # and the worker dies

        self.sweep(at(10, 7, 15))
        self.assert_delivery("pending")
        self.assertEqual(self.delivery().attempts, 1)
        self.sweep(at(10, 7, 30))

        self.assert_delivery("delivered")
        self.assertEqual(self.delivery().attempts, 2)
        self.assert_run(schedule, "succeeded")

    def test_crash_on_third_attempt_closes_run_and_tells_owner(self) -> None:
        schedule = self._queued()
        for hour in (7, 8, 9):
            with self.clock(at(10, hour)):
                self._claim()

        self.sweep(at(10, 9, 15))
        self.assert_delivery("pending")
        self.sweep(at(10, 9, 30))

        self.assert_delivery("failed", "worker_lost")
        self.assert_run(schedule, "failed", "delivery_failed")
        self.assertEqual(self.told(FAILED), [self.user.pk])
        self.presigner.put.assert_not_called()

    def _overtaken(self) -> None:
        """Run a worker that is overtaken by another between making its file and attaching it."""
        make = delivery_module._make_file

        def slow(delivery: ReportDelivery):
            made = make(delivery)
            with (
                mock.patch.object(delivery_module, "_make_file", make),
                self.clock(at(10, 7, 30)),
            ):
                self._deliver()
            return made

        with self.clock(at(10, 7)), mock.patch.object(delivery_module, "_make_file", slow):
            self._deliver()

    def test_stale_worker_cannot_finish_a_reclaimed_delivery(self) -> None:
        self._queued()

        self._overtaken()

        delivery = self.delivery()
        self.assertEqual((delivery.status, delivery.attempts), ("delivered", 2))
        self.assertEqual(self.told(DELIVERED), [self.user.pk])
        # The second file stored is the second worker's.
        _, second = self.presigner.put.call_args_list
        assert delivery.file is not None
        self.assertEqual(delivery.file.storage_key, second.kwargs["storage_key"])

    def test_losing_worker_deletes_its_file(self) -> None:
        self._queued()

        self._overtaken()

        first, _ = self.presigner.put.call_args_list
        self.presigner.delete.assert_called_once_with(storage_key=first.kwargs["storage_key"])
        with tenant_context(self.tenant.id):
            self.assertEqual(File.objects.alive().get(), self.delivery().file)

    def test_a_failed_attach_deletes_the_file_and_keeps_the_delivery(self) -> None:
        self._queued()

        with (
            self.clock(at(10, 7)),
            mock.patch.object(
                delivery_module.notifications, "notify_delivered", side_effect=RuntimeError
            ),
            self.assertLogs(delivery_module.logger, "ERROR"),
        ):
            self._deliver()

        delivery = self.delivery()
        self.assertEqual((delivery.status, delivery.file), ("pending", None))
        self.presigner.delete.assert_called_once()
        self.sweep(at(10, 7, 15))
        self.assert_delivery("delivered")

    def test_one_failed_recipient_does_not_stop_others(self) -> None:
        unlucky, _ = self.staff(*EXPORTER_KEYS)

        def build(context: ReportContext) -> ReportRows:
            if context.user.pk == unlucky.pk:
                raise RuntimeError("Ayesha")
            return ReportRows(rows=[])

        self.register(build=build)
        schedule = self.scheduled(unlucky, self.user)

        with self.assertLogs(delivery_module.logger, "ERROR") as logs:
            self.sweep(at(10, 7))
            self.assert_delivery("delivered")
            self.assert_run(schedule, "running")
            # The waits: 5 minutes, then 30.
            for minute, attempts in ((0, 1), (15, 2), (30, 2), (45, 3)):
                self.sweep(at(10, 7, minute))
                self.assertEqual(self.delivery(unlucky).attempts, attempts, minute)

        self.assert_delivery("failed", "error", user=unlucky)
        self.assert_run(schedule, "failed", "delivery_failed")
        self.assertEqual(self.told(DELIVERED), [self.user.pk])
        self.assertNotIn("Ayesha", "\n".join(logs.output))

    def test_a_file_that_takes_too_long_waits_like_any_error(self) -> None:
        self._queued()

        with (
            self.clock(at(10, 7)),
            mock.patch.object(delivery_module, "build_file", side_effect=SoftTimeLimitExceeded),
            self.assertLogs(delivery_module.logger, "ERROR"),
        ):
            self._deliver()

            self.assertEqual(
                self.delivery().next_attempt_at, timezone.now() + datetime.timedelta(minutes=5)
            )

    def test_pdf_too_large_fails_without_retry(self) -> None:
        self.register(build=named("One", "Two"))
        schedule = self.scheduled(format="pdf")

        with mock.patch("core.exports.tabular.PDF_ROW_LIMIT", 1):
            self.sweep(at(10, 7))

        self.assert_delivery("failed", "pdf_too_large")
        self.assertEqual(self.delivery().attempts, 1)
        self.assert_run(schedule, "failed", "delivery_failed")

    def test_a_rule_the_report_applies_while_running_is_final(self) -> None:
        refusal = DomainRuleViolation({"period": "secret detail"})
        self.register(build=mock.Mock(side_effect=refusal))
        schedule = self.scheduled()

        with self.assertNoLogs(delivery_module.logger, "ERROR"):
            self.sweep(at(10, 7))

        self.assert_delivery("failed", "filters_invalid")
        self.assertEqual(self.delivery().attempts, 1)
        self.assert_run(schedule, "failed", "delivery_failed")

    def test_closing_a_closed_run_again_tells_nobody(self) -> None:
        self.register(build=named("One", "Two"))
        schedule = self.scheduled(format="pdf")
        with mock.patch("core.exports.tabular.PDF_ROW_LIMIT", 1):
            self.sweep(at(10, 7))
        self.assert_run(schedule, "failed", "delivery_failed")

        # As a sweep does that listed the run while it was still open.
        with tenant_atomic(self.tenant.pk):
            delivery_module.close_run(self.only_run(schedule).pk)

        self.assertEqual(self.told(FAILED), [self.user.pk])

    def test_failed_run_notifies_owner_once(self) -> None:
        colleague, _ = self.staff(*EXPORTER_KEYS)
        self.register(build=named("One", "Two"))
        self.scheduled(self.user, colleague, format="pdf")

        with mock.patch("core.exports.tabular.PDF_ROW_LIMIT", 1):
            self.sweep(at(10, 7))
            self.sweep(at(10, 7, 15))

        self.assertEqual(self.told(FAILED), [self.user.pk])

    def test_a_deleted_schedule_sends_nothing_more(self) -> None:
        schedule = self._queued()
        self.assertEqual(self.client.delete(f"{SCHEDULES}/{schedule['id']}").status_code, 204)

        self.sweep(at(10, 7, 15))

        self.assert_delivery("skipped", "schedule_deleted")
        self.assert_run(schedule, "skipped", "nobody_received")
        self.assertEqual(self.told(DELIVERED), [])
        self.assertEqual(self.told(FAILED), [])

    def _assert_only_the_overseer_is_told(self, owner_changes: Callable[[], None]) -> None:
        colleague, _ = self.staff(RUN)
        overseer, _ = self.staff(*OVERSEER_KEYS)
        # Neither can open the page the notice links to.
        self.staff(OVERSEE)
        self.staff(*OVERSEER_KEYS, is_restricted_principal=True)
        schedule = self._queued(colleague)
        owner_changes()

        self.sweep(at(10, 7, 15))

        self.assert_run(schedule, "skipped", "nobody_received")
        self.assertEqual(self.told(FAILED), [overseer.pk])

    def _owner_now_holds(self, *keys: str, **role: Any) -> None:
        self.lose_all_keys(self.user)
        grant(self.user, *keys, **role)

    def test_overseers_are_told_when_nobody_received_it_and_the_owner_left(self) -> None:
        def leaves() -> None:
            self.user.is_active = False
            self.user.save(update_fields=["is_active"])

        self._assert_only_the_overseer_is_told(leaves)

    def test_overseers_are_told_when_the_owner_is_only_a_guardian_now(self) -> None:
        self._assert_only_the_overseer_is_told(
            lambda: self._owner_now_holds(*OWNER_KEYS, is_restricted_principal=True)
        )

    def test_overseers_are_told_when_the_owner_cannot_open_the_schedule(self) -> None:
        kept = [key for key in OWNER_KEYS if key != SCHEDULE_VIEW]
        self._assert_only_the_overseer_is_told(lambda: self._owner_now_holds(*kept))

    def test_a_failed_recipient_counts_before_a_skipped_one(self) -> None:
        colleague, _ = self.staff(RUN)
        refusal = DomainRuleViolation({"period": "Too long."})
        self.register(build=mock.Mock(side_effect=refusal))
        schedule = self.scheduled(self.user, colleague)

        self.sweep(at(10, 7))

        self.assert_delivery("skipped", "no_access", user=colleague)
        self.assert_run(schedule, "failed", "delivery_failed")
        self.assertEqual(self.told(FAILED), [self.user.pk])

    def test_a_run_left_open_is_closed_by_the_next_sweep(self) -> None:
        schedule = self._queued()
        with tenant_context(self.tenant.id):
            ReportDelivery.objects.update(status="delivered")
        self.assertEqual(self.only_run(schedule).status, "running")

        self.sweep(at(10, 7, 15))

        self.assert_run(schedule, "succeeded")

    def _queued_weekly(self) -> dict[str, Any]:
        """Due on Thursday the 10th, so no newer run starts in the days after."""
        return self._queued(frequency="weekly", run_at={"time": "07:00", "weekday": 3})

    def _assert_given_up(self, schedule: dict[str, Any], *, told: list[Any]) -> None:
        self.assert_delivery("skipped", "too_late")
        self.assert_run(schedule, "skipped", "nobody_received")
        self.assertEqual(self.told(DELIVERED), [])
        self.assertEqual(self.told(FAILED), told)
        self.presigner.put.assert_not_called()

    def test_a_delivery_is_sent_for_a_day_and_then_given_up(self) -> None:
        schedule = self._queued_weekly()

        with mock.patch.object(sweep_module, "send_deliveries") as send:
            self.sweep(at(11, 7))
            self.assertEqual(send.call_args.args, (self.tenant.pk, [self.delivery().pk]))
        self.assert_delivery("pending")
        self.sweep(at(11, 7, 15))

        self._assert_given_up(schedule, told=[self.user.pk])

    def test_a_late_delivery_is_given_up_while_reporting_is_off(self) -> None:
        schedule = self._queued_weekly()
        disable_feature(self.tenant, "module.reports")

        self.sweep(at(10, 7, 15))
        self.assert_delivery("pending")
        self.sweep(at(11, 7, 15))

        self._assert_given_up(schedule, told=[])

    def test_a_late_delivery_is_given_up_while_the_school_is_suspended(self) -> None:
        schedule = self._queued_weekly()
        Tenant.objects.filter(pk=self.tenant.pk).update(status=TenantStatus.SUSPENDED)

        self.sweep(at(10, 7, 15))
        self.assert_delivery("pending")
        self.sweep(at(11, 7, 15))

        self._assert_given_up(schedule, told=[])

    def test_a_late_result_does_not_replace_a_newer_runs(self) -> None:
        schedule = self._queued()
        # The 11th's run is skipped while the 10th's is still open.
        with (
            mock.patch.object(sweep_module, "send_deliveries"),
            mock.patch.object(sweep_module, "resolve_recipients", return_value=[]),
        ):
            self.sweep(at(11, 7))

        with self.clock(at(11, 7, 1)):
            self._deliver()

        self.assertEqual([run.status for run in self.runs(schedule)], ["succeeded", "skipped"])
        self.assertEqual(self.row(schedule).last_run_status, "skipped")
