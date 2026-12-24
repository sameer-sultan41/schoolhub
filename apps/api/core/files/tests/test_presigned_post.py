"""Presigned-POST uploads for an owner with no user account (ADR-0043), the server-side copy,
and the sweep that stops abandoned uploads counting toward the storage quota."""

from __future__ import annotations

import base64
import datetime
import json
from unittest import mock
from urllib.parse import urlsplit

from django.core.exceptions import ImproperlyConfigured
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from apps.school_organization.tests.factories import TenantFactory, UserFactory, authenticate, grant
from core.api.exceptions import Conflict, DomainRuleViolation
from core.files.models import File, FileStatus
from core.files.purposes import MEGABYTE, UploadPurposeSpec
from core.files.purposes import registry as upload_purposes
from core.files.services import confirm_upload, copy_file, create_upload
from core.files.storage import UPLOAD_EXPIRY_SECONDS, NullPresigner, S3Presigner
from core.files.tasks import (
    PENDING_GRACE,
    expire_pending_uploads,
    expire_tenant_pending_uploads,
)
from core.files.tests.factories import FileFactory
from core.files.tests.test_storage import STORAGE
from core.tenancy.context import tenant_context

PUBLIC_PURPOSE = UploadPurposeSpec(
    key="demo.public",
    description="A purpose opened to an owner with no account.",
    mime_types=frozenset({"application/pdf"}),
    max_size_bytes=10 * MEGABYTE,
    public_uploadable=True,
)


def _with_public_purpose(test_case) -> None:
    # Patched in rather than registered: the real registry refuses a duplicate key on re-run.
    patcher = mock.patch.dict(upload_purposes._specs, {PUBLIC_PURPOSE.key: PUBLIC_PURPOSE})
    patcher.start()
    test_case.addCleanup(patcher.stop)


def _policy(fields: dict[str, str]) -> dict:
    return json.loads(base64.b64decode(fields["policy"]))


class S3PresignedPostTests(SimpleTestCase):
    @override_settings(**STORAGE, S3_PUBLIC_ENDPOINT_URL="http://localhost:9000")
    def test_post_presign_pins_exact_length_and_type(self) -> None:
        post = S3Presigner().presign_post(
            storage_key="tenants/t/demo.public/a.pdf", mime_type="application/pdf", size_bytes=2048
        )

        conditions = _policy(post.fields)["conditions"]
        self.assertIn(["content-length-range", 2048, 2048], conditions)
        self.assertIn({"Content-Type": "application/pdf"}, conditions)
        self.assertIn({"key": "tenants/t/demo.public/a.pdf"}, conditions)
        self.assertEqual(post.fields["Content-Type"], "application/pdf")
        self.assertEqual(post.fields["key"], "tenants/t/demo.public/a.pdf")

    @override_settings(**STORAGE, S3_PUBLIC_ENDPOINT_URL="")
    def test_a_key_with_a_template_variable_is_refused(self) -> None:
        # boto3 turns a key ending in `${filename}` into a `starts-with` prefix condition.
        with self.assertRaises(ValueError):
            S3Presigner().presign_post(
                storage_key="tenants/t/demo.public/a${filename}",
                mime_type="application/pdf",
                size_bytes=1,
            )

    @override_settings(**STORAGE, S3_PUBLIC_ENDPOINT_URL="http://localhost:9000")
    def test_post_presign_uses_public_signing_endpoint(self) -> None:
        post = S3Presigner().presign_post(
            storage_key="tenants/t/demo.public/a.pdf", mime_type="application/pdf", size_bytes=1
        )

        # `minio:9000` resolves only inside the Docker network; a browser must get the public host.
        self.assertEqual(urlsplit(post.upload_url).netloc, "localhost:9000")

    @override_settings(**STORAGE, S3_PUBLIC_ENDPOINT_URL="")
    def test_post_policy_expires_with_the_put_expiry(self) -> None:
        before = datetime.datetime.now(datetime.UTC)

        post = S3Presigner().presign_post(
            storage_key="tenants/t/demo.public/a.pdf", mime_type="application/pdf", size_bytes=1
        )

        expiration = datetime.datetime.fromisoformat(_policy(post.fields)["expiration"])
        window = expiration - before
        self.assertLessEqual(abs(window.total_seconds() - UPLOAD_EXPIRY_SECONDS), 5)

    @override_settings(**STORAGE, S3_PUBLIC_ENDPOINT_URL="")
    def test_copy_is_a_server_side_copy_object(self) -> None:
        presigner = S3Presigner()
        presigner._client = mock.Mock()

        presigner.copy(source_key="tenants/t/a/1.pdf", storage_key="tenants/t/b/2.pdf")

        presigner._client.copy_object.assert_called_once_with(
            Bucket="schoolhub-test",
            Key="tenants/t/b/2.pdf",
            CopySource={"Bucket": "schoolhub-test", "Key": "tenants/t/a/1.pdf"},
        )

    @override_settings(**STORAGE, S3_PUBLIC_ENDPOINT_URL="")
    def test_delete_removes_the_object(self) -> None:
        presigner = S3Presigner()
        presigner._client = mock.Mock()

        presigner.delete(storage_key="tenants/t/a/1.pdf")

        presigner._client.delete_object.assert_called_once_with(
            Bucket="schoolhub-test", Key="tenants/t/a/1.pdf"
        )

    def test_null_presigner_returns_a_well_shaped_post(self) -> None:
        post = NullPresigner().presign_post(
            storage_key="tenants/t/demo.public/a.pdf", mime_type="application/pdf", size_bytes=1
        )

        self.assertEqual(post.fields["key"], "tenants/t/demo.public/a.pdf")
        self.assertEqual(post.fields["Content-Type"], "application/pdf")


class AnonymousUploadTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        _with_public_purpose(self)

    def test_anonymous_upload_requires_public_uploadable_purpose(self) -> None:
        # A staff purpose given no actor is a programming error in the caller, not a 403.
        with tenant_context(self.tenant.id), self.assertRaises(ImproperlyConfigured):
            create_upload(
                tenant_id=self.tenant.id,
                purpose="student.document",
                original_name="a.pdf",
                mime_type="application/pdf",
                size_bytes=1024,
                actor_id=None,
                presign="post",
            )

        with tenant_context(self.tenant.id):
            self.assertFalse(File.objects.filter(purpose="student.document").exists())

    def test_anonymous_post_upload_of_a_public_purpose(self) -> None:
        with tenant_context(self.tenant.id):
            file, presigned = create_upload(
                tenant_id=self.tenant.id,
                purpose=PUBLIC_PURPOSE.key,
                original_name="birth-certificate.pdf",
                mime_type="application/pdf",
                size_bytes=1024,
                actor_id=None,
                presign="post",
            )

        self.assertEqual(set(presigned), {"upload_url", "fields", "expires_at"})
        self.assertIsInstance(presigned["expires_at"], str)
        self.assertEqual(presigned["fields"]["key"], file.storage_key)
        self.assertEqual(file.status, FileStatus.PENDING)
        self.assertIsNone(file.created_by)


class CopyFileTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        with tenant_context(self.tenant.id):
            self.source = FileFactory(
                tenant=self.tenant,
                storage_key=f"tenants/{self.tenant.id}/demo.public/abc-cert.pdf",
                original_name="cert.pdf",
                purpose=PUBLIC_PURPOSE.key,
                size_bytes=4096,
            )

    def test_copy_file_creates_new_ready_row_with_new_purpose(self) -> None:
        presigner = mock.Mock(spec=NullPresigner)
        with mock.patch("core.files.services.get_presigner", return_value=presigner):
            copy = copy_file(source=self.source, purpose="student.document", actor_id=None)

        presigner.copy.assert_called_once_with(
            source_key=self.source.storage_key, storage_key=copy.storage_key
        )
        self.assertNotEqual(copy.pk, self.source.pk)
        self.assertTrue(
            copy.storage_key.startswith(f"tenants/{self.tenant.id}/student.document/"),
            copy.storage_key,
        )
        self.assertEqual(copy.status, FileStatus.READY)
        self.assertEqual(copy.purpose, "student.document")
        self.assertEqual(copy.size_bytes, 4096)
        self.assertEqual(copy.mime_type, self.source.mime_type)
        self.assertEqual(copy.original_name, "cert.pdf")

        with tenant_context(self.tenant.id):
            source = File.objects.get(pk=self.source.pk)
        self.assertEqual(source.purpose, PUBLIC_PURPOSE.key)
        self.assertEqual(source.storage_key, self.source.storage_key)
        self.assertEqual(source.status, FileStatus.READY)
        self.assertIsNone(source.deleted_at)

    def test_copy_checks_the_target_purpose_before_copying(self) -> None:
        presigner = mock.Mock(spec=NullPresigner)
        with mock.patch("core.files.services.get_presigner", return_value=presigner):
            # student.photo takes images only; the source is a PDF.
            for purpose in ("student.photo", "demo.unregistered"):
                with self.subTest(purpose=purpose), self.assertRaises(DomainRuleViolation):
                    copy_file(source=self.source, purpose=purpose, actor_id=None)

        presigner.copy.assert_not_called()

    def test_a_failed_insert_deletes_the_copied_object(self) -> None:
        presigner = mock.Mock(spec=NullPresigner)
        with (
            mock.patch("core.files.services.get_presigner", return_value=presigner),
            mock.patch.object(File.objects, "create", side_effect=RuntimeError("insert failed")),
            self.assertRaises(RuntimeError),
        ):
            copy_file(source=self.source, purpose="student.document", actor_id=None)

        copied_key = presigner.copy.call_args.kwargs["storage_key"]
        presigner.delete.assert_called_once_with(storage_key=copied_key)

    def test_copy_of_an_unconfirmed_file_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            File.objects.filter(pk=self.source.pk).update(status=FileStatus.PENDING)
            self.source.refresh_from_db()

        with self.assertRaises(ValueError):
            copy_file(source=self.source, purpose="student.document", actor_id=None)


