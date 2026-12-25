"""`/document-templates`: permissions, the rules on a draft, and the version lifecycle."""

from __future__ import annotations

import io
import re
import uuid
from unittest import mock

from django.db import IntegrityError
from rest_framework import status

from apps.certificates_documents.merge.catalog import MERGE_FIELDS as CATALOGUE
from apps.certificates_documents.merge.placeholders import used_keys
from apps.certificates_documents.models import DocumentTemplate, PaperSize, TemplateStatus
from apps.certificates_documents.templates import services
from apps.certificates_documents.templates.sanitise import (
    MAX_CELL_SPAN,
    MAX_NESTING_DEPTH,
    MAX_TABLE_COLUMNS,
)
from apps.certificates_documents.templates.serial_format import (
    LONGEST_TOKEN_VALUES,
    MAX_SEQUENCE_WIDTH,
    MAX_SERIAL_LENGTH,
)
from apps.certificates_documents.templates.serializers import (
    MAX_BODY_LENGTH,
    MAX_MERGE_FIELDS,
    MAX_SIGNATORIES,
)
from apps.certificates_documents.templates.tests.base import (
    APPROVER_ROLES,
    CREATE,
    DELETE,
    MERGE_FIELDS,
    STARTERS,
    TEMPLATES,
    UPDATE,
    VIEW,
    TemplateAPITestCase,
)
from apps.certificates_documents.templates.viewset import DocumentTemplateViewSet
from apps.certificates_documents.tests.factories import (
    UserFactory,
    authenticate,
    disable_feature,
)
from apps.school_organization.tests.factories import grant_default_role
from core.audit.models import AuditLog
from core.documents.tests.test_pdf import PNG
from core.files.models import FileStatus
from core.files.tests.factories import FileFactory
from core.rbac.models import Role
from core.tenancy.context import tenant_context

PRESIGNER = "apps.certificates_documents.rendering.images.get_presigner"
_SPACING = re.compile(r"[\s;]")


class TemplatePermissionTests(TemplateAPITestCase):
    def requests(self, template: DocumentTemplate) -> dict:
        """One request per write route, by the key that opens it."""
        detail = f"{TEMPLATES}/{template.pk}"
        return {
            "create": (CREATE, lambda: self.create(code="another")),
            "edit": (UPDATE, lambda: self.patch(template, {"name": "Renamed"})),
            "activate": (UPDATE, lambda: self.action(template, "activate")),
            "new version": (UPDATE, lambda: self.action(template, "new-version")),
            "delete": (DELETE, lambda: self.client.delete(detail)),
        }

    def test_the_view_key_reads_and_previews_but_writes_nothing(self) -> None:
        self.allow(VIEW)
        template = self.template()

        for path in (TEMPLATES, f"{TEMPLATES}/{template.pk}", MERGE_FIELDS, STARTERS):
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path).status_code, status.HTTP_200_OK)
        self.assertEqual(self.action(template, "preview").status_code, status.HTTP_200_OK)
        for name, (_, send) in self.requests(template).items():
            with self.subTest(write=name):
                self.assertEqual(send().status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.stored(template.pk).status, TemplateStatus.DRAFT)

    def test_each_write_opens_with_its_own_key(self) -> None:
        for name in self.requests(self.template()):
            with self.subTest(write=name):
                started = TemplateStatus.ACTIVE if name == "new version" else TemplateStatus.DRAFT
                key, send = self.requests(self.template(status=started))[name]
                user = UserFactory(tenant=self.tenant)
                self.allow(VIEW, key, user=user)
                authenticate(self.client, user)

                response = send()

                self.assertIn(response.status_code, (200, 201, 204), response.content)

    def test_reads_need_the_view_key(self) -> None:
        self.allow(CREATE, UPDATE, DELETE)
        template = self.template()

        for path in (TEMPLATES, f"{TEMPLATES}/{template.pk}", MERGE_FIELDS, STARTERS):
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path).status_code, status.HTTP_403_FORBIDDEN)

    def test_a_bearer_token_without_a_session_reads_both_catalogues(self) -> None:
        self.allow(VIEW)

        for path in (MERGE_FIELDS, STARTERS):
            with self.subTest(path=path):
                response = self.bearer_client().get(path)

                self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
                self.assertTrue(response.json()["data"])

    def test_it_admin_can_list_but_not_delete(self) -> None:
        grant_default_role(self.user, "it_admin")
        template = self.template()

        self.assertEqual(self.client.get(TEMPLATES).status_code, status.HTTP_200_OK)
        response = self.client.delete(f"{TEMPLATES}/{template.pk}")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.stored(template.pk).status, TemplateStatus.DRAFT)

    def test_every_route_is_closed_when_the_module_is_off(self) -> None:
        self.allow_everything()
        template = self.template()
        detail = f"{TEMPLATES}/{template.pk}"
        disable_feature(self.tenant, "module.certificates")

        for method, path in (
            ("get", TEMPLATES),
            ("post", TEMPLATES),
            ("get", detail),
            ("patch", detail),
            ("delete", detail),
            ("post", f"{detail}:activate"),
            ("post", f"{detail}:new-version"),
            ("post", f"{detail}:preview"),
            ("get", APPROVER_ROLES),
            ("get", MERGE_FIELDS),
            ("get", STARTERS),
        ):
            with self.subTest(method=method, path=path):
                response = getattr(self.client, method)(path)

                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
                self.assertEqual(response.json()["error"]["code"], "module_disabled")


