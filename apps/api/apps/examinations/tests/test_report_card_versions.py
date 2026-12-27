"""Reissuing a report card a family already has (ADR-0070, audit finding M26)."""

from __future__ import annotations

from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework import status

from apps.examinations import services, tasks
from apps.examinations.models import ReportCard, ReportCardStatus, Result
from apps.examinations.serializers import ReportCardSerializer
from apps.examinations.tests.test_report_card_download import REPORT_CARDS, RenderedCardsTestCase
from core.files.models import File
from core.jobs.models import BackgroundJob
from core.jobs.services import create_job
from core.tenancy.context import tenant_context


class ReissueTestCase(RenderedCardsTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            ReportCard.objects.filter(pk=self.mine.pk).update(
                class_teacher_remarks="Steady work.", principal_remarks="Well done."
            )
            self.mine.refresh_from_db()

    def regenerate(self) -> ReportCard:
        with tenant_context(self.tenant.id):
            result = Result.objects.alive().get(exam=self.exam, student=self.students[0])
            (card,) = services.prepare_report_cards(
                exam=self.exam, results=[result], summaries={}, actor_id=self.user.pk
            )
        return card

    def publish(self) -> None:
        with tenant_context(self.tenant.id):
            services.publish_report_cards(exam=self.exam, actor_id=self.user.pk)

    def family_cards(self) -> list[dict]:
        return self.student_client().get(REPORT_CARDS).json()["data"]


class ReissueTests(ReissueTestCase):
    def test_regenerating_a_published_card_leaves_it_with_the_family(self) -> None:
        card = self.regenerate()

        self.assertEqual((card.version, card.status), (2, ReportCardStatus.DRAFT))
        self.assertEqual(card.class_teacher_remarks, "Steady work.")
        self.assertEqual(card.principal_remarks, "Well done.")
        (seen,) = self.family_cards()
        self.assertEqual((seen["id"], seen["version"]), (str(self.mine.pk), 1))
        self.assertEqual(seen["file_id"], str(self.mine.file_id))
        response = self.download(self.mine, self.student_client())
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_regenerating_twice_keeps_one_new_version(self) -> None:
        first = self.regenerate()

        again = self.regenerate()

        self.assertEqual((again.pk, again.version), (first.pk, 2))

    def test_publishing_the_new_version_replaces_the_old_card(self) -> None:
        card = self.regenerate()
        self.render(card, ReportCardStatus.GENERATED)

        self.publish()

        (seen,) = self.family_cards()
        self.assertEqual((seen["id"], seen["version"]), (str(card.pk), 2))
        with tenant_context(self.tenant.id):
            self.mine.refresh_from_db()
            self.theirs.refresh_from_db()
        self.assertIsNotNone(self.mine.deleted_at)
        self.assertIsNotNone(self.mine.file_id)
        # A student whose card was not regenerated keeps it.
        self.assertIsNone(self.theirs.deleted_at)

    def test_preparing_costs_the_same_for_one_student_as_for_all(self) -> None:
        with tenant_context(self.tenant.id):
            results = list(Result.objects.alive().filter(exam=self.exam))

            def queries(batch) -> int:
                with CaptureQueriesContext(connection) as captured:
                    services.prepare_report_cards(
                        exam=self.exam, results=batch, summaries={}, actor_id=self.user.pk
                    )
                return len(captured.captured_queries)

            ReportCard.objects.filter(exam=self.exam).delete()
            created_one = queries(results[:1])
            ReportCard.objects.filter(exam=self.exam).delete()
            created_all = queries(results)
            reset_one = queries(results[:1])
            reset_all = queries(results)

        self.assertGreater(len(results), 1)
        self.assertEqual(created_one, created_all)
        self.assertEqual(reset_one, reset_all)


class ReissueRaceTests(ReissueTestCase):
    """What someone else commits between a read and a write must survive the write."""

    def run_generation(self, render) -> BackgroundJob:
        with tenant_context(self.tenant.id):
            job = create_job(
                tenant_id=self.tenant.pk,
                job_type="exams.report-cards",
                payload={"exam_id": str(self.exam.pk), "requested_by": str(self.user.pk)},
                actor_id=self.user.pk,
            )
        with mock.patch("core.documents.render_pdf", side_effect=render):
            tasks.generate_report_cards_task(
                tenant_id=str(self.tenant.pk), job_id=str(job.pk), actor_id=str(self.user.pk)
            )
        with tenant_context(self.tenant.id):
            job.refresh_from_db()
        return job

    def test_a_card_published_while_it_renders_again_stays_published(self) -> None:
        card = self.regenerate()
        self.render(card, ReportCardStatus.GENERATED)
        published_file = card.file_id

        def publish_then_render(html):
            # Another run rendered this version, and it was published meanwhile.
            ReportCard.objects.filter(pk=self.mine.pk).update(deleted_at=card.created_at)
            ReportCard.objects.filter(pk=card.pk).update(
                status=ReportCardStatus.PUBLISHED, file_id=published_file
            )
            return b"%PDF-stub"

        self.run_generation(publish_then_render)

        with tenant_context(self.tenant.id):
            card.refresh_from_db()
            retired = File.objects.filter(deleted_at__isnull=False).count()
        self.assertEqual(card.status, ReportCardStatus.PUBLISHED)
        self.assertEqual(card.file_id, published_file)
        self.assertEqual(retired, 1)

    def test_a_job_that_renders_nothing_fails_and_families_keep_their_cards(self) -> None:
        job = self.run_generation(RuntimeError("no renderer"))

        self.assertEqual(job.status, "failed")
        self.assertEqual(job.result["rendered"], 0)
        self.assertEqual(len(job.result["failed"]), len(self.students))
        self.assertEqual([card["id"] for card in self.family_cards()], [str(self.mine.pk)])

    def test_remarks_saved_as_the_card_is_published_are_refused(self) -> None:
        card = self.regenerate()
        self.render(card, ReportCardStatus.GENERATED)
        validate = ReportCardSerializer.is_valid

        def publish_then_validate(serializer, **kwargs):
            self.publish()
            return validate(serializer, **kwargs)

        with mock.patch.object(ReportCardSerializer, "is_valid", publish_then_validate):
            response = self.client.patch(
                f"{REPORT_CARDS}/{card.pk}", {"principal_remarks": "Late."}, format="json"
            )

        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT, response.json())
        with tenant_context(self.tenant.id):
            card.refresh_from_db()
        self.assertEqual(card.principal_remarks, "Well done.")

    def test_generation_sees_a_publish_it_waited_for(self) -> None:
        card = self.regenerate()
        self.render(card, ReportCardStatus.GENERATED)
        lock = services.lock_exam

        def publish_while_waiting(exam):
            with mock.patch.object(services, "lock_exam", lock):
                self.publish()
            return lock(exam)

        with mock.patch.object(services, "lock_exam", publish_while_waiting):
            newest = self.regenerate()

        self.assertEqual(newest.version, 3)
        self.assertEqual(newest.class_teacher_remarks, "Steady work.")

    def test_publishing_locks_the_exam_before_it_reads_a_card(self) -> None:
        self.render(self.regenerate(), ReportCardStatus.GENERATED)

        with CaptureQueriesContext(connection) as captured:
            self.publish()

        statements = [query["sql"] for query in captured.captured_queries]
        exam_lock = next(
            i for i, sql in enumerate(statements) if 'FROM "exams"' in sql and "FOR UPDATE" in sql
        )
        first_card = next(i for i, sql in enumerate(statements) if '"report_cards"' in sql)
        self.assertLess(exam_lock, first_card)
