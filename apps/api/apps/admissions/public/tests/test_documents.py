"""The applicant's document uploads: a slot and S3 POST policy, then `:confirm` (D6, ADR-0043).

`POST application/documents` hands out a slot (`application_document_uploads`) holding a
`pending` File; `:confirm` HEADs the object and attaches a `pending` document. Tests run on
the `NullPresigner`, so where the object's presence matters `get_presigner` is patched.
"""

from __future__ import annotations

import base64
import datetime
import json
import uuid
from unittest import mock

from django.core.cache import cache
from django.test import override_settings
from django.utils import timezone

from apps.admissions.application_documents.services import (
    UploadLimitReached,
    attach_document,
    reject_document,
)
from apps.admissions.applications import services as application_services
from apps.admissions.models import (
    ApplicationDocument,
    ApplicationDocumentUpload,
    ApplicationStatus,
    VerificationStatus,
)
from apps.admissions.public.tests.base import APPLICATION_URL, PLATFORM, make_school
from apps.admissions.public.tests.test_applications import REQUEST_ID, PublicApplicationCase
from core.files.models import File, FileStatus
from core.files.services import create_upload
from core.files.storage import NullPresigner
from core.files.tasks import expire_tenant_pending_uploads
from core.files.tests.test_storage import STORAGE
from core.tenancy.context import tenant_context

DOCUMENTS_URL = f"{APPLICATION_URL}/documents"
PRESIGNER = "core.files.services.get_presigner"
PURPOSE = "admissions.application-document"
ADMISSIONS_BUCKET = "core.api.throttling.PublicAdmissionsTenantThrottle"
UPLOAD_BUCKET = "core.api.throttling.PublicApplicationUploadThrottle"


def confirm_url(upload_id) -> str:
    return f"{DOCUMENTS_URL}/{upload_id}:confirm"


def presigner_finding(found: dict | None) -> mock.Mock:
    """A presigner whose HEAD reports ``found`` (None: nothing at the key)."""
    presigner = mock.Mock(wraps=NullPresigner())
    presigner.head.return_value = found
    return presigner


class PublicDocumentCase(PublicApplicationCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.campaign.required_documents = ["birth_certificate", "photo"]
            self.campaign.save(update_fields=["required_documents"])
        self.token = self.applied_token()

    def file_body(self, **overrides) -> dict:
        body = {
            "document_type": "birth_certificate",
            "original_name": "birth.pdf",
            "mime_type": "application/pdf",
            "size_bytes": 1234,
        }
        body.update(overrides)
        return body

    def presign(self, token=None, **overrides):
        cache.clear()  # many calls per test: keep the per-IP bucket out of it
        headers = self.headers(captcha=None, key=None, token=token or self.token)
        body = self.file_body(**overrides)
        return self.client.post(DOCUMENTS_URL, body, format="json", **headers)

    def slot(self, token=None, **overrides) -> str:
        response = self.presign(token, **overrides)
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["data"]["upload_id"]

    def confirm(self, upload_id, token=None, **header_overrides):
        cache.clear()
        headers = self.headers(
            captcha=None, key=None, token=token or self.token, **header_overrides
        )
        return self.client.post(confirm_url(upload_id), {}, format="json", **headers)

    def confirmed(self, **overrides) -> ApplicationDocument:
        response = self.confirm(self.slot(**overrides))
        self.assertEqual(response.status_code, 200, response.content)
        with tenant_context(self.tenant.id):
            return ApplicationDocument.objects.get(pk=response.json()["data"]["document_id"])

    def file_of(self, upload_id) -> File:
        with tenant_context(self.tenant.id):
            return File.objects.get(pk=ApplicationDocumentUpload.objects.get(pk=upload_id).file_id)

    def sweep(self, upload_id) -> None:
        """What the pending sweep does once the slot's policy has expired."""
        with tenant_context(self.tenant.id):
            File.objects.filter(pk=self.file_of(upload_id).pk).update(
                created_at=timezone.now() - datetime.timedelta(hours=1)
            )
        expire_tenant_pending_uploads(self.tenant.pk)

    def documents(self) -> list[dict]:
        cache.clear()
        response = self.status_of(self.token)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]["documents"]

    def code(self, response) -> str:
        return response.json()["error"]["code"]


