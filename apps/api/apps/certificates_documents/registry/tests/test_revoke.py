"""`POST /issued-certificates/{id}:revoke`: a certificate and its copies stop being valid."""

from __future__ import annotations

import uuid

from apps.certificates_documents.documents.tests.base import PREPARER_KEYS
from apps.certificates_documents.models import CertificateStatus, IssuedCertificate
from apps.certificates_documents.notifications import REVOKED
from apps.certificates_documents.registry.services import ISSUE_KEY, REVOKE_KEY
from apps.certificates_documents.registry.tests.base import CERTIFICATES, IssueAPITestCase
from apps.certificates_documents.registry.tests.test_pdfs import PdfTestCase
from apps.certificates_documents.tasks import notify_certificate_revoked
from apps.certificates_documents.tests.factories import UserFactory, grant
from core.audit.models import AuditLog
from core.jobs.tests.base import run_on_commit
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

REASON = "MARKER-4410 wrong date of birth"


class RevokeTests(IssueAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(REVOKE_KEY)

    def revocation_of(self, certificate: IssuedCertificate) -> tuple:
        row = self.certificate(certificate.pk)
        return row.status, row.revoke_reason, row.revoked_by, row.revoked_at

    def test_revoking_original_revokes_duplicates(self) -> None:
        original = self.issued(self.approved())
        copies = [self.duplicated(original), self.duplicated(original)]
        unrelated = self.issued(self.approved())

        response = self.post_revoke(original, reason=REASON)

        self.assertEqual(response.status_code, 200, response.json())
        self.assertEqual(response.json()["data"]["status"], CertificateStatus.REVOKED)
        status, reason, person, moment = self.revocation_of(original)
        self.assertEqual((status, reason), (CertificateStatus.REVOKED, REASON))
        self.assertEqual(person, self.user.pk)
        self.assertIsNotNone(moment)
        for copy in copies:
            self.assertEqual(self.revocation_of(copy), (status, reason, person, moment))
        self.assertEqual(self.status_of(unrelated), CertificateStatus.ISSUED)

    def test_revoking_a_duplicate_leaves_the_original_and_other_copies_valid(self) -> None:
        original = self.issued(self.approved())
        lost, kept = self.duplicated(original), self.duplicated(original)

        self.assertEqual(self.post_revoke(lost).status_code, 200)

        self.assertEqual(self.status_of(lost), CertificateStatus.REVOKED)
        self.assertEqual(self.status_of(original), CertificateStatus.ISSUED)
        self.assertEqual(self.status_of(kept), CertificateStatus.ISSUED)

    def test_a_duplicate_revoked_earlier_keeps_its_own_reason(self) -> None:
        original = self.issued(self.approved())
        lost = self.duplicated(original)
        self.post_revoke(lost, reason="Lost in the post.")
        before = self.revocation_of(lost)

        self.assertEqual(self.post_revoke(original, reason=REASON).status_code, 200)

        self.assertEqual(before[1], "Lost in the post.")
        self.assertEqual(self.revocation_of(lost), before)

    def test_revoke_requires_reason(self) -> None:
        certificate = self.issued(self.approved())

        missing = self.client.post(f"{CERTIFICATES}/{certificate.pk}:revoke", {}, format="json")
        for response in (missing, self.post_revoke(certificate, reason="   ")):
            self.assert_refused(response, "reason")

        self.assertEqual(self.status_of(certificate), CertificateStatus.ISSUED)

    def test_an_already_revoked_certificate_is_refused(self) -> None:
        certificate = self.issued(self.approved())
        self.post_revoke(certificate, reason=REASON)

        self.assert_refused(self.post_revoke(certificate, reason="Another."), "status")

        self.assertEqual(self.revocation_of(certificate)[1], REASON)

    def test_same_idempotency_key_answers_the_same(self) -> None:
        certificate = self.issued(self.approved())

        first = self.post_revoke(certificate, key="revoke-1")
        second = self.post_revoke(certificate, key="revoke-1")

        self.assertEqual(first.status_code, 200, first.json())
        self.assertEqual(second.status_code, 200, second.json())
        self.assertEqual(second.json()["data"], first.json()["data"])

    def test_one_idempotency_key_does_not_cover_a_second_certificate(self) -> None:
        first, other = self.issued(self.approved()), self.issued(self.approved())
        self.assertEqual(self.post_revoke(first, key="revoke-1").status_code, 200)

        self.assertEqual(self.post_revoke(other, key="revoke-1").status_code, 422)

        self.assertEqual(self.status_of(other), CertificateStatus.ISSUED)

    def test_the_audit_row_says_a_reason_was_given_and_not_what_it_says(self) -> None:
        original = self.issued(self.approved())
        copy = self.duplicated(original)

        self.post_revoke(original, reason=REASON)

        with tenant_context(self.tenant.id):
            log = AuditLog.objects.get(action="revoke")
        self.assertEqual(log.resource_id, original.pk)
        self.assertEqual(log.before["status"], CertificateStatus.ISSUED)
        self.assertEqual(log.after["status"], CertificateStatus.REVOKED)
        self.assertEqual(log.after["revoked_duplicate_ids"], [str(copy.pk)])
        self.assertIs(log.after["reason_given"], True)
        for secret in ("MARKER-4410", "Ayesha", original.verification_code):
            self.assertNotIn(secret, f"{log.before}{log.after}")

    def test_the_registry_shows_when_but_not_why_or_by_whom(self) -> None:
        certificate = self.issued(self.approved())
        response = self.post_revoke(certificate, reason=REASON)

        for shown in (response, self.client.get(f"{CERTIFICATES}/{certificate.pk}")):
            row = shown.json()["data"]
            self.assertIsNotNone(row["revoked_at"])
            self.assertNotIn("MARKER-4410", str(row))
            self.assertNotIn(str(self.user.pk), str(row))

    def test_revoking_needs_its_own_key(self) -> None:
        certificate = self.issued(self.approved())
        issuer = UserFactory(tenant=self.tenant)
        self.allow(*PREPARER_KEYS, ISSUE_KEY, user=issuer)
        client = self.bearer_client(issuer)

        self.assertEqual(self.post_revoke(certificate, client=client).status_code, 403)
        self.allow(REVOKE_KEY, user=issuer)
        self.assertEqual(self.post_revoke(certificate, client=client).status_code, 200)

    def test_a_class_scoped_user_revokes_in_their_own_section_only(self) -> None:
        teacher, _ = self.class_teacher()
        grant(teacher, REVOKE_KEY, scope=RecordScope.ASSIGNED)
        client = self.bearer_client(teacher)
        template = self.template()
        mine = self.issued(self.approved(template))
        other = self.issued(self.approved(template, student=self.outsider()))

        self.assertEqual(self.post_revoke(other, client=client).status_code, 404)
        self.assertEqual(self.post_revoke(mine, client=client).status_code, 200)
        self.assertEqual(self.status_of(other), CertificateStatus.ISSUED)


class RevokedNoticeTests(PdfTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(REVOKE_KEY)

    def revoked_notices(self) -> list[Notification]:
        with tenant_context(self.tenant.id):
            return list(Notification.objects.filter(event_key=REVOKED))

    def revoked_told(self) -> list[uuid.UUID]:
        return sorted(notice.user_id for notice in self.revoked_notices())

    def test_one_notice_per_person_for_the_original_and_its_copies(self) -> None:
        original = self.issued(self.approved(preparer_ids=[self.user.pk]))
        self.duplicated(original)

        run_on_commit(self, lambda: self.post_revoke(original, reason=REASON))
        notify_certificate_revoked.delay(
            tenant_id=str(self.tenant.id), certificate_id=str(original.pk)
        )

        self.assertEqual(self.revoked_told(), sorted([self.guardian_user.pk, self.user.pk]))
        for notice in self.revoked_notices():
            text = f"{notice.title}{notice.body}"
            self.assertNotIn("MARKER-4410", text)
            self.assertNotIn(original.verification_code, text)

    def test_the_notice_waits_for_the_commit(self) -> None:
        certificate = self.issued(self.approved())

        with self.captureOnCommitCallbacks():
            self.assertEqual(self.post_revoke(certificate).status_code, 200)

        self.assertEqual(self.revoked_notices(), [])

    def test_the_notice_about_a_duplicate_calls_it_one(self) -> None:
        copy = self.duplicated(self.issued(self.approved()))

        run_on_commit(self, lambda: self.post_revoke(copy))

        self.assertIn(self.guardian_user.pk, self.revoked_told())
        for notice in self.revoked_notices():
            self.assertTrue(notice.body.startswith("A duplicate of "), notice.body)