class ApproverRolesTests(TemplateAPITestCase):
    def test_approver_roles_opens_with_each_key_alone_and_with_hr_off(self) -> None:
        disable_feature(self.tenant, "module.hr")
        role = Role.objects.create(tenant=self.tenant, slug="registrar", name="Registrar")

        for key in (CREATE, UPDATE, "school.settings.update"):
            with self.subTest(key=key):
                user = UserFactory(tenant=self.tenant)
                self.allow(key, user=user)
                authenticate(self.client, user)

                response = self.client.get(APPROVER_ROLES, {"page_size": 100})

                self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
                self.assertIn({"id": str(role.pk), "name": "Registrar"}, response.json()["data"])

    def test_the_view_key_does_not_open_it(self) -> None:
        self.allow(VIEW)

        self.assertEqual(self.client.get(APPROVER_ROLES).status_code, status.HTTP_403_FORBIDDEN)

    def test_a_role_the_chain_would_refuse_is_not_offered(self) -> None:
        self.allow(CREATE)
        Role.objects.create(
            tenant=self.tenant, slug="portal", name="Portal role", is_restricted_principal=True
        )

        response = self.client.get(APPROVER_ROLES, {"page_size": 100})

        self.assertNotIn("Portal role", [role["name"] for role in response.json()["data"]])