class PresignTests(PublicDocumentCase):
    def test_presign_returns_post_policy_for_allowed_type(self) -> None:
        presigner = presigner_finding({"size_bytes": 1234})
        with mock.patch(PRESIGNER, return_value=presigner):
            response = self.presign()

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response["Cache-Control"], "no-store")
        data = response.json()["data"]
        self.assertEqual(set(data), {"upload_id", "upload"})
        self.assertEqual(set(data["upload"]), {"url", "fields", "expires_at"})
        with tenant_context(self.tenant.id):
            slot = ApplicationDocumentUpload.objects.get(pk=data["upload_id"])
            file = File.objects.get(pk=slot.file_id)
            self.assertEqual(ApplicationDocument.objects.count(), 0)
        self.assertEqual((slot.document_type, slot.title), ("birth_certificate", ""))
        self.assertEqual(slot.application_id, self.application().pk)
        self.assertEqual(
            (file.status, file.purpose, file.size_bytes, file.created_by),
            (FileStatus.PENDING, PURPOSE, 1234, None),
        )
        # The policy is the exact-size POST (ADR-0043), for this file's key and type.
        presigner.presign_post.assert_called_once_with(
            storage_key=file.storage_key, mime_type="application/pdf", size_bytes=1234
        )
        self.assertEqual(data["upload"]["fields"]["key"], file.storage_key)
        self.assertEqual(data["upload"]["fields"]["Content-Type"], "application/pdf")

    @override_settings(**STORAGE, S3_PUBLIC_ENDPOINT_URL="")
    def test_a_crafted_name_cannot_widen_the_policy_to_a_key_prefix(self) -> None:
        # boto3 turns a key ending in `${filename}` into `starts-with $key`: any number of
        # objects under the tenant's prefix for 15 minutes. The real signer, offline.
        response = self.presign(original_name="x${filename}")

        self.assertEqual(response.status_code, 201, response.content)
        fields = response.json()["data"]["upload"]["fields"]
        policy = json.loads(base64.b64decode(fields["policy"]))
        file = self.file_of(response.json()["data"]["upload_id"])
        self.assertIn({"key": file.storage_key}, policy["conditions"])
        self.assertNotIn("starts-with", json.dumps(policy))
        self.assertNotIn("${", json.dumps(policy))
        self.assertEqual(fields["key"], file.storage_key)
        self.assertEqual(file.original_name, "x${filename}")

    def test_type_and_size_follow_the_upload_purpose(self) -> None:
        for label, overrides in (
            ("type", {"mime_type": "text/html", "original_name": "x.html"}),
            ("size", {"size_bytes": 10 * 1024 * 1024 + 1}),
        ):
            with self.subTest(label):
                self.assertEqual(self.presign(**overrides).status_code, 422)
        with tenant_context(self.tenant.id):
            self.assertEqual(File.objects.count(), 0)
            self.assertEqual(ApplicationDocumentUpload.objects.count(), 0)

    def test_document_type_not_in_campaign_checklist_or_other_is_400(self) -> None:
        refused = self.presign(document_type="report_card")
        self.assertEqual(refused.status_code, 400, refused.content)
        self.assertIn("document_type", [row["field"] for row in refused.json()["error"]["details"]])

        untitled = self.presign(document_type="other")
        self.assertEqual(untitled.status_code, 400, untitled.content)
        self.assertIn("title", [row["field"] for row in untitled.json()["error"]["details"]])

        self.assertEqual(self.presign(document_type="photo").status_code, 201)
        self.assertEqual(
            self.presign(document_type="other", title="Vaccination card").status_code, 201
        )
        with tenant_context(self.tenant.id):
            self.assertEqual(
                sorted(ApplicationDocumentUpload.objects.values_list("document_type", flat=True)),
                ["other", "photo"],
            )

    def test_upload_refused_after_decision(self) -> None:
        early = self.slot()  # handed out while the application still took uploads
        for status in (
            ApplicationStatus.DECISION_PENDING,
            ApplicationStatus.ACCEPTED,
            ApplicationStatus.WITHDRAWN,
        ):
            self.set_status(self.application(), status)
            with self.subTest(status):
                self.assertEqual(self.presign().status_code, 409)
                self.assertEqual(self.confirm(early).status_code, 409)
        with tenant_context(self.tenant.id):
            self.assertEqual(ApplicationDocument.objects.count(), 0)
            self.assertEqual(ApplicationDocumentUpload.objects.count(), 1)

    def test_status_says_whether_uploads_are_still_taken(self) -> None:
        takes = {
            ApplicationStatus.DRAFT,
            ApplicationStatus.SUBMITTED,
            ApplicationStatus.UNDER_REVIEW,
            ApplicationStatus.DOCUMENTS_PENDING,
        }
        for status in ApplicationStatus.values:
            self.set_status(self.application(), status)
            with self.subTest(status):
                data = self.status_of(self.token).json()["data"]
                self.assertIs(data["can_upload"], status in takes)
                if status not in takes:
                    # The flag is the rule the slot request applies, not a second opinion.
                    self.assertEqual(self.presign().status_code, 409)

    def test_uploads_allowed_until_a_decision(self) -> None:
        for status, kind, title in (
            (ApplicationStatus.DRAFT, "birth_certificate", ""),
            (ApplicationStatus.SUBMITTED, "photo", ""),
            (ApplicationStatus.UNDER_REVIEW, "other", "Letter"),
            (ApplicationStatus.DOCUMENTS_PENDING, "other", "Card"),
        ):
            self.set_status(self.application(), status)
            with self.subTest(status):
                document = self.confirmed(document_type=kind, title=title)
                self.assertEqual(document.verification_status, VerificationStatus.PENDING)

    def test_per_type_and_total_caps_count_confirmed_and_live_pending(self) -> None:
        confirmed = self.confirmed()
        pending = [self.slot(), self.slot()]
        # Per type: one confirmed and two live pending fill the three places.
        full = self.presign()
        self.assertEqual(full.status_code, 409, full.content)
        self.assertEqual(self.code(full), "upload_limit_reached")
        self.assertEqual(self.presign(document_type="photo").status_code, 201)

        # A swept pending file frees its place.
        self.sweep(pending[0])
        self.assertEqual(self.presign().status_code, 201)
        self.assertEqual(self.code(self.presign()), "upload_limit_reached")

        # Per application, with a smaller cap: everything live counts, a swept slot does not.
        with mock.patch(
            "apps.admissions.application_documents.services.MAX_UPLOADS_PER_APPLICATION", 4
        ):
            # confirmed + 2 pending birth + 1 pending photo = 4 of 4.
            over = self.presign(document_type="other", title="Letter")
            self.assertEqual(over.status_code, 409, over.content)
            self.assertEqual(self.code(over), "upload_limit_reached")
            self.sweep(pending[1])
            self.assertEqual(self.presign(document_type="other", title="Letter").status_code, 201)
        with tenant_context(self.tenant.id):
            self.assertEqual(ApplicationDocument.objects.get().pk, confirmed.pk)

    def test_a_rejected_document_counts_toward_the_total_not_its_type(self) -> None:
        for _ in range(3):
            document = self.confirmed()
            with tenant_context(self.tenant.id):
                reject_document(document=document, reason="Blurred", actor_id=uuid.uuid4())
        # Three rejected birth certificates leave the type open ...
        self.assertEqual(self.presign().status_code, 201)
        # ... but count toward the application's total.
        with mock.patch(
            "apps.admissions.application_documents.services.MAX_UPLOADS_PER_APPLICATION", 4
        ):
            self.assertEqual(self.code(self.presign(document_type="photo")), "upload_limit_reached")

    def test_staff_attach_uses_the_same_caps(self) -> None:
        for _ in range(3):
            self.slot()
        staff_file = self.ready_file()
        application = self.application()
        with tenant_context(self.tenant.id), self.assertRaises(UploadLimitReached):
            attach_document(
                application=application,
                document_type="birth_certificate",
                file=staff_file,
                actor_id=uuid.uuid4(),
            )

    def ready_file(self) -> File:
        with tenant_context(self.tenant.id):
            return File.objects.create(
                tenant=self.tenant,
                storage_key=f"tenants/{self.tenant.pk}/{PURPOSE}/{uuid.uuid4().hex}-staff.pdf",
                original_name="staff.pdf",
                mime_type="application/pdf",
                size_bytes=10,
                purpose=PURPOSE,
                status=FileStatus.READY,
            )


