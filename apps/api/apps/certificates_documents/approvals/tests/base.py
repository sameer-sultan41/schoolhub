"""A preparer and some approvers, for the approval tests."""

from __future__ import annotations

from apps.certificates_documents.approvals.eligibility import APPROVE_KEY
from apps.certificates_documents.approvals.services import MOVED_ON
from apps.certificates_documents.documents.tests.base import (
    DOCUMENTS,
    PREPARER_KEYS,
    VIEW,
    DocumentAPITestCase,
)
from apps.certificates_documents.documents.viewset import REASSIGN_KEY
from apps.certificates_documents.models import (
    ApprovalStepDecision,
    CertificateApproval,
    DocumentStatus,
    DocumentTemplate,
    GeneratedDocument,
)
from apps.certificates_documents.tests.factories import StaffFactory, UserFactory, grant
from core.tenancy.context import tenant_context

APPROVALS = "/api/v1/certificate-approvals"
ANY = {"kind": "any"}
MANAGER = {"kind": "reports_to"}
PENDING = ApprovalStepDecision.PENDING


def role_step(role) -> dict:
    return {"kind": "role", "role_id": str(role.pk)}


class ApprovalAPITestCase(DocumentAPITestCase):
    """`self.user` prepares and submits, `self.registrar` reassigns; neither may approve."""

    def setUp(self) -> None:
        super().setUp()
        self.allow(*PREPARER_KEYS, REASSIGN_KEY)
        self.registrar = UserFactory(tenant=self.tenant)
        self.allow(VIEW, REASSIGN_KEY, user=self.registrar)

    def approver(self, *keys: str, **scope):
        """A user holding the approve key alone, or with ``keys`` too."""
        return self.approver_and_role(*keys, **scope)[0]

    def approver_and_role(self, *keys: str, **scope):
        user = UserFactory(tenant=self.tenant)
        return user, grant(user, APPROVE_KEY, *keys, **scope)

    def employ(self, user, **values):
        """A staff row for ``user``."""
        with tenant_context(self.tenant.id):
            return StaffFactory(
                tenant=self.tenant, campus=self.campus, user_id=user.pk if user else None, **values
            )

    def report_to(self, manager) -> None:
        """Make ``manager``, a staff row, the manager of `self.staff`."""
        with tenant_context(self.tenant.id):
            self.staff.reports_to = manager
            self.staff.save(update_fields=["reports_to", "updated_at"])

    def deactivate(self, user) -> None:
        user.is_active = False
        user.save(update_fields=["is_active"])

    def act(self, action: str, document: GeneratedDocument, *, user=None, **body):
        """Post a colon action as ``user``, or as `self.user`."""
        client = self.bearer_client(user) if user else self.client
        return client.post(f"{DOCUMENTS}/{document.pk}:{action}", body, format="json")

    def submit(self, document: GeneratedDocument, *, user=None):
        return self.act("submit-for-approval", document, user=user)

    def level_of(self, document: GeneratedDocument) -> int:
        """The step a fresh screen would show, or 1 when no step is waiting."""
        waiting = [s.level for s in self.steps(document) if s.decision == PENDING]
        return min(waiting, default=1)

    def approve(self, document: GeneratedDocument, user, *, level: int | None = None, **body):
        level = level or self.level_of(document)
        return self.act("approve", document, user=user, level=level, **body)

    def reject(
        self,
        document: GeneratedDocument,
        user,
        reason: str = "Wrong name.",
        *,
        level: int | None = None,
    ):
        level = level or self.level_of(document)
        return self.act("reject", document, user=user, level=level, reason=reason)

    def reassign(
        self, document: GeneratedDocument, to, *, user=None, level: int | None = None, **body
    ):
        body |= {"level": level or self.level_of(document), "assignee_user_id": str(to.pk)}
        return self.act("reassign", document, user=user or self.registrar, **body)

    def assert_moved_on(self, response) -> None:
        self.assertEqual(response.status_code, 409, response.json())
        self.assertEqual(response.json()["error"]["message"], MOVED_ON)

    def assert_ok(self, response) -> dict:
        self.assertEqual(response.status_code, 200, response.json())
        return response.json()["data"]

    def pending(
        self, *chain: dict, template: DocumentTemplate | None = None, **values
    ) -> GeneratedDocument:
        """A document `self.user` submitted, whose template has ``chain`` (default: any step)."""
        template = template or self.template(approval_chain=list(chain) or None)
        document = self.document(template, **values)
        self.assert_ok(self.submit(document))
        document = self.stored(document.pk)
        self.assertEqual(document.status, DocumentStatus.PENDING_APPROVAL)
        return document

    def pending_letter(self, *chain: dict) -> GeneratedDocument:
        """The same about `self.staff`."""
        template = self.staff_template(approval_chain=list(chain) or None)
        return self.pending(template=template, staff=self.staff)

    def steps(self, document: GeneratedDocument) -> list[CertificateApproval]:
        with tenant_context(self.tenant.id):
            return list(
                CertificateApproval.objects.filter(generated_document=document).order_by("level")
            )

    def decisions(self, document: GeneratedDocument) -> list[str]:
        return [step.decision for step in self.steps(document)]

    def assert_refused_because(self, response, field_name: str, reason: str) -> None:
        self.assert_refused(response, field_name)
        issues = [detail["issue"] for detail in response.json()["error"]["details"]]
        self.assertEqual(issues, [reason])

    def queue(self, user, **query) -> list[dict]:
        response = self.bearer_client(user).get(APPROVALS, query)
        self.assertEqual(response.status_code, 200, response.json())
        return response.json()["data"]
