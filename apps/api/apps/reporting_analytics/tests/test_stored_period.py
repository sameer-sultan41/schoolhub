"""A report that stops taking a period still runs from what was stored when it took one (ADR-0075).

Each test stores a configuration with a fixed date, then registers the report again without a
period, as `fees.outstanding-aging` was.
"""

from __future__ import annotations

from typing import Any

from apps.reporting_analytics.exports.tests.base import ExportTestCase
from apps.reporting_analytics.schedules.tests.sending import SendingTestCase, at, named
from apps.reporting_analytics.tasks import sweep_report_schedules
from apps.reporting_analytics.tests.base import DELIVERIES, SAVED

PAST_DATE = {"period": {"name": "custom", "date": "2026-08-31"}}


class StoredReportPeriodTests(SendingTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.register(period="as_of", build=named("Then"))

    def stop_taking_a_period(self) -> None:
        self.register(period="none", build=named("Now"))

    def dated_report(self) -> dict[str, Any]:
        return self.save_report(name="Dated", config=PAST_DATE)

    def test_a_saved_report_runs(self) -> None:
        report = self.dated_report()
        self.stop_taking_a_period()

        response = self.client.post(f"{SAVED}/{report['id']}:run", {}, format="json")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"]["rows"], [{"name": "Now"}])

    def test_a_copy_is_made_without_the_period(self) -> None:
        report = self.dated_report()
        self.stop_taking_a_period()

        response = self.client.post(f"{SAVED}/{report['id']}:copy", {}, format="json")

        self.assertEqual(response.status_code, 201, response.content)
        self.assertIsNone(response.json()["data"]["config"]["period"])

    def test_a_saved_report_can_be_scheduled(self) -> None:
        report = self.dated_report()
        self.stop_taking_a_period()

        response = self.request_schedule(report=report)

        self.assertEqual(response.status_code, 201, response.content)

    def test_a_schedule_runs(self) -> None:
        schedule = self.scheduled(report=self.dated_report())
        self.stop_taking_a_period()

        self.sweep(at(10, 7))

        self.assert_run(schedule, "succeeded")
        self.assertEqual(self.names_sent(), ["Now"])

    def test_a_delivery_already_queued_is_sent(self) -> None:
        self.scheduled(report=self.dated_report())
        with self.clock(at(10, 7)), self.captureOnCommitCallbacks() as waiting:
            sweep_report_schedules()
        self.assertIsNotNone(self.delivery().config["period"])
        self.stop_taking_a_period()

        with self.clock(at(10, 7)), self.captureOnCommitCallbacks(execute=True):
            for send in waiting:
                send()

        self.assert_delivery("delivered")
        self.assertEqual(self.names_sent(), ["Now"])

    def test_a_delivered_file_is_still_downloaded(self) -> None:
        self.scheduled(report=self.dated_report())
        self.sweep(at(10, 7))
        delivery = self.delivery()
        self.stop_taking_a_period()

        shown = self.client.get(f"{DELIVERIES}/{delivery.pk}")
        response = self.client.post(f"{DELIVERIES}/{delivery.pk}:download")

        self.assertEqual(shown.json()["data"]["file"], "ready")
        self.assertEqual(response.status_code, 200, response.content)

    def test_a_request_that_sends_a_period_is_still_refused(self) -> None:
        self.stop_taking_a_period()

        self.assert_refused(self.run_report(**PAST_DATE), "period")
        body = {"name": "New", "report_key": "library.fake", "config": PAST_DATE}
        self.assert_refused(self.client.post(SAVED, body, format="json"), "period")


class QueuedExportPeriodTests(ExportTestCase):
    def test_a_queued_export_runs(self) -> None:
        self.register(period="as_of", build=named("Then"))
        job = self.queued(**PAST_DATE)
        self.assertIsNotNone(job.payload["period"])
        self.register(period="none", build=named("Now"))

        job = self.run_job(job)

        self.assertEqual(job.status, "succeeded", job.error)
        self.assertEqual(self.written_rows(), [["name"], ["Now"]])