class ConfirmTests(PublicDocumentCase):
    def test_confirm_attaches_a_pending_document_with_its_file_ready(self) -> None:
        upload_id = self.slot(document_type="other", title="Vaccination card")

        response = self.confirm(upload_id)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response["Cache-Control"], "no-store")
        data = response.json()["data"]
        with tenant_context(self.tenant.id):
            document = ApplicationDocument.objects.get(pk=data["document_id"])
        self.assertEqual(
            data,
            {
                "document_id": str(document.pk),
                "document_type": "other",
                "title": "Vaccination card",
                "verification_status": "pending",
            },
        )
        self.assertEqual(document.file_id, self.file_of(upload_id).pk)
        self.assertEqual(self.file_of(upload_id).status, FileStatus.READY)
        self.assertEqual(document.created_by, None)
        self.assertEqual(
            [(row["document_type"], row["verification_status"]) for row in self.documents()],
            [("other", "pending")],
        )

    def test_a_second_confirm_returns_the_same_document(self) -> None:
        upload_id = self.slot()
        first = self.confirm(upload_id)
        second = self.confirm(upload_id)

        self.assertEqual(second.status_code, 200, second.content)
        self.assertEqual(second.json()["data"], first.json()["data"])
        with tenant_context(self.tenant.id):
            self.assertEqual(ApplicationDocument.objects.count(), 1)

    def test_a_retried_confirm_after_a_decision_returns_the_same_document(self) -> None:
        # The first response was lost, and staff decided before the applicant retried.
        for status in (ApplicationStatus.DECISION_PENDING, ApplicationStatus.ACCEPTED):
            with self.subTest(status):
                self.set_status(self.application(), ApplicationStatus.SUBMITTED)
                upload_id = self.slot()
                first = self.confirm(upload_id)
                self.assertEqual(first.status_code, 200, first.content)
                self.set_status(self.application(), status)

                retry = self.confirm(upload_id)

                self.assertEqual(retry.status_code, 200, retry.content)
                self.assertEqual(retry.json()["data"], first.json()["data"])

    def test_confirm_without_object_is_409_and_releases_the_slot(self) -> None:
        upload_id = self.slot()

        with mock.patch(PRESIGNER, return_value=presigner_finding(None)):
            missing = self.confirm(upload_id)

        self.assertEqual(missing.status_code, 409, missing.content)
        self.assertEqual(self.code(missing), "upload_missing")
        with tenant_context(self.tenant.id):
            slot = ApplicationDocumentUpload.objects.get(pk=upload_id)
            self.assertIsNotNone(slot.deleted_at)
            self.assertEqual(ApplicationDocument.objects.count(), 0)
        # The pending File stays for core's sweep, as on delete.
        self.assertEqual(self.file_of(upload_id).status, FileStatus.PENDING)
        self.assertEqual(self.documents(), [])
        # The released slot opens nothing, even once the file arrives: start again.
        with mock.patch(PRESIGNER, return_value=presigner_finding({"size_bytes": 1234})):
            late = self.confirm(upload_id)
        self.assertEqual(late.status_code, 404, late.content)

    def test_failed_confirms_do_not_use_up_the_per_type_cap(self) -> None:
        # More failed tries than the type's three places.
        for _ in range(4):
            upload_id = self.slot()
            with mock.patch(PRESIGNER, return_value=presigner_finding(None)):
                self.assertEqual(self.code(self.confirm(upload_id)), "upload_missing")

        retry = self.presign()

        self.assertEqual(retry.status_code, 201, retry.content)

    def test_confirm_of_another_applications_file_is_404(self) -> None:
        _, other_token = self.seeded(self.tenant)
        theirs = self.slot(token=other_token)

        mine = self.confirm(theirs, HTTP_X_REQUEST_ID=REQUEST_ID)
        unknown = self.confirm(uuid.uuid4(), HTTP_X_REQUEST_ID=REQUEST_ID)
        bad_token = self.confirm(theirs, token="x" * 43, HTTP_X_REQUEST_ID=REQUEST_ID)

        self.assert_refused_alike({"theirs": mine, "unknown": unknown, "bad token": bad_token})
        self.assertEqual(self.file_of(theirs).status, FileStatus.PENDING)
        with tenant_context(self.tenant.id):
            self.assertEqual(ApplicationDocument.objects.count(), 0)

    def test_confirm_of_a_swept_file_is_409(self) -> None:
        # The sweep ran before the request: the slot's File is gone.
        swept = self.slot()
        self.sweep(swept)
        before = self.confirm(swept)
        self.assertEqual(before.status_code, 409, before.content)

        # The sweep runs between the load and the write: the conditional update refuses.
        racing = self.slot()
        racing_file = self.file_of(racing)

        def sweep_then_find(*, storage_key):
            File.objects.filter(pk=racing_file.pk).update(deleted_at=timezone.now())
            return {"size_bytes": 1234}

        presigner = presigner_finding(None)
        presigner.head.side_effect = sweep_then_find
        with mock.patch(PRESIGNER, return_value=presigner):
            during = self.confirm(racing)
        self.assertEqual(during.status_code, 409, during.content)

        with tenant_context(self.tenant.id):
            self.assertEqual(ApplicationDocument.objects.count(), 0)
            self.assertFalse(File.objects.filter(status=FileStatus.READY).exists())

    def test_reupload_after_reject_keeps_history(self) -> None:
        first = self.confirmed()
        self.set_status(self.application(), ApplicationStatus.UNDER_REVIEW)
        with tenant_context(self.tenant.id):
            reject_document(document=first, reason="Blurred scan", actor_id=uuid.uuid4())

        second = self.confirmed()

        self.assertNotEqual(second.pk, first.pk)
        with tenant_context(self.tenant.id):
            first.refresh_from_db()
        self.assertEqual(
            (first.verification_status, first.rejection_reason, first.deleted_at),
            (VerificationStatus.REJECTED, "Blurred scan", None),
        )
        self.assertEqual(
            sorted(
                (row["verification_status"], row["rejection_reason"]) for row in self.documents()
            ),
            [("pending", ""), ("rejected", "Blurred scan")],
        )

    def test_deleting_the_application_leaves_the_pending_object_to_the_sweep(self) -> None:
        upload_id = self.slot()
        pending = self.file_of(upload_id)
        kept_id = self.confirmed(document_type="photo").file_id
        presigner = presigner_finding(None)
        with (
            mock.patch(PRESIGNER, return_value=presigner),
            self.captureOnCommitCallbacks(execute=True),
            tenant_context(self.tenant.id),
        ):
            application_services.soft_delete_application(
                application=self.application(), actor_id=None
            )
        with tenant_context(self.tenant.id):
            slot = ApplicationDocumentUpload.objects.get(pk=upload_id)
            pending.refresh_from_db()
            kept = File.objects.get(pk=kept_id)
        self.assertIsNotNone(slot.deleted_at)
        # The POST policy is still valid: deleting now would let a late POST leave an object no
        # row tracks. The File stays live and pending for the sweep.
        self.assertIsNone(pending.deleted_at)
        presigner.delete.assert_not_called()
        # A confirmed document's file is the school's record, kept as before.
        self.assertIsNone(kept.deleted_at)

        with tenant_context(self.tenant.id):
            File.objects.filter(pk=pending.pk).update(
                created_at=timezone.now() - datetime.timedelta(hours=1)
            )
        swept = mock.Mock(wraps=NullPresigner())
        with mock.patch("core.files.tasks.get_presigner", return_value=swept):
            expire_tenant_pending_uploads(self.tenant.id)
        with tenant_context(self.tenant.id):
            pending.refresh_from_db()
        self.assertIsNotNone(pending.deleted_at)
        swept.delete.assert_called_once_with(storage_key=pending.storage_key)