class ConfirmUploadConditionalTests(TestCase):
    """`confirm_upload` writes only to a live, still-pending row (ADR-0043 decision 6)."""

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()

    def _confirm(self, file: File) -> File:
        presigner = mock.Mock(spec=NullPresigner)
        presigner.head.return_value = {"size_bytes": file.size_bytes}
        with (
            tenant_context(self.tenant.id),
            mock.patch("core.files.services.get_presigner", return_value=presigner),
        ):
            return confirm_upload(file=file, actor_id=None)

    def test_confirm_flips_a_live_pending_row_to_ready(self) -> None:
        with tenant_context(self.tenant.id):
            file = FileFactory(tenant=self.tenant, status=FileStatus.PENDING)

        confirmed = self._confirm(file)

        self.assertEqual(confirmed.status, FileStatus.READY)
        with tenant_context(self.tenant.id):
            self.assertEqual(File.objects.get(pk=file.pk).status, FileStatus.READY)

    def test_confirm_of_a_swept_row_is_a_conflict_and_stays_unready(self) -> None:
        with tenant_context(self.tenant.id):
            file = FileFactory(tenant=self.tenant, status=FileStatus.PENDING)
            # The sweep ran after this instance was loaded: deleted_at set, status still pending.
            File.objects.filter(pk=file.pk).update(deleted_at=timezone.now())

        with self.assertRaises(Conflict):
            self._confirm(file)

        with tenant_context(self.tenant.id):
            row = File.objects.get(pk=file.pk)
        self.assertEqual(row.status, FileStatus.PENDING)
        self.assertIsNotNone(row.deleted_at)

    def test_confirm_with_a_stale_instance_of_a_ready_row_is_a_conflict(self) -> None:
        with tenant_context(self.tenant.id):
            file = FileFactory(tenant=self.tenant, status=FileStatus.PENDING)
            File.objects.filter(pk=file.pk).update(status=FileStatus.READY)

        with self.assertRaises(Conflict):
            self._confirm(file)


