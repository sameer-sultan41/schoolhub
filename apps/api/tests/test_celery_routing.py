"""Every task lands on a queue a worker consumes.

A task routed nowhere goes to the default queue, and a queue no worker reads is a job that
stays `queued` forever: a 202 is returned and nothing ever runs. The attendance export and
import did exactly that. The consumed queues are read from the worker definitions themselves
(compose and both Terraform environments), so the test follows them.
"""

from __future__ import annotations

import re
from pathlib import Path

from django.test import SimpleTestCase

from config.celery import app

REPO_ROOT = Path(__file__).resolve().parents[3]
WORKER_DEFINITIONS = (
    REPO_ROOT / "infra/compose/docker-compose.yml",
    REPO_ROOT / "infra/terraform/envs/staging/main.tf",
    REPO_ROOT / "infra/terraform/envs/production/main.tf",
)
WORKER_QUEUES = re.compile(r'"worker".*?"-Q",\s*"([^"]+)"')


def consumed_queues(definition: Path) -> set[str]:
    found = WORKER_QUEUES.findall(definition.read_text())
    if not found:
        raise AssertionError(f"no celery worker -Q list in {definition}")
    return {queue for match in found for queue in match.split(",")}


def routed_queue(task_name: str) -> str:
    route = app.amqp.router.route({}, task_name, args=(), kwargs={})
    queue = route["queue"]
    return getattr(queue, "name", queue)


