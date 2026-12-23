"""`:bulk-issue`: one result per document, no number wasted, and one job for all the PDFs."""

from __future__ import annotations

import datetime
import uuid
from io import BytesIO
from unittest import mock

from django.utils import timezone

from apps.certificates_documents.approvals.tests.test_bulk import MARKER, fail_in_the_database
from apps.certificates_documents.bulk import services, viewset
from apps.certificates_documents.bulk.outcomes import (
    BULK_MAX,
    FAILED,
    NOT_FOUND,
    REFUSED,
    SERVER_ERROR,
)
from apps.certificates_documents.bulk.services import NOT_ISSUED
from apps.certificates_documents.documents.rules import ALREADY_ISSUED
from apps.certificates_documents.documents.tests.base import DOCUMENTS, PREPARER_KEYS
from apps.certificates_documents.models import (
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
    IssuedCertificate,
    TemplateCategory,
)
from apps.certificates_documents.registry import pdfs
from apps.certificates_documents.registry.services import ISSUE_KEY, NOT_APPROVED
from apps.certificates_documents.registry.tests.base import IssueAPITestCase
from apps.certificates_documents.rendering.layout import SIGNATURE_UNREADABLE
from apps.certificates_documents.tests.factories import (
    AcademicSessionFactory,
    StudentFactory,
    UserFactory,
)
from apps.certificates_documents.uploads import SIGNATURE
from apps.student_management.models import (
    StudentStatus,
    StudentTransfer,
    TransferStatus,
    TransferType,
)
from apps.student_management.tests.factories import StudentTransferFactory
from core.audit.models import AuditLog
from core.documents.tests.test_pdf import PNG
from core.files.tests.factories import FileFactory
from core.jobs.models import BackgroundJob
from core.tenancy.context import tenant_context

ISSUED = DocumentStatus.ISSUED
PRESIGNER = "apps.certificates_documents.rendering.images.get_presigner"


class BulkIssueTestCase(IssueAPITestCase):
    def post(self, *ids, client=None, key: str | None = None):
        headers = {"HTTP_IDEMPOTENCY_KEY": key} if key else {}
        return (client or self.client).post(
            f"{DOCUMENTS}:bulk-issue", {"ids": [str(pk) for pk in ids]}, format="json", **headers
        )

    def bulk(self, *ids, **options) -> dict:
        response = self.post(*ids, **options)
        self.assertEqual(response.status_code, 200, response.json())
        return response.json()["data"]

    def serials(self) -> dict[uuid.UUID, str]:
        """Each issued document's number."""
        with tenant_context(self.tenant.id):
            return dict(
                IssuedCertificate.objects.values_list("generated_document_id", "serial_number")
            )


