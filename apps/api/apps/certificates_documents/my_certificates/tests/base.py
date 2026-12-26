"""A guardian of `self.student` with the real guardian role, for the `/my-certificates` tests."""

from __future__ import annotations

from apps.certificates_documents.documents.tests.base import DocumentAPITestCase, field
from apps.certificates_documents.tests.factories import StudentFactory
from apps.school_organization.tests.factories import grant_default_role
from apps.student_management.tests.portal_helpers import linked_guardian, portal_account
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

MY_CERTIFICATES = "/api/v1/my-certificates"
OPTIONS = f"{MY_CERTIFICATES}:options"


def fillable(key: str, *, required: bool = True) -> dict:
    """A manual field the requester may fill in."""
    return {**field(key, required=required), "requester_may_fill": True}


class PortalAPITestCase(DocumentAPITestCase):
    """`self.portal` is the guardian's client: a bearer token and no session."""

    def setUp(self) -> None:
        super().setUp()
        self.guardian_user = self.guardian_of(self.student)
        self.portal = self.bearer_client(self.guardian_user)

    def guardian_of(self, *students, **link_fields):
        with tenant_context(self.tenant.id):
            user = portal_account(linked_guardian(self.tenant, *students, **link_fields))
        grant_default_role(user, "guardian", scope=RecordScope.OWN)
        return user

    def another_student(self):
        with tenant_context(self.tenant.id):
            return StudentFactory(tenant=self.tenant, campus=self.campus)

    def requestable(self, *fields: dict, **values):
        return self.template(*fields, requestable_in_portal=True, **values)

    def ask(self, template, *, client=None, student=None, **body):
        return (client or self.portal).post(
            MY_CERTIFICATES,
            {
                "student_id": str((student or self.student).pk),
                "template_id": str(template.pk),
                **body,
            },
            format="json",
        )

    def drop(self, document_id, *, client=None):
        return (client or self.portal).post(f"{MY_CERTIFICATES}/{document_id}:cancel")

    def listed(self, *, client=None, **query) -> set[str]:
        response = (client or self.portal).get(MY_CERTIFICATES, query)
        self.assertEqual(response.status_code, 200, response.json())
        return {row["id"] for row in response.json()["data"]}