class UploadBudgetTests(PublicDocumentCase):
    """Anonymous uploads reserve storage, so they get their own cap and bucket (ADR-0043)."""

    def post_presign(self, token=None, *, slug="greenfield", origin=None, body=None, **extra):
        """A presign that leaves the throttle buckets alone (`presign` clears the cache)."""
        headers = self.headers(
            slug=slug,
            origin=origin or "default",
            captcha=None,
            key=None,
            token=token or self.token,
            **extra,
        )
        return self.client.post(DOCUMENTS_URL, body or self.file_body(), format="json", **headers)

    @override_settings(PUBLIC_UPLOAD_PENDING_BYTES_PER_SCHOOL=2000)
    def test_the_pending_public_bytes_are_capped_per_school(self) -> None:
        self.slot()
        refused = self.presign()

        self.assertEqual(refused.status_code, 409, refused.content)
        self.assertEqual(self.code(refused), "public_upload_budget_exhausted")
        with tenant_context(self.tenant.id):
            self.assertEqual(ApplicationDocumentUpload.objects.count(), 1)
            self.assertEqual(File.objects.filter(status=FileStatus.PENDING).count(), 1)

    @override_settings(PUBLIC_UPLOAD_PENDING_BYTES_PER_SCHOOL=2000)
    def test_another_applications_pending_bytes_count_toward_the_same_cap(self) -> None:
        self.slot()
        second = self.applied_token(applicant_name="Bilal Khan")

        refused = self.presign(second)

        self.assertEqual(self.code(refused), "public_upload_budget_exhausted")

    @override_settings(PUBLIC_UPLOAD_PENDING_BYTES_PER_SCHOOL=2000)
    def test_a_confirmed_or_swept_upload_frees_its_share(self) -> None:
        self.confirmed()
        pending = self.slot()
        # The second is pending and holds the budget until the sweep removes it.
        self.assertEqual(self.code(self.presign()), "public_upload_budget_exhausted")
        self.sweep(pending)

        self.assertEqual(self.presign().status_code, 201)

    @override_settings(PUBLIC_UPLOAD_PENDING_BYTES_PER_SCHOOL=2000)
    def test_a_staff_upload_succeeds_while_public_pending_is_at_its_cap(self) -> None:
        self.slot()
        self.assertEqual(self.code(self.presign()), "public_upload_budget_exhausted")

        with tenant_context(self.tenant.id):
            file, _ = create_upload(
                tenant_id=self.tenant.id,
                purpose=PURPOSE,
                original_name="staff.pdf",
                mime_type="application/pdf",
                size_bytes=1234,
                actor_id=uuid.uuid4(),
            )

        self.assertEqual(file.status, FileStatus.PENDING)

    @override_settings(PUBLIC_UPLOAD_PENDING_BYTES_PER_SCHOOL=2000)
    def test_staff_pending_bytes_do_not_use_the_public_budget(self) -> None:
        with tenant_context(self.tenant.id):
            create_upload(
                tenant_id=self.tenant.id,
                purpose=PURPOSE,
                original_name="staff.pdf",
                mime_type="application/pdf",
                size_bytes=1234,
                actor_id=uuid.uuid4(),
            )

        self.assertEqual(self.presign().status_code, 201)

    def test_the_presign_spends_the_applications_upload_bucket(self) -> None:
        cache.clear()
        with mock.patch(f"{UPLOAD_BUCKET}.get_rate", return_value="2/hour"):
            statuses = [self.post_presign(REMOTE_ADDR=f"10.0.0.{n}").status_code for n in range(3)]

        self.assertEqual(statuses, [201, 201, 429])

    def test_refused_uploads_leave_the_upload_bucket_untouched(self) -> None:
        cache.clear()
        refusals = (
            ({"document_type": "other"}, {}),  # no title: 400
            ({"mime_type": "text/html"}, {}),  # type not allowed: 422
            ({}, {"PUBLIC_UPLOAD_PENDING_BYTES_PER_SCHOOL": 100}),  # over the budget: 409
        )
        with mock.patch(f"{UPLOAD_BUCKET}.get_rate", return_value="2/hour"):
            refused = []
            for n, (overrides, conf) in enumerate(refusals):
                with override_settings(**conf):
                    body = self.file_body(**overrides)
                    refused.append(
                        self.post_presign(body=body, REMOTE_ADDR=f"10.0.2.{n}").status_code
                    )
            accepted = [self.post_presign(REMOTE_ADDR=f"10.0.3.{n}").status_code for n in range(3)]

        self.assertEqual(refused, [400, 422, 409])
        self.assertEqual(accepted, [201, 201, 429])

    def test_a_throttled_presign_leaves_no_slot_or_pending_file(self) -> None:
        cache.clear()
        with mock.patch(f"{UPLOAD_BUCKET}.get_rate", return_value="1/hour"):
            self.post_presign(REMOTE_ADDR="10.0.4.1")
            throttled = self.post_presign(REMOTE_ADDR="10.0.4.2")

        self.assertEqual(throttled.status_code, 429)
        with tenant_context(self.tenant.id):
            self.assertEqual(ApplicationDocumentUpload.objects.count(), 1)
            self.assertEqual(File.objects.filter(status=FileStatus.PENDING).count(), 1)

    def test_another_applications_bucket_is_not_spent(self) -> None:
        theirs = self.applied_token(applicant_name="Bilal Khan")
        cache.clear()
        with mock.patch(f"{UPLOAD_BUCKET}.get_rate", return_value="1/hour"):
            mine = [self.post_presign(REMOTE_ADDR=f"10.0.0.{n}").status_code for n in range(2)]
            other = self.post_presign(theirs, REMOTE_ADDR="10.0.1.1")

        self.assertEqual(mine, [201, 429])
        self.assertEqual(other.status_code, 201, other.content)

    def test_a_presign_leaves_the_schools_create_bucket_alone(self) -> None:
        cache.clear()
        with mock.patch(f"{ADMISSIONS_BUCKET}.get_rate", return_value="1/hour"):
            presigned = [self.post_presign(REMOTE_ADDR=f"10.0.5.{n}").status_code for n in range(2)]
            created = self.apply(self.apply_body(applicant_name="Bilal Khan"))

        self.assertEqual(presigned, [201, 201])
        self.assertEqual(created.status_code, 201, created.content)

    def test_a_spent_upload_bucket_leaves_creates_and_other_applications_alone(self) -> None:
        cache.clear()
        with mock.patch(f"{UPLOAD_BUCKET}.get_rate", return_value="1/hour"):
            mine = [self.post_presign(REMOTE_ADDR=f"10.0.6.{n}").status_code for n in range(2)]
            created = self.apply(self.apply_body(applicant_name="Bilal Khan"))
            theirs = created.json()["data"]["token"]
            other = self.post_presign(theirs, REMOTE_ADDR="10.0.6.9")

        self.assertEqual(mine, [201, 429])
        self.assertEqual(created.status_code, 201, created.content)
        self.assertEqual(other.status_code, 201, other.content)

    def test_a_refused_presign_spends_nothing_when_the_token_is_unknown(self) -> None:
        cache.clear()
        with mock.patch(f"{UPLOAD_BUCKET}.get_rate", return_value="1/hour"):
            refused = self.post_presign("not-a-token", REMOTE_ADDR="10.0.0.1")
            allowed = self.post_presign(REMOTE_ADDR="10.0.0.2")

        self.assertEqual(refused.status_code, 404)
        self.assertEqual(allowed.status_code, 201, allowed.content)