class BulkIssueTests(BulkIssueTestCase):
    def render_jobs(self) -> list[BackgroundJob]:
        with tenant_context(self.tenant.id):
            return list(BackgroundJob.objects.filter(job_type=pdfs.RENDER_JOB))

    def test_bulk_issue_partial_failure_keeps_serials_gapless(self) -> None:
        template = self.template(serial_format="A-{seq}", one_per_session=True)
        # Issued in the order of their ids. The second person already has one by then.
        people = [self.student, self.student, self.outsider(), self.outsider()]
        first, repeated, broken, last = (
            self.approved(template, id=uuid.UUID(int=number), student=person)
            for number, person in enumerate(people, start=1)
        )
        record = viewset.record_issued

        def record_or_break(request, issued) -> None:
            # Its number is taken by now, so only the savepoint can give it back.
            if issued.before.pk == broken.pk:
                fail_in_the_database()
            record(request, issued)

        with (
            mock.patch.object(viewset, "record_issued", side_effect=record_or_break),
            self.assertLogs(services.logger, "ERROR") as logs,
        ):
            rows = self.bulk(first.pk, repeated.pk, broken.pk, last.pk)["results"]

        self.assertEqual(
            [(row["outcome"], row["code"], row["message"]) for row in rows],
            [
                (ISSUED, None, None),
                (REFUSED, "domain_rule_violation", ALREADY_ISSUED),
                (FAILED, SERVER_ERROR, NOT_ISSUED),
                (ISSUED, None, None),
            ],
        )
        self.assertEqual(self.serials(), {first.pk: "A-1", last.pk: "A-2"})
        for document in (repeated, broken):
            self.assertEqual(self.stored(document.pk).status, DocumentStatus.APPROVED)
        (line,) = logs.output
        self.assertIn(str(broken.pk), line)
        self.assertIn("DataError", line)
        self.assertNotIn(MARKER, line)

    def test_documents_are_issued_in_the_order_of_their_number_series(self) -> None:
        """The counters' order. By id, or by the format alone, last year's would come second."""
        template = self.template(serial_format="{session}-{seq}")
        with tenant_context(self.tenant.id):
            last_year = AcademicSessionFactory(tenant=self.tenant, name="1999-00")
            returned, never_enrolled = StudentFactory.create_batch(
                2, tenant=self.tenant, campus=self.campus
            )
        self.enrol(returned, session=last_year)
        people = [self.student, returned, never_enrolled]
        this_year, earlier, unenrolled = (
            self.approved(template, id=uuid.UUID(int=number), student=person)
            for number, person in enumerate(people, start=1)
        )
        issued = []
        record = viewset.record_issued

        def note(request, row) -> None:
            issued.append((row.before.pk, row.certificate.serial_number))
            record(request, row)

        with mock.patch.object(viewset, "record_issued", side_effect=note):
            self.bulk(this_year.pk, earlier.pk, unenrolled.pk)

        self.assertEqual(
            issued,
            [
                (earlier.pk, "1999-00-1"),
                (this_year.pk, f"{self.session.name}-1"),
                (unenrolled.pk, f"{self.session.name}-2"),
            ],
        )

    def test_results_keep_the_order_sent_and_one_job_renders_them_all(self) -> None:
        template = self.template()
        first, second = self.approved(template), self.approved(template)
        draft, unknown = self.document(template), uuid.uuid4()

        with self.captureOnCommitCallbacks() as callbacks:
            data = self.bulk(second.pk, unknown, draft.pk, first.pk)

        self.assertEqual(
            [(row["id"], row["outcome"]) for row in data["results"]],
            [
                (str(second.pk), ISSUED),
                (str(unknown), NOT_FOUND),
                (str(draft.pk), REFUSED),
                (str(first.pk), ISSUED),
            ],
        )
        self.assertEqual(data["results"][2]["message"], NOT_APPROVED)
        (job,) = self.render_jobs()
        self.assertEqual(data["render_job_id"], str(job.pk))
        self.assertEqual(
            set(job.payload["certificate_ids"]),
            {str(self.certificate_of(document).pk) for document in (first, second)},
        )
        self.assertEqual(len(callbacks), 1)
        with tenant_context(self.tenant.id):
            logged = AuditLog.objects.filter(action="issue").values_list("resource_id", flat=True)
            self.assertEqual({str(pk) for pk in logged}, {str(first.pk), str(second.pk)})

    def test_nothing_issued_queues_no_job(self) -> None:
        data = self.bulk(self.document().pk, uuid.uuid4())

        self.assertIsNone(data["render_job_id"])
        self.assertEqual(self.render_jobs(), [])
        self.assertEqual(self.certificate_count(), 0)

    def test_a_repeated_request_with_one_key_gets_the_first_answer(self) -> None:
        document = self.approved()
        first = self.bulk(document.pk, key="one-key")

        self.assertEqual(self.bulk(document.pk, key="one-key"), first)

        self.assertEqual(first["results"][0]["outcome"], ISSUED)
        self.assertEqual(self.certificate_count(), 1)
        self.assertEqual(len(self.render_jobs()), 1)

    def test_a_transfer_certificate_is_linked_to_its_transfer(self) -> None:
        self.leave()
        with tenant_context(self.tenant.id):
            self.student.status = StudentStatus.TRANSFERRED
            self.student.save(update_fields=["status", "updated_at"])
            transfer = StudentTransferFactory(
                tenant=self.tenant,
                student=self.student,
                from_campus=self.campus,
                transfer_type=TransferType.OUTGOING,
                status=TransferStatus.COMPLETED,
                decided_by=self.user.pk,
                decided_at=timezone.now(),
                effective_date=datetime.date(2026, 8, 31),
            )
        document = self.approved(self.template(category=TemplateCategory.TRANSFER_CERTIFICATE))

        self.assertEqual(self.bulk(document.pk)["results"][0]["outcome"], ISSUED)

        with tenant_context(self.tenant.id):
            linked = StudentTransfer.objects.get(pk=transfer.pk).certificate_document_id
        self.assertEqual(linked, document.pk)

    def test_an_id_the_caller_cannot_see_reads_as_an_unknown_one(self) -> None:
        user, _ = self.class_teacher()
        self.allow(ISSUE_KEY, user=user)  # for the whole school; what they may see is narrower
        hidden, unknown = self.approved(student=self.outsider()), uuid.uuid4()

        rows = self.bulk(hidden.pk, unknown, client=self.bearer_client(user))["results"]

        self.assertEqual([row.pop("id") for row in rows], [str(hidden.pk), str(unknown)])
        self.assertEqual(rows[0], rows[1])
        self.assertEqual(rows[0]["outcome"], NOT_FOUND)
        self.assertEqual(self.stored(hidden.pk).status, DocumentStatus.APPROVED)

    def test_the_number_of_ids_is_limited(self) -> None:
        document = self.approved()
        others = [uuid.uuid4() for _ in range(BULK_MAX)]

        self.assertEqual(self.post(document.pk, *others).status_code, 400)
        self.assertEqual(self.post().status_code, 400)
        self.assertEqual(self.certificate_count(), 0)

        self.assertEqual(len(self.bulk(document.pk, *others[:-1])["results"]), BULK_MAX)

    def test_it_needs_the_issue_key(self) -> None:
        document: GeneratedDocument = self.approved()
        user = UserFactory(tenant=self.tenant)
        self.allow(*PREPARER_KEYS, user=user)

        self.assertEqual(self.post(document.pk, client=self.bearer_client(user)).status_code, 403)
        self.assertEqual(self.certificate_count(), 0)

        self.allow(ISSUE_KEY, user=user)
        rows = self.bulk(document.pk, client=self.bearer_client(user))["results"]
        self.assertEqual(rows[0]["outcome"], ISSUED)