class ExpirePendingUploadsTests(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()

    def _pending(self, *, age: datetime.timedelta) -> File:
        with tenant_context(self.tenant.id):
            file = FileFactory(tenant=self.tenant, status=FileStatus.PENDING)
            # created_at is auto_now_add, so age it with an UPDATE.
            File.objects.filter(pk=file.pk).update(created_at=timezone.now() - age)
        return file

    def test_expire_pending_uploads_frees_quota(self) -> None:
        cutoff = datetime.timedelta(seconds=UPLOAD_EXPIRY_SECONDS) + PENDING_GRACE
        stale = self._pending(age=cutoff + datetime.timedelta(minutes=1))
        fresh = self._pending(age=cutoff - datetime.timedelta(minutes=1))
        with tenant_context(self.tenant.id):
            ready = FileFactory(tenant=self.tenant, status=FileStatus.READY)
            File.objects.filter(pk=ready.pk).update(created_at=timezone.now() - cutoff * 10)

        result = expire_pending_uploads()

        self.assertEqual(result["failed"], 0)
        self.assertGreaterEqual(result["affected"], 1)
        with tenant_context(self.tenant.id):
            self.assertIsNotNone(File.objects.get(pk=stale.pk).deleted_at)
            self.assertIsNone(File.objects.get(pk=fresh.pk).deleted_at)
            self.assertIsNone(File.objects.get(pk=ready.pk).deleted_at)
            # The storage_gb counter sums alive files only.
            self.assertFalse(File.objects.alive().filter(pk=stale.pk).exists())

    def test_one_run_sweeps_at_most_a_batch_oldest_first(self) -> None:
        cutoff = datetime.timedelta(seconds=UPLOAD_EXPIRY_SECONDS) + PENDING_GRACE
        newest = self._pending(age=cutoff + datetime.timedelta(minutes=1))
        oldest = self._pending(age=cutoff + datetime.timedelta(minutes=3))
        middle = self._pending(age=cutoff + datetime.timedelta(minutes=2))

        with mock.patch("core.files.tasks.SWEEP_BATCH_SIZE", 2):
            swept = expire_tenant_pending_uploads(self.tenant.id)

        self.assertEqual(swept, 2)
        with tenant_context(self.tenant.id):
            alive = set(File.objects.alive().values_list("pk", flat=True))
        self.assertEqual(alive & {oldest.pk, middle.pk, newest.pk}, {newest.pk})

    def test_the_sweep_deletes_the_stored_object_of_each_expired_upload(self) -> None:
        cutoff = datetime.timedelta(seconds=UPLOAD_EXPIRY_SECONDS) + PENDING_GRACE
        stale = self._pending(age=cutoff + datetime.timedelta(minutes=1))
        fresh = self._pending(age=cutoff - datetime.timedelta(minutes=1))
        presigner = mock.Mock(spec=NullPresigner)

        with mock.patch("core.files.tasks.get_presigner", return_value=presigner):
            expire_pending_uploads()

        deleted = {c.kwargs["storage_key"] for c in presigner.delete.call_args_list}
        self.assertIn(stale.storage_key, deleted)
        self.assertNotIn(fresh.storage_key, deleted)

    def test_a_failed_object_delete_leaves_the_row_for_the_next_tick(self) -> None:
        cutoff = datetime.timedelta(seconds=UPLOAD_EXPIRY_SECONDS) + PENDING_GRACE
        stale = self._pending(age=cutoff + datetime.timedelta(minutes=1))
        presigner = mock.Mock(spec=NullPresigner)
        presigner.delete.side_effect = RuntimeError("storage unavailable")

        with mock.patch("core.files.tasks.get_presigner", return_value=presigner):
            expire_pending_uploads()

        with tenant_context(self.tenant.id):
            row = File.objects.get(pk=stale.pk)
        self.assertIsNone(row.deleted_at)
        self.assertEqual(row.status, FileStatus.PENDING)

    def test_the_sweep_is_scheduled_every_15_minutes(self) -> None:
        from django.conf import settings

        entries = [
            entry
            for entry in settings.CELERY_BEAT_SCHEDULE.values()
            if entry["task"] == "core.files.tasks.expire_pending_uploads"
        ]
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["schedule"].minute, {0, 15, 30, 45})


class PutModeUnchangedTests(APITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        authenticate(self.client, self.user)
        grant(self.user, "platform.file.create", "platform.file.view")

    def test_put_mode_unchanged_for_existing_callers(self) -> None:
        response = self.client.post(
            "/api/v1/files",
            {
                "original_name": "photo.jpg",
                "mime_type": "image/jpeg",
                "size_bytes": 1024,
                "purpose": "student.photo",
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual(
            set(data),
            {
                "id",
                "original_name",
                "mime_type",
                "size_bytes",
                "purpose",
                "status",
                "visibility",
                "created_at",
                "updated_at",
                "upload_url",
                "upload_method",
                "headers",
                "expires_at",
            },
        )
        self.assertEqual(data["upload_method"], "PUT")
        self.assertEqual(data["headers"], {"Content-Type": "image/jpeg"})
        self.assertNotIn("fields", data)