class CeleryRoutingTests(SimpleTestCase):
    def test_every_task_routes_to_a_queue_every_worker_consumes(self) -> None:
        app.loader.import_default_modules()
        tasks = sorted(name for name in app.tasks if not name.startswith("celery."))
        self.assertTrue(tasks, "no tasks were discovered")

        for definition in WORKER_DEFINITIONS:
            queues = consumed_queues(definition)
            for task in tasks:
                with self.subTest(task=task, worker=definition.relative_to(REPO_ROOT)):
                    self.assertIn(routed_queue(task), queues)

    def test_the_attendance_export_and_import_run_on_the_bulk_lane(self) -> None:
        for task in (
            "apps.attendance.tasks.export_attendance_report_task",
            "apps.attendance.tasks.import_attendance_task",
        ):
            with self.subTest(task=task):
                self.assertEqual(routed_queue(task), "bulk")

    def test_the_bulk_generation_of_certificates_runs_on_the_bulk_lane(self) -> None:
        app.loader.import_default_modules()
        task = "apps.certificates_documents.tasks.bulk_generate_task"

        self.assertIn(task, app.tasks)
        self.assertEqual(routed_queue(task), "bulk")

    def test_the_bulk_billing_of_riders_runs_on_the_bulk_lane(self) -> None:
        app.loader.import_default_modules()
        task = "apps.transport.tasks.bill_riders_task"

        self.assertIn(task, app.tasks)
        self.assertEqual(routed_queue(task), "bulk")

    def test_a_voucher_run_is_on_the_bulk_lane(self) -> None:
        app.loader.import_default_modules()
        task = "apps.fees_finance.tasks.print_voucher_run_task"

        self.assertIn(task, app.tasks)
        self.assertEqual(routed_queue(task), "bulk")

    def test_bulk_portal_invitations_run_on_the_bulk_lane(self) -> None:
        app.loader.import_default_modules()
        task = "apps.student_management.portal_invitations.tasks.send_portal_invitations_task"

        self.assertIn(task, app.tasks)
        self.assertEqual(routed_queue(task), "bulk")

    def test_the_account_email_tasks_run_on_the_transactional_lane(self) -> None:
        # Someone is waiting at a sign-in screen for these (ADR-0033).
        app.loader.import_default_modules()
        for task in (
            "core.rbac.invitations.tasks.send_invitation_email",
            "core.rbac.password_reset.tasks.send_password_reset_email",
            "core.rbac.password_reset.tasks.send_password_changed_email",
        ):
            with self.subTest(task=task):
                self.assertIn(task, app.tasks)
                self.assertEqual(routed_queue(task), "transactional")

    def test_the_platform_sweeps_run_on_bulk_and_their_notices_on_transactional(self) -> None:
        app.loader.import_default_modules()
        for task, queue in (
            ("apps.platform_admin.tasks.trial_reminders", "bulk"),
            ("apps.platform_admin.tasks.expire_trials", "bulk"),
            ("apps.platform_admin.tasks.dunning_sweep", "bulk"),
            ("apps.platform_admin.tasks.lapse_overrides", "bulk"),
            ("apps.platform_admin.tasks.snapshot_all", "bulk"),
            ("apps.platform_admin.tasks.close_expired_impersonations", "bulk"),
            # Lives in export/tasks.py, named into this namespace (ruling C5).
            ("apps.platform_admin.tasks.export_tenant", "bulk"),
            ("apps.platform_admin.tasks.send_trial_expiring_notice", "transactional"),
            ("apps.platform_admin.tasks.send_payment_failed_notice", "transactional"),
            ("apps.platform_admin.tasks.send_quota_threshold_notice", "transactional"),
        ):
            with self.subTest(task=task):
                self.assertIn(task, app.tasks)
                self.assertEqual(routed_queue(task), queue)

    def test_the_library_nightly_job_is_scheduled_on_the_bulk_lane(self) -> None:
        from django.conf import settings

        app.loader.import_default_modules()
        task = "apps.library.tasks.run_library_overdue"
        self.assertIn(task, app.tasks)
        self.assertEqual(routed_queue(task), "bulk")
        entry = settings.CELERY_BEAT_SCHEDULE["run-library-overdue"]
        self.assertEqual(entry["task"], task)
        self.assertEqual((entry["schedule"].hour, entry["schedule"].minute), ({7}, {20}))

    def test_the_library_file_jobs_run_on_the_bulk_lane(self) -> None:
        app.loader.import_default_modules()
        for name in ("import_titles_task", "export_titles_task", "print_labels_task"):
            task = f"apps.library.tasks.{name}"
            with self.subTest(task=task):
                self.assertIn(task, app.tasks)
                self.assertEqual(routed_queue(task), "bulk")

    def test_the_report_export_runs_on_the_bulk_lane(self) -> None:
        app.loader.import_default_modules()
        task = "apps.reporting_analytics.tasks.export_report_task"
        self.assertIn(task, app.tasks)
        self.assertEqual(routed_queue(task), "bulk")

    def test_the_report_schedule_tasks_run_on_the_bulk_lane(self) -> None:
        from django.conf import settings

        app.loader.import_default_modules()
        module = "apps.reporting_analytics.tasks"
        for name in ("sweep_report_schedules", "deliver_report", "prune_report_files"):
            with self.subTest(task=name):
                self.assertIn(f"{module}.{name}", app.tasks)
                self.assertEqual(routed_queue(f"{module}.{name}"), "bulk")

        sweep = settings.CELERY_BEAT_SCHEDULE["sweep-report-schedules"]
        self.assertEqual(sweep["task"], f"{module}.sweep_report_schedules")
        self.assertEqual(sweep["schedule"].minute, {0, 15, 30, 45})
        # A tick that waited for the next one is dropped.
        self.assertLess(sweep["options"]["expires"], 15 * 60)
        prune = settings.CELERY_BEAT_SCHEDULE["prune-report-files"]
        self.assertEqual(prune["task"], f"{module}.prune_report_files")

        # A worker is stopped before another may take its delivery.
        limit = app.tasks[f"{module}.deliver_report"].time_limit
        self.assertEqual(limit, 20 * 60)
        self.assertLess(limit, settings.REPORT_DELIVERY_CLAIM_SECONDS)

    def test_every_platform_sweep_is_on_the_beat_schedule(self) -> None:
        from django.conf import settings

        scheduled = {entry["task"] for entry in settings.CELERY_BEAT_SCHEDULE.values()}
        for task in (
            "trial_reminders",
            "expire_trials",
            "dunning_sweep",
            "lapse_overrides",
            "snapshot_all",
            "close_expired_impersonations",
        ):
            with self.subTest(task=task):
                self.assertIn(f"apps.platform_admin.tasks.{task}", scheduled)

    def test_the_inventory_notices_run_daily_on_bulk(self) -> None:
        from django.conf import settings

        task = "apps.inventory_assets.tasks.inventory_daily_notices"
        app.loader.import_default_modules()
        self.assertIn(task, app.tasks)
        self.assertEqual(routed_queue(task), "bulk")
        self.assertIn(task, {entry["task"] for entry in settings.CELERY_BEAT_SCHEDULE.values()})