class BulkIssueImageTests(BulkIssueTestCase):
    """A template's stored images are checked once for the batch."""

    def signed_template(self, **values) -> DocumentTemplate:
        with tenant_context(self.tenant.id):
            signature = FileFactory(tenant=self.tenant, purpose=SIGNATURE.key)
        signatory = {
            "title": "Principal",
            "name_source": "fixed",
            "signature_file_id": str(signature.pk),
        }
        return self.template(signatory_config=[signatory], **values)

    def results(self, *documents: GeneratedDocument) -> list[tuple]:
        rows = self.bulk(*(document.pk for document in documents))["results"]
        return [(row["outcome"], row["code"], row["message"]) for row in rows]

    def test_each_templates_images_are_read_once_before_the_first_number(self) -> None:
        documents = [
            self.approved(template)
            for template in (self.signed_template(), self.signed_template())
            for _ in range(3)
        ]
        reads_by_then: list[int] = []
        record = viewset.record_issued

        with mock.patch(PRESIGNER) as presigner:
            stored = presigner.return_value.open
            stored.side_effect = lambda storage_key: BytesIO(PNG)

            def note(request, issued) -> None:
                reads_by_then.append(stored.call_count)
                record(request, issued)

            with mock.patch.object(viewset, "record_issued", side_effect=note):
                self.assertEqual(self.results(*documents), [(ISSUED, None, None)] * 6)

        self.assertEqual(reads_by_then, [2] * 6)

    def test_an_unreadable_image_refuses_only_its_own_templates_documents(self) -> None:
        # The test storage opens every file as empty, so this signature is unreadable.
        unreadable = self.signed_template(serial_format="A-{seq}")
        good = self.template(serial_format="B-{seq}")
        first, issued, second = (
            self.approved(template) for template in (unreadable, good, unreadable)
        )

        refused = (REFUSED, "domain_rule_violation", SIGNATURE_UNREADABLE)
        self.assertEqual(
            self.results(first, issued, second), [refused, (ISSUED, None, None), refused]
        )
        self.assertEqual(self.serials(), {issued.pk: "B-1"})

    def test_storage_that_breaks_fails_only_the_documents_that_need_it(self) -> None:
        broken = self.approved(self.signed_template())
        good = self.approved()

        with (
            mock.patch(PRESIGNER) as presigner,
            self.assertLogs(services.logger, "ERROR") as logs,
        ):
            presigner.return_value.open.side_effect = OSError(MARKER)
            rows = self.results(broken, good)

        self.assertEqual(rows, [(FAILED, SERVER_ERROR, NOT_ISSUED), (ISSUED, None, None)])
        (line,) = logs.output
        self.assertIn("OSError", line)
        self.assertNotIn(MARKER, line)