class TemplateReadTests(TemplateAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()

    def test_a_list_row_leaves_out_the_body(self) -> None:
        template = self.template()

        (row,) = self.client.get(TEMPLATES).json()["data"]

        self.assertEqual(row["id"], str(template.pk))
        self.assertNotIn("body_html", row)

    def test_the_list_filters(self) -> None:
        wanted = self.template(code="wanted", locale="ur", requestable_in_portal=True)
        self.template(
            code="other",
            category="staff_noc",
            subject_type="staff",
            status=TemplateStatus.ACTIVE,
        )

        for query in (
            {"status": "draft"},
            {"category": "bonafide"},
            {"subject_type": "student"},
            {"code": "wanted"},
            {"locale": "ur"},
            {"requestable_in_portal": "true"},
            {"search": "wanted"},
        ):
            with self.subTest(query=query):
                rows = self.client.get(TEMPLATES, query).json()["data"]

                self.assertEqual([row["id"] for row in rows], [str(wanted.pk)])

    def test_the_merge_field_catalogue_lists_every_field(self) -> None:
        rows = self.client.get(MERGE_FIELDS).json()["data"]

        self.assertEqual([row["key"] for row in rows], list(CATALOGUE))
        self.assertEqual(set(rows[0]), {"key", "label", "subject_type", "sample"})


class TemplateCreateTests(TemplateAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()

    def test_a_new_template_is_version_one_and_a_draft(self) -> None:
        response = self.create()

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        data = response.json()["data"]
        self.assertEqual((data["version"], data["status"]), (1, "draft"))
        self.assertIsNone(data["approval_chain"])
        self.assertEqual(
            data["merge_fields"],
            [
                {
                    "key": "student.full_name",
                    "label": "Student name",
                    "source": "record",
                    "required": True,
                    "requester_may_fill": False,
                }
            ],
        )

    def test_a_request_cannot_set_its_status_or_version(self) -> None:
        data = self.create(status="active", version=9).json()["data"]

        self.assertEqual((data["version"], data["status"]), (1, "draft"))

    def test_the_stored_body_is_cleaned(self) -> None:
        response = self.create(
            body_html='<script>x()</script><p onclick="x()">{{student.full_name}}</p>'
        )

        self.assertEqual(
            self.stored(response.json()["data"]["id"]).body_html, "<p>{{student.full_name}}</p>"
        )

    def test_placeholder_inside_an_attribute_is_refused(self) -> None:
        # `title` is an attribute that cleaning would drop, so the check must run before it.
        for attribute in ("class", "style", "title"):
            with self.subTest(attribute=attribute):
                response = self.create(
                    body_html=f'<p {attribute}="{{{{student.full_name}}}}">Hello</p>'
                )

                self.assert_refused(response, "body_html")

    def test_tags_can_nest_only_to_the_limit(self) -> None:
        for depth, refused in ((MAX_NESTING_DEPTH, False), (MAX_NESTING_DEPTH + 1, True)):
            with self.subTest(depth=depth):
                # The line break holds nothing, so it adds no level.
                body = "<div>" * depth + "<br>{{student.full_name}}" + "</div>" * depth

                response = self.create(code=f"deep-{depth}", body_html=body)

                if refused:
                    self.assert_refused(response, "body_html")
                else:
                    self.assertEqual(response.status_code, status.HTTP_201_CREATED)

    def test_a_table_can_be_only_so_wide(self) -> None:
        cell, name = "<td>x</td>", "<p>{{student.full_name}}</p>"
        full = f"<tr>{cell * MAX_TABLE_COLUMNS}</tr>"
        tall = f'<tr><td rowspan="{MAX_CELL_SPAN}">x</td></tr>'
        inner = f"<td><table>{full}</table></td>"
        cases = (
            ("full rows", full * 3, False),
            ("one cell too many", f"<tr>{cell * (MAX_TABLE_COLUMNS + 1)}</tr>", True),
            ("wide cells", f'<tr><td colspan="{MAX_CELL_SPAN}">x</td>{cell}</tr>', True),
            ("a cell reaching down into a full row", tall + full, True),
            ("a cell that ended in the row above", f"<tr>{cell}</tr>{full}", False),
            ("a cell in an earlier group", f"<thead>{tall}</thead><tbody>{full}</tbody>", False),
            ("one inside another", f"<tr>{inner}{cell * (MAX_TABLE_COLUMNS - 1)}</tr>", False),
        )
        for number, (label, rows, refused) in enumerate(cases):
            with self.subTest(label):
                body = f"<table>{rows}</table>{name}"

                response = self.create(code=f"wide-{number}", body_html=body)

                if refused:
                    self.assert_refused(response, "body_html")
                else:
                    self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_undeclared_placeholder_is_422_with_names(self) -> None:
        response = self.create(
            body_html="<p>{{student.roll_no}} {{student.full_name}} {{campus.name}}</p>"
        )

        self.assert_refused(response, "body_html")
        self.assertEqual(
            response.json()["error"]["meta"],
            {"undeclared_variables": ["campus.name", "student.roll_no"]},
        )

    def test_staff_field_on_student_template_is_refused(self) -> None:
        response = self.create(
            body_html="<p>{{staff.full_name}}</p>", merge_fields=[{"key": "staff.full_name"}]
        )

        self.assert_refused(response, "merge_fields")

    def test_a_manual_field_needs_a_label(self) -> None:
        response = self.create(
            body_html="<p>{{manual.reason}}</p>", merge_fields=[{"key": "manual.reason"}]
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())

    def test_one_per_session_refused_on_staff_template(self) -> None:
        self.assert_refused(self.create_staff(one_per_session=True), "one_per_session")

    def test_a_staff_template_cannot_be_requested_in_the_portal(self) -> None:
        self.assert_refused(self.create_staff(requestable_in_portal=True), "requestable_in_portal")

    def test_transfer_template_forces_one_per_session(self) -> None:
        response = self.create(category="transfer_certificate", one_per_session=False)

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertIs(response.json()["data"]["one_per_session"], True)

    def test_auto_approval_refused_for_transfer_certificate(self) -> None:
        self.assert_refused(
            self.create(category="transfer_certificate", requires_approval=False),
            "requires_approval",
        )

    def test_a_bonafide_template_may_skip_approval(self) -> None:
        response = self.create(requires_approval=False)

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertIs(response.json()["data"]["requires_approval"], False)

    def test_a_category_fixes_who_the_template_is_about(self) -> None:
        self.assert_refused(self.create(category="staff_noc"), "subject_type")
        self.assert_refused(self.create_staff(category="bonafide"), "subject_type")

    def test_only_a_staff_chain_may_start_with_the_manager(self) -> None:
        chain = [{"kind": "reports_to"}, {"kind": "any"}]

        student = self.create(approval_chain=chain)
        staff = self.create_staff(approval_chain=chain)

        self.assertEqual(student.status_code, status.HTTP_400_BAD_REQUEST, student.json())
        self.assertEqual(self.field_errors(student), {"approval_chain"})
        self.assertEqual(staff.status_code, status.HTTP_201_CREATED, staff.json())
        self.assertEqual(self.stored(staff.json()["data"]["id"]).approval_chain, chain)

    def test_a_serial_format_needs_a_sequence_and_known_tokens(self) -> None:
        for pattern in ("TC/{session}", "TC/{class}/{seq}", "TC/{seq:2d}"):
            with self.subTest(pattern=pattern):
                self.assert_refused(self.create(serial_format=pattern), "serial_format")

        response = self.create(serial_format="BON/{session}/{year}/{seq:05d}")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_a_sequence_can_be_padded_only_to_the_limit(self) -> None:
        for width in (MAX_SEQUENCE_WIDTH + 1, 80, 999999999):
            with self.subTest(width=width):
                response = self.create(serial_format=f"TC/{{seq:0{width}d}}")
                self.assert_refused(response, "serial_format")

        response = self.create(serial_format=f"TC/{{seq:0{MAX_SEQUENCE_WIDTH}d}}")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_the_longest_serial_must_fit_its_column(self) -> None:
        room = MAX_SERIAL_LENGTH - len(LONGEST_TOKEN_VALUES["session"]) - MAX_SEQUENCE_WIDTH
        tokens = f"{{session}}{{seq:0{MAX_SEQUENCE_WIDTH}d}}"

        self.assert_refused(self.create(serial_format="X" * (room + 1) + tokens), "serial_format")
        response = self.create(serial_format="X" * room + tokens)
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_an_unrelated_integrity_error_is_not_reported_as_a_code_in_use(self) -> None:
        # A negative version breaks the column's own check, which has nothing to do with the code.
        with (
            tenant_context(self.tenant.id),
            mock.patch.object(services, "_next_version", return_value=-1),
            self.assertRaises(IntegrityError),
        ):
            services.create_template(
                tenant_id=self.tenant.id, values=self.payload(), actor_id=self.user.pk
            )

    def test_a_code_in_use_is_refused_until_every_version_is_retired(self) -> None:
        self.template(code="bonafide", status=TemplateStatus.SUPERSEDED)
        active = self.template(code="bonafide", version=2, status=TemplateStatus.ACTIVE)

        self.assert_refused(self.create(), "code")
        self.assertEqual(self.create(locale="ur").status_code, status.HTTP_201_CREATED)

        self.client.delete(f"{TEMPLATES}/{active.pk}")
        response = self.create()

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["data"]["version"], 3)

    def test_input_past_a_limit_is_refused(self) -> None:
        manual = [
            {"key": f"manual.f{number}", "label": "Field"} for number in range(MAX_MERGE_FIELDS + 1)
        ]
        approver = {"title": "Principal", "name_source": "approver"}
        for name, value in (
            ("body_html", "x" * (MAX_BODY_LENGTH + 1)),
            ("merge_fields", manual),
            ("signatory_config", [approver] * (MAX_SIGNATORIES + 1)),
            ("code", "Not A Code"),
            ("locale", "urdu; x"),
            ("header_config", {"align": "justify"}),
        ):
            with self.subTest(field=name):
                response = self.create(**{name: value})

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(
                    {field.split(".")[0] for field in self.field_errors(response)}, {name}
                )


class SignatoryTests(TemplateAPITestCase):
    """Every stored file holds an image, unless `self.content` is changed."""

    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.content = PNG
        presigner = mock.Mock()
        presigner.open.side_effect = lambda *, storage_key: io.BytesIO(self.content)
        patcher = mock.patch(PRESIGNER, return_value=presigner)
        patcher.start()
        self.addCleanup(patcher.stop)

    def file(self, **fields):
        with tenant_context(self.tenant.id):
            return FileFactory(
                tenant=self.tenant,
                **{"purpose": "certificates.signature", "created_by": self.user.pk, **fields},
            )

    def signatory(self, file_id, **fields) -> list[dict]:
        return [
            {
                "title": "Principal",
                "name_source": "fixed",
                "name": "Omar Shah",
                "signature_file_id": str(file_id),
                **fields,
            }
        ]

    def test_a_ready_signature_the_caller_uploaded_is_stored(self) -> None:
        signatories = self.signatory(self.file().pk)

        response = self.create(signatory_config=signatories)

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["data"]["signatory_config"], signatories)

    def test_a_file_that_is_not_the_callers_ready_signature_is_refused(self) -> None:
        for name, file_id in {
            "missing": uuid.uuid4(),
            "another user's": self.file(created_by=uuid.uuid4()).pk,
            "another purpose": self.file(purpose="student.document").pk,
            "not confirmed": self.file(status=FileStatus.PENDING).pk,
        }.items():
            with self.subTest(file=name):
                self.assert_refused(
                    self.create(signatory_config=self.signatory(file_id)), "signatory_config"
                )

    def test_a_signature_file_that_holds_no_image_is_refused_at_save(self) -> None:
        signatories = self.signatory(self.file().pk)
        self.content = b"not an image"

        self.assert_refused(self.create(signatory_config=signatories), "signatory_config")

        draft = self.template(code="unsigned")
        response = self.patch(draft, {"signatory_config": signatories})
        self.assert_refused(response, "signatory_config")
        self.assertEqual(self.stored(draft.pk).signatory_config, draft.signatory_config)

    def test_a_signature_that_became_unreadable_is_refused_at_activation(self) -> None:
        saved = self.create(signatory_config=self.signatory(self.file().pk))
        self.assertEqual(saved.status_code, status.HTTP_201_CREATED, saved.json())
        draft = self.stored(saved.json()["data"]["id"])
        self.content = b""

        self.assert_refused(self.action(draft, "activate"), "signatory_config")
        self.assertEqual(self.stored(draft.pk).status, TemplateStatus.DRAFT)

        self.content = PNG
        activated = self.action(draft, "activate")
        self.assertEqual(activated.status_code, status.HTTP_200_OK, activated.json())

    def test_a_colleague_can_edit_a_draft_that_already_has_a_signature(self) -> None:
        signature = self.file(created_by=uuid.uuid4())
        signatories = self.signatory(signature.pk)
        template = self.template(signatory_config=signatories)

        response = self.patch(template, {"name": "Renamed", "signatory_config": signatories})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())

    def test_an_approver_signatory_has_no_stored_name_or_signature(self) -> None:
        for name, signatories in {
            "name": self.signatory(None, name_source="approver", signature_file_id=None),
            "signature": self.signatory(self.file().pk, name_source="approver", name=""),
            "a fixed one without a name": self.signatory(self.file().pk, name=""),
        }.items():
            with self.subTest(case=name):
                self.assert_refused(self.create(signatory_config=signatories), "signatory_config")