class DocumentRouteRateTests(PublicDocumentCase):
    def test_a_family_can_upload_and_confirm_six_documents_from_one_address_in_a_minute(
        self,
    ) -> None:
        cache.clear()
        headers = self.headers(captcha=None, key=None, token=self.token)
        statuses = []
        for n in range(6):
            # Three per type is the cap: two required types make six files.
            body = self.file_body(document_type=("birth_certificate", "photo")[n % 2])
            made = self.client.post(DOCUMENTS_URL, body, format="json", **headers)
            statuses.append(made.status_code)
            confirmed = self.client.post(
                confirm_url(made.json()["data"]["upload_id"]), {}, format="json", **headers
            )
            statuses.append(confirmed.status_code)

        self.assertEqual(statuses, [201, 200] * 6)


class DocumentRouteRefusalTests(PublicDocumentCase):
    """Every refusal on the two document routes reads alike: same body, same headers."""

    def test_both_document_routes_refuse_alike(self) -> None:
        # `refusal_setup` applies with its own token; this class's token is a second draft.
        token, cases = self.refusal_setup()
        upload_id = self.slot(token=token)
        routes = {
            "presign": lambda h: self.client.post(
                DOCUMENTS_URL, self.file_body(), format="json", **h
            ),
            ":confirm": lambda h: self.client.post(confirm_url(upload_id), {}, format="json", **h),
        }
        bodies = set()
        for route, send in routes.items():
            refusals = {}
            for label, (slug, raw) in cases.items():
                cache.clear()
                refusals[label] = send(self.refusal_headers(slug, raw))
            with self.subTest(route):
                self.assert_refused_alike(refusals)
            bodies |= {response.content for response in refusals.values()}
        self.assertEqual(len(bodies), 1)
        self.assertEqual(self.file_of(upload_id).status, FileStatus.PENDING)

    def test_another_schools_upload_id_is_404(self) -> None:
        other = make_school("elsewhere")
        _, their_token = self.seeded(other)
        cache.clear()
        headers = self.headers(
            slug="elsewhere",
            origin=f"https://elsewhere.{PLATFORM}",
            captcha=None,
            key=None,
            token=their_token,
        )
        body = self.file_body(document_type="other", title="Letter")
        theirs = self.client.post(DOCUMENTS_URL, body, format="json", **headers)
        self.assertEqual(theirs.status_code, 201, theirs.content)

        response = self.confirm(theirs.json()["data"]["upload_id"])

        self.assertEqual(response.status_code, 404)
        with tenant_context(other.id):
            self.assertEqual(ApplicationDocument.objects.count(), 0)
