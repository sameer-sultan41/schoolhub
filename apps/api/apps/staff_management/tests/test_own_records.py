"""Whose documents and qualifications a staff member reaches (staff-management.md §4, §11).

Every staff role holds the view and create keys, for its own record; a colleague's takes a
manager's key as well. Each test runs over both resources, which share one rule
(`_StaffRecordMixin`).
"""

from __future__ import annotations

from rest_framework.response import Response

from apps.school_organization.tests.factories import (
    UserFactory,
    authenticate,
    grant,
    grant_default_role,
)
from apps.staff_management.tests.base import StaffManagementAPITestCase
from apps.staff_management.tests.factories import (
    CampusFactory,
    FileFactory,
    StaffDocumentFactory,
    StaffFactory,
    StaffQualificationFactory,
)
from core.files.models import FileStatus
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

RESOURCES = ("documents", "qualifications")
PURPOSES = {"documents": "staff.document", "qualifications": "staff.qualification"}
SCOPES = (RecordScope.ALL, RecordScope.CAMPUS, RecordScope.ASSIGNED, RecordScope.OWN)


class StaffRecordTestCase(StaffManagementAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.colleague = StaffFactory(tenant=self.tenant, campus=self.campus)

    def sign_in_as_staff(self, role: str, *, scope: str = RecordScope.ALL):
        """A staff member of the school signed in with the default role `role`."""
        user = UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            staff = StaffFactory(tenant=self.tenant, campus=self.campus, user_id=user.pk)
        grant_default_role(user, role, scope=scope)
        authenticate(self.client, user)
        self.user = user
        return staff

    def upload(self, resource: str, *, uploader=None, **fields):
        with tenant_context(self.tenant.id):
            return FileFactory(
                tenant=self.tenant,
                purpose=PURPOSES[resource],
                created_by=(uploader or self.user).pk,
                **fields,
            )

    def record(self, resource: str, staff, **file_fields):
        file = self.upload(resource, **file_fields)
        with tenant_context(self.tenant.id):
            if resource == "documents":
                return StaffDocumentFactory(tenant=self.tenant, staff=staff, file=file)
            return StaffQualificationFactory(tenant=self.tenant, staff=staff, document_file=file)

    def listing(self, resource: str, staff) -> Response:
        return self.client.get(f"/api/v1/staff/{staff.pk}/{resource}")

    def detail(self, resource: str, row) -> Response:
        return self.client.get(f"/api/v1/staff-{resource}/{row.pk}")

    def download(self, resource: str, row) -> Response:
        return self.client.post(f"/api/v1/staff-{resource}/{row.pk}:download")

    def add(self, resource: str, staff, file) -> Response:
        body = (
            {"file_id": str(file.pk), "document_type": "contract", "title": "Contract"}
            if resource == "documents"
            else {
                "document_file_id": str(file.pk),
                "qualification_type": "degree",
                "title": "B.Ed",
            }
        )
        return self.client.post(f"/api/v1/staff/{staff.pk}/{resource}", body, format="json")

    def statuses(self, resource: str, staff, row) -> dict[str, int]:
        return {
            "list": self.listing(resource, staff).status_code,
            "retrieve": self.detail(resource, row).status_code,
            "download": self.download(resource, row).status_code,
            "create": self.add(resource, staff, self.upload(resource)).status_code,
        }


class OwnRecordTests(StaffRecordTestCase):
    def test_a_teacher_reaches_their_own_and_no_colleagues(self) -> None:
        """At every scope the role may be assigned: `assigned` staff are one's reports, and
        `own` and `campus` read other columns, so none of them may decide this."""
        for scope in SCOPES:
            me = self.sign_in_as_staff("teacher", scope=scope)
            for resource in RESOURCES:
                with self.subTest(scope=scope, resource=resource):
                    mine = self.record(resource, me)
                    theirs = self.record(resource, self.colleague)

                    self.assertEqual(
                        self.statuses(resource, me, mine),
                        {"list": 200, "retrieve": 200, "download": 200, "create": 201},
                    )
                    self.assertEqual(
                        self.statuses(resource, self.colleague, theirs),
                        {"list": 404, "retrieve": 404, "download": 404, "create": 404},
                    )

    def test_a_colleagues_upload_cannot_be_attached(self) -> None:
        """Attaching it would make it downloadable from one's own record (lesson L142)."""
        me = self.sign_in_as_staff("teacher")
        other = UserFactory(tenant=self.tenant)
        for resource, field in (
            ("documents", "file_id"),
            ("qualifications", "document_file_id"),
        ):
            with self.subTest(resource):
                response = self.add(resource, me, self.upload(resource, uploader=other))

                self.assertEqual(response.status_code, 422, response.content)
                self.assertEqual(response.json()["error"]["details"][0]["field"], field)


class ManagedRecordTests(StaffRecordTestCase):
    def test_hr_and_the_principal_reach_every_colleague(self) -> None:
        for role in ("hr_staff", "principal"):
            self.sign_in_as_staff(role)
            for resource in RESOURCES:
                with self.subTest(role=role, resource=resource):
                    row = self.record(resource, self.colleague)

                    self.assertEqual(
                        self.statuses(resource, self.colleague, row),
                        {"list": 200, "retrieve": 200, "download": 200, "create": 201},
                    )

    def test_any_one_manager_key_opens_a_colleagues_record(self) -> None:
        document_keys = ("staff.document.manage", "staff.document.verify", "staff.document.delete")
        qualification_keys = ("staff.qualification.update", "staff.qualification.verify")
        for resource, keys in (
            ("documents", document_keys),
            ("qualifications", qualification_keys),
        ):
            row = self.record(resource, self.colleague)
            view = f"staff.{resource.removesuffix('s')}.view"
            for key in keys:
                with self.subTest(key):
                    user = UserFactory(tenant=self.tenant)
                    grant(user, "staff.staff.view", view)
                    authenticate(self.client, user)
                    self.assertEqual(self.download(resource, row).status_code, 404)

                    grant(user, key)

                    self.assertEqual(self.download(resource, row).status_code, 200)

    def test_a_manager_of_one_campus_stops_at_it(self) -> None:
        with tenant_context(self.tenant.id):
            elsewhere = StaffFactory(tenant=self.tenant, campus=CampusFactory(tenant=self.tenant))
        grant(self.user, "staff.staff.view", "staff.document.view", "staff.qualification.view")
        grant(
            self.user,
            "staff.document.manage",
            "staff.qualification.verify",
            scope=RecordScope.CAMPUS,
            scope_ref=self.campus.pk,
        )
        for resource in RESOURCES:
            with self.subTest(resource):
                near = self.record(resource, self.colleague)
                far = self.record(resource, elsewhere)

                self.assertEqual(self.download(resource, near).status_code, 200)
                self.assertEqual(self.download(resource, far).status_code, 404)
                self.assertEqual(self.listing(resource, elsewhere).status_code, 404)

    def test_verifying_your_own_record_takes_the_key_over_it(self) -> None:
        """Owning the record opens it for reading, never for deciding on it."""
        me = self.sign_in_as_staff("teacher")
        grant(
            self.user,
            "staff.document.verify",
            "staff.qualification.verify",
            scope=RecordScope.CAMPUS,
            scope_ref=self.other_campus().pk,
        )
        for resource in RESOURCES:
            with self.subTest(resource):
                row = self.record(resource, me)

                response = self.client.post(
                    f"/api/v1/staff-{resource}/{row.pk}:verify",
                    {"decision": "verified"},
                    format="json",
                )

                self.assertEqual(response.status_code, 404)
                self.assertEqual(self.detail(resource, row).status_code, 200)

    def other_campus(self):
        with tenant_context(self.tenant.id):
            return CampusFactory(tenant=self.tenant)

    def test_hr_edits_a_qualification_whose_file_the_teacher_uploaded(self) -> None:
        """Re-sending the attached file changes nothing; swapping in someone else's is refused."""
        self.sign_in_as_staff("hr_staff")
        teacher = UserFactory(tenant=self.tenant)
        row = self.record("qualifications", self.colleague, uploader=teacher)
        url = f"/api/v1/staff-qualifications/{row.pk}"
        same = {"title": "M.Ed", "document_file_id": str(row.document_file_id)}
        other = {"document_file_id": str(self.upload("qualifications", uploader=teacher).pk)}

        self.assertEqual(self.client.patch(url, same, format="json").status_code, 200)
        self.assertEqual(self.client.patch(url, other, format="json").status_code, 422)

    def test_a_record_without_a_ready_file_has_nothing_to_download(self) -> None:
        self.sign_in_as_staff("hr_staff")
        with tenant_context(self.tenant.id):
            bare = StaffQualificationFactory(tenant=self.tenant, staff=self.colleague)
        pending = self.record("documents", self.colleague, status=FileStatus.PENDING)

        self.assertEqual(self.download("qualifications", bare).status_code, 404)
        self.assertEqual(self.download("documents", pending).status_code, 404)

    def test_the_view_key_is_required(self) -> None:
        row = self.record("documents", self.colleague)
        grant(self.user, "staff.staff.view", "staff.document.manage", "platform.file.view")

        self.assertEqual(self.download("documents", row).status_code, 403)