class TemplateLifecycleTests(TemplateAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()

    def test_a_draft_can_be_edited_one_field_at_a_time(self) -> None:
        template = self.template(paper_size=PaperSize.LETTER)

        response = self.patch(template, {"name": "Renamed"})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        row = self.stored(template.pk)
        self.assertEqual((row.name, row.paper_size), ("Renamed", PaperSize.LETTER))
        self.assertEqual(row.body_html, template.body_html)
        self.assertEqual(row.updated_by, self.user.pk)

    def test_an_edit_is_checked_against_the_fields_it_leaves_alone(self) -> None:
        template = self.template()

        response = self.patch(template, {"merge_fields": []})

        self.assert_refused(response, "body_html")
        self.assertEqual(self.stored(template.pk).merge_fields, template.merge_fields)

    def test_active_template_cannot_be_edited(self) -> None:
        for state in (
            TemplateStatus.ACTIVE,
            TemplateStatus.SUPERSEDED,
            TemplateStatus.DEACTIVATED,
        ):
            with self.subTest(status=state):
                template = self.template(status=state)

                self.assert_refused(self.patch(template, {"name": "Renamed"}), "status")
                self.assertEqual(self.stored(template.pk).name, template.name)

    def test_what_a_template_is_cannot_change_but_may_be_sent_back(self) -> None:
        template = self.template(code="bonafide", locale="en")

        for field, value in (
            ("code", "other"),
            ("locale", "ur"),
            ("category", "custom"),
            ("subject_type", "staff"),
        ):
            with self.subTest(field=field):
                self.assert_refused(self.patch(template, {field: value}), field)
        same = {"code": "bonafide", "locale": "en", "category": "bonafide", "name": "Renamed"}
        self.assertEqual(self.patch(template, same).status_code, status.HTTP_200_OK)

    def test_activate_supersedes_previous_version_of_same_locale_only(self) -> None:
        english = self.template(code="tc", locale="en", status=TemplateStatus.ACTIVE)
        urdu = self.template(code="tc", locale="ur", status=TemplateStatus.ACTIVE)
        other = self.template(code="other", locale="en", status=TemplateStatus.ACTIVE)
        draft = self.template(code="tc", locale="en", version=2)

        response = self.action(draft, "activate")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(response.json()["data"]["status"], "active")
        self.assertEqual(self.stored(draft.pk).status, TemplateStatus.ACTIVE)
        self.assertEqual(self.stored(english.pk).status, TemplateStatus.SUPERSEDED)
        self.assertEqual(self.stored(urdu.pk).status, TemplateStatus.ACTIVE)
        self.assertEqual(self.stored(other.pk).status, TemplateStatus.ACTIVE)

    def test_a_new_template_agrees_with_its_other_languages(self) -> None:
        for state in (TemplateStatus.DRAFT, TemplateStatus.ACTIVE):
            with self.subTest(status=state):
                code = f"tc-{state}"
                rules = {"category": "custom", "one_per_session": True}
                self.template(code=code, locale="en", status=state, **rules)

                differs = self.create(code=code, locale="ur")
                same = self.create(code=code, locale="ur", **rules)

                self.assert_refused(differs, "category", "one_per_session")
                self.assertEqual(same.status_code, status.HTTP_201_CREATED, same.json())

    def test_a_retired_language_does_not_hold_a_new_one_back(self) -> None:
        self.template(
            code="tc", locale="en", status=TemplateStatus.DEACTIVATED, one_per_session=True
        )

        response = self.create(code="tc", locale="ur")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())

    def test_activation_refuses_a_version_that_differs_from_another_language(self) -> None:
        urdu = self.template(code="tc", locale="ur", status=TemplateStatus.ACTIVE)
        draft = self.template(code="tc", locale="en", one_per_session=True)

        self.assert_refused(self.action(draft, "activate"), "one_per_session")
        self.assertEqual(self.stored(draft.pk).status, TemplateStatus.DRAFT)

        self.client.delete(f"{TEMPLATES}/{urdu.pk}")
        self.assertEqual(self.action(draft, "activate").status_code, status.HTTP_200_OK)

    def test_only_a_draft_can_be_activated(self) -> None:
        for state in (
            TemplateStatus.ACTIVE,
            TemplateStatus.SUPERSEDED,
            TemplateStatus.DEACTIVATED,
        ):
            with self.subTest(status=state):
                template = self.template(status=state)

                self.assert_refused(self.action(template, "activate"), "status")
                self.assertEqual(self.stored(template.pk).status, state)

    def test_activation_checks_the_content_again(self) -> None:
        """A role that an approval step names may have been deleted since the last edit."""
        chain = [{"kind": "role", "role_id": str(uuid.uuid4())}]
        template = self.template(approval_chain=chain)

        response = self.action(template, "activate")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.json())
        self.assertEqual(self.field_errors(response), {"approval_chain"})
        self.assertEqual(self.stored(template.pk).status, TemplateStatus.DRAFT)

    def test_activation_refuses_a_stored_serial_format_that_is_too_wide(self) -> None:
        template = self.template(serial_format="TC/{seq:080d}")

        self.assert_refused(self.action(template, "activate"), "serial_format")
        self.assertEqual(self.stored(template.pk).status, TemplateStatus.DRAFT)

    def test_a_new_version_copies_the_content_into_a_draft(self) -> None:
        active = self.template(
            status=TemplateStatus.ACTIVE,
            version=3,
            locale="ur",
            orientation="landscape",
            header_config={"title": "Bonafide"},
            serial_format="BON/{seq}",
        )

        response = self.action(active, "new-version")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        draft = self.stored(response.json()["data"]["id"])
        self.assertNotEqual(draft.pk, active.pk)
        self.assertEqual((draft.version, draft.status), (4, TemplateStatus.DRAFT))
        for field in ("code", "locale", "body_html", "orientation", "header_config"):
            with self.subTest(field=field):
                self.assertEqual(getattr(draft, field), getattr(active, field))
        self.assertEqual(draft.serial_format, "BON/{seq}")
        self.assertEqual(self.stored(active.pk).status, TemplateStatus.ACTIVE)

    def test_a_template_has_one_draft_at_a_time(self) -> None:
        active = self.template(code="tc", status=TemplateStatus.ACTIVE)
        draft = self.template(code="tc", version=2)

        self.assert_refused(self.action(active, "new-version"), "status")
        self.assert_refused(self.action(draft, "new-version"), "status")

    def test_delete_deactivates_and_keeps_the_row(self) -> None:
        template = self.template(status=TemplateStatus.ACTIVE)
        path = f"{TEMPLATES}/{template.pk}"

        self.assertEqual(self.client.delete(path).status_code, status.HTTP_204_NO_CONTENT)

        self.assertEqual(self.stored(template.pk).status, TemplateStatus.DEACTIVATED)
        self.assertEqual(self.client.get(path).status_code, status.HTTP_200_OK)
        self.assert_refused(self.client.delete(path), "status")

    def test_every_write_is_audited(self) -> None:
        active = self.template(code="tc", status=TemplateStatus.ACTIVE)
        draft_id = self.action(active, "new-version").json()["data"]["id"]
        draft = self.stored(draft_id)
        self.patch(draft, {"name": "Renamed"})
        self.action(draft, "activate")
        self.client.delete(f"{TEMPLATES}/{draft_id}")

        with tenant_context(self.tenant.id):
            entries = AuditLog.objects.filter(resource_id__in=[active.pk, draft.pk])
            actions = {(entry.resource_id, entry.action) for entry in entries}

        self.assertEqual(
            actions,
            {
                (draft.pk, "create"),
                (draft.pk, "update"),
                (draft.pk, "activate"),
                (active.pk, "supersede"),
                (draft.pk, "deactivate"),
            },
        )

    def test_the_audited_before_is_the_locked_row_and_not_the_request_copy(self) -> None:
        """The row the view fetched may have changed before the service took the lock."""
        for action, send, field, expected in (
            ("update", lambda row: self.patch(row, {"name": "Renamed"}), "name", "Stored"),
            ("activate", lambda row: self.action(row, "activate"), "status", "draft"),
            (
                "deactivate",
                lambda row: self.client.delete(f"{TEMPLATES}/{row.pk}"),
                "status",
                "draft",
            ),
        ):
            with self.subTest(action=action):
                stale = self.template(code=action, name="Stored")
                stale.name, stale.status = "Stale", TemplateStatus.SUPERSEDED

                with mock.patch.object(DocumentTemplateViewSet, "get_object", return_value=stale):
                    response = send(stale)

                self.assertIn(response.status_code, (200, 204), response.content)
                with tenant_context(self.tenant.id):
                    entry = AuditLog.objects.get(resource_id=stale.pk, action=action)
                self.assertEqual(entry.before[field], expected)

    def test_a_superseded_version_is_audited_with_its_earlier_status(self) -> None:
        active = self.template(code="tc", status=TemplateStatus.ACTIVE)
        self.action(self.template(code="tc", version=2), "activate")

        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(resource_id=active.pk, action="supersede")

        self.assertEqual(
            (entry.before, entry.after), ({"status": "active"}, {"status": "superseded"})
        )


class StarterTests(TemplateAPITestCase):
    def test_every_starter_passes_validation(self) -> None:
        self.allow_everything()
        starters = self.client.get(STARTERS).json()["data"]
        self.assertEqual(len(starters), 6)

        for starter in starters:
            with self.subTest(code=starter["code"]):
                created = self.client.post(TEMPLATES, starter, format="json")
                self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.json())

                template = self.stored(created.json()["data"]["id"])
                # Cleaning must remove nothing; it may change the spacing in a style.
                self.assertEqual(
                    _SPACING.sub("", template.body_html), _SPACING.sub("", starter["body_html"])
                )
                declared = {field["key"] for field in starter["merge_fields"]}
                self.assertEqual(used_keys(template.body_html), declared)
                activated = self.action(template, "activate")
                self.assertEqual(activated.status_code, status.HTTP_200_OK, activated.json())
