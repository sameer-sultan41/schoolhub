"""Cross-tenant isolation on every certificates_documents route (ADR-0004).

`/certificate-settings` has no path id: it is one row per school, resolved from the caller's
tenant, so the leak to rule out is reading or writing the *other* school's row, or naming the
other school's role in one's own chain.

`/certificate-merge-fields` and `/document-template-starters` have no entry: both return constants
from the code, with no row of any school in them. Every route added later gets its entry here.
"""

from __future__ import annotations

import uuid

from rest_framework import status

from apps.certificates_documents.models import DocumentTemplate, TemplateStatus
from apps.certificates_documents.tests.base import CertificatesAPITestCase
from apps.certificates_documents.tests.factories import (
    DocumentTemplateFactory,
    TenantFactory,
    configure_certificates,
    enable_feature,
)
from core.files.tests.factories import FileFactory
from core.rbac.models import Role
from core.tenancy.context import tenant_context
from core.tenancy.models import TenantSettings

SETTINGS = "/api/v1/certificate-settings"
TEMPLATES = "/api/v1/document-templates"


class CertificateSettingsCrossTenantTests(CertificatesAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.certificates")
        self.other_role = Role.objects.create(tenant=self.other, slug="other-role", name="Other")
        configure_certificates(
            self.other,
            default_approval_chain=[{"kind": "role", "role_id": str(self.other_role.pk)}],
            tc_requires_clear_dues=False,
        )

    def other_certificates(self) -> dict:
        with tenant_context(self.other.id):
            return dict(TenantSettings.objects.get(tenant=self.other).certificates)

    def test_read_returns_the_callers_own_settings(self) -> None:
        data = self.client.get(SETTINGS).json()["data"]

        self.assertEqual(
            data, {"default_approval_chain": [{"kind": "any"}], "tc_requires_clear_dues": True}
        )

    def test_write_leaves_the_other_schools_row_alone(self) -> None:
        before = self.other_certificates()

        response = self.client.patch(
            SETTINGS, {"default_approval_chain": [{"kind": "any"}]}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.other_certificates(), before)

    def test_another_schools_role_is_refused_as_if_it_did_not_exist(self) -> None:
        response = self.client.patch(
            SETTINGS,
            {"default_approval_chain": [{"kind": "role", "role_id": str(self.other_role.pk)}]},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(response.json()["error"]["code"], "validation_error")
        self.assertIn("this role does not exist", str(response.json()["error"]["details"]))


class DocumentTemplateCrossTenantTests(CertificatesAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.certificates")
        self.other_role = Role.objects.create(tenant=self.other, slug="other-role", name="Other")
        with tenant_context(self.other.id):
            # A draft, so that only the tenant can be the reason a write is refused.
            self.other_template = DocumentTemplateFactory(
                tenant=self.other, code="bonafide", status=TemplateStatus.DRAFT
            )

    def payload(self, **changes) -> dict:
        return {
            "name": "Mine",
            "code": "bonafide",
            "category": "bonafide",
            "subject_type": "student",
            "body_html": "<p>Hello</p>",
            **changes,
        }

    def other_rows(self) -> list[dict]:
        with tenant_context(self.other.id):
            return list(DocumentTemplate.objects.values())

    def test_every_detail_route_answers_404(self) -> None:
        before = self.other_rows()
        detail = f"{TEMPLATES}/{self.other_template.pk}"

        for method, path, body in (
            ("get", detail, {}),
            ("patch", detail, {"data": {"name": "Taken"}, "format": "json"}),
            ("delete", detail, {}),
            ("post", f"{detail}:activate", {}),
            ("post", f"{detail}:new-version", {}),
            ("post", f"{detail}:preview", {}),
        ):
            with self.subTest(method=method, path=path):
                response = getattr(self.client, method)(path, **body)

                self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.other_rows(), before)

    def test_the_list_and_its_search_leave_out_the_other_school(self) -> None:
        for query in ({}, {"search": self.other_template.name}, {"code": "bonafide"}):
            with self.subTest(query=query):
                self.assertEqual(self.client.get(TEMPLATES, query).json()["data"], [])

    def test_create_and_activate_ignore_the_other_schools_versions(self) -> None:
        before = self.other_rows()

        created = self.client.post(TEMPLATES, self.payload(), format="json")
        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())
        self.assertEqual(created.json()["data"]["version"], 1)
        activated = self.client.post(f"{TEMPLATES}/{created.json()['data']['id']}:activate")

        self.assertEqual(activated.status_code, status.HTTP_200_OK, activated.json())
        self.assertEqual(self.other_rows(), before)

    def test_another_schools_signature_is_refused_as_if_it_did_not_exist(self) -> None:
        with tenant_context(self.other.id):
            # Uploaded by this caller's id, so the uploader check cannot be what refuses it.
            signature = FileFactory(
                tenant=self.other, purpose="certificates.signature", created_by=self.user.pk
            )

        def refusal(file_id) -> tuple[int, list]:
            signatory = {
                "title": "Principal",
                "name_source": "fixed",
                "name": "Omar Shah",
                "signature_file_id": str(file_id),
            }
            response = self.client.post(
                TEMPLATES, self.payload(signatory_config=[signatory]), format="json"
            )
            return response.status_code, response.json()["error"].get("details")

        theirs = refusal(signature.pk)

        self.assertEqual(theirs[0], status.HTTP_422_UNPROCESSABLE_ENTITY)
        self.assertEqual(theirs, refusal(uuid.uuid4()))

    def test_another_schools_role_is_neither_offered_nor_accepted(self) -> None:
        offered = self.client.get(f"{TEMPLATES}/approver-roles", {"page_size": 100})
        chain = [{"kind": "role", "role_id": str(self.other_role.pk)}]
        response = self.client.post(TEMPLATES, self.payload(approval_chain=chain), format="json")

        self.assertEqual(offered.status_code, status.HTTP_200_OK, offered.json())
        self.assertNotIn(str(self.other_role.pk), [role["id"] for role in offered.json()["data"]])
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertIn("this role does not exist", str(response.json()["error"]["details"]))
