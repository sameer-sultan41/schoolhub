"""`POST /book-titles:export` and the job behind it."""

from __future__ import annotations

import csv
import io

import openpyxl
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.library import tasks
from apps.library.copies.viewset import BookCopyViewSet
from apps.library.exports.jobs import CATALOGUE_EXPORT_JOB
from apps.library.models import CopyStatus
from apps.library.scoping import COPY_SCOPE, TITLE_SCOPE
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    UserFactory,
    disable_feature,
    grant,
    make_campus,
    make_category,
    make_copy,
    make_title,
)
from apps.library.titles.services.export_titles import COPY_EXPORT_COLUMNS, export_rows
from apps.library.titles.viewset import BookTitleViewSet
from core.audit.models import AuditLog
from core.exports.scope import MISSING_SCOPE_PERMISSION
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.services import create_job
from core.jobs.tests.base import assert_sent_on_commit
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

EXPORT = "/api/v1/book-titles:export"
IMPORT = "/api/v1/book-titles:import"
VIEW_KEY = "library.book.view"
EXPORT_KEY = "library.book.export"


class ExportTestCase(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.storage = self.capture_storage()

    def send(self, **body):
        return self.client.post(EXPORT, body, format="json")

    def exported(self, **body) -> bytes:
        job = self.finished_job(lambda: self.send(**body))
        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        return self.storage.put.call_args.kwargs["data"]

    def rows(self, **body) -> list[dict[str, str]]:
        return list(csv.DictReader(io.StringIO(self.exported(**body).decode())))

    def listed(self, **body) -> list[tuple[str, str]]:
        return [(row["title"], row["accession_no"]) for row in self.rows(**body)]


class ExportRowTests(ExportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW_KEY, EXPORT_KEY)

    def test_export_neutralises_formula_cells(self) -> None:
        title = make_title(self.tenant, title="=1+1", authors="@SUM(A1)")
        make_copy(title, shelf_location='=HYPERLINK("http://evil","x")')

        (row,) = self.rows()

        self.assertEqual((row["title"], row["authors"]), ("'=1+1", "'@SUM(A1)"))
        self.assertEqual(row["shelf_location"], '\'=HYPERLINK("http://evil","x")')

    def test_one_row_per_copy_and_one_for_a_title_without_copies(self) -> None:
        campus = make_campus(self.tenant)
        held = make_title(
            self.tenant,
            title="Atlas",
            isbn="9780306406157",
            book_category=make_category(self.tenant, name="Maps"),
        )
        make_copy(held, accession_no="A-1", campus=campus, barcode="BC-1")
        make_copy(held, accession_no="A-2", status=CopyStatus.WITHDRAWN)
        make_title(self.tenant, title="Bare")

        one, two, bare = self.rows()

        self.assertEqual(
            (one["title"], one["isbn"], one["category"], one["accession_no"], one["barcode"]),
            ("Atlas", "9780306406157", "Maps", "A-1", "BC-1"),
        )
        self.assertEqual((one["campus_code"], one["status"]), (campus.code, "available"))
        self.assertEqual(
            (two["accession_no"], two["campus_code"], two["status"]), ("A-2", "", "withdrawn")
        )
        self.assertEqual((bare["title"], bare["category"]), ("Bare", ""))
        self.assertEqual({bare[column] for column in COPY_EXPORT_COLUMNS}, {""})

    def test_filters_are_the_title_lists(self) -> None:
        category = make_category(self.tenant)
        atlas = make_title(self.tenant, title="Atlas", language="Urdu", book_category=category)
        make_copy(atlas, accession_no="A-1")
        make_title(self.tenant, title="Bare", language="English")

        for filters, expected in (
            ({}, ["Atlas", "Bare"]),
            ({"search": "atl"}, ["Atlas"]),
            ({"search": ""}, ["Atlas", "Bare"]),
            ({"category_id": str(category.pk)}, ["Atlas"]),
            ({"language": "urdu"}, ["Atlas"]),
            ({"available": True}, ["Atlas"]),
            ({"available": False}, ["Bare"]),
        ):
            with self.subTest(filters=filters):
                self.assertEqual([title for title, _ in self.listed(**filters)], expected)

    def test_exported_file_imports_back_without_change(self) -> None:
        self.allow("library.book.import")
        make_copy(make_title(self.tenant, title="Atlas"), accession_no="A-1")
        make_copy(make_title(self.tenant, title="=1+1"), accession_no="-5")
        make_title(self.tenant, title="-40 degrees", authors="@home")

        self.assert_reimport_skips(3)

    def test_export_with_a_shared_category_name_or_a_deleted_campus_imports_back(self) -> None:
        self.allow("library.book.import")
        for name in ("Science", "History"):
            parent = make_category(self.tenant, name=name)
            general = make_category(self.tenant, name="General", parent=parent)
            title = make_title(self.tenant, title=name, book_category=general)
        make_copy(title, accession_no="A-1")
        campus = make_campus(self.tenant)
        make_copy(make_title(self.tenant, title="Atlas"), accession_no="A-2", campus=campus)
        with tenant_context(self.tenant.id):
            type(campus).objects.filter(pk=campus.pk).update(deleted_at=timezone.now())

        self.assert_reimport_skips(3)

    def assert_reimport_skips(self, rows: int) -> None:
        """Import the whole export again: every one of its `rows` is skipped, none is refused."""
        upload = SimpleUploadedFile("catalogue.csv", self.exported(), content_type="text/csv")

        job = self.finished_job(
            lambda: self.client.post(IMPORT, {"file": upload}, format="multipart")
        )

        counts = {key: job.result[key] for key in ("total", "skipped", "failed")}
        self.assertEqual(counts, {"total": rows, "skipped": rows, "failed": 0}, job.result)

    def test_xlsx_opens_as_a_workbook(self) -> None:
        make_copy(make_title(self.tenant, title="Atlas"), accession_no="A-1")

        sheet = openpyxl.load_workbook(io.BytesIO(self.exported(format="xlsx"))).active

        self.assertEqual((sheet["A1"].value, sheet["A2"].value), ("title", "Atlas"))

    def test_queries_do_not_grow_with_the_catalogue(self) -> None:
        def queries() -> int:
            with tenant_context(self.tenant.id), CaptureQueriesContext(connection) as captured:
                export_rows(filters={}, user=self.user, permission=EXPORT_KEY)
            return len(captured)

        def add() -> None:
            title = make_title(self.tenant, book_category=make_category(self.tenant))
            for _ in range(2):
                make_copy(title, campus=make_campus(self.tenant))

        add()
        queries()  # The first call may fill the permission caches.
        one = queries()
        for _ in range(3):
            add()

        self.assertEqual(queries(), one)


class ExportScopeTests(ExportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.here, self.there = make_campus(self.tenant), make_campus(self.tenant)
        atlas = make_title(self.tenant, title="Atlas")
        make_copy(atlas, accession_no="HERE", campus=self.here)
        make_copy(atlas, accession_no="SHARED")
        make_copy(atlas, accession_no="THERE", campus=self.there)
        make_copy(
            make_title(self.tenant, title="Elsewhere"), accession_no="THERE-2", campus=self.there
        )

    def test_campus_scoped_export_leaves_out_other_campuses_copies(self) -> None:
        grant(self.user, VIEW_KEY, EXPORT_KEY, scope=RecordScope.CAMPUS, scope_ref=self.here.pk)

        self.assertEqual(self.listed(), [("Atlas", "HERE"), ("Atlas", "SHARED"), ("Elsewhere", "")])

    def test_both_the_view_and_the_export_key_narrow_the_copies(self) -> None:
        for narrow, wide in ((VIEW_KEY, EXPORT_KEY), (EXPORT_KEY, VIEW_KEY)):
            with self.subTest(narrow=narrow), tenant_context(self.tenant.id):
                user = UserFactory(tenant=self.tenant)
                grant(user, narrow, scope=RecordScope.CAMPUS, scope_ref=self.here.pk)
                grant(user, wide)

                rows = export_rows(filters={}, user=user, permission=EXPORT_KEY)

                self.assertEqual([row["accession_no"] for row in rows], ["HERE", "SHARED", ""])

    def test_job_scopes_are_the_viewsets_own(self) -> None:
        self.assertEqual(COPY_SCOPE, BookCopyViewSet.scope_kwargs())
        self.assertEqual(TITLE_SCOPE, BookTitleViewSet.scope_kwargs())


class ExportRequestTests(ExportTestCase):
    def test_export_needs_its_own_key(self) -> None:
        self.allow(VIEW_KEY)

        self.assertEqual(self.send().status_code, 403)
        self.assertEqual(self.job_count(), 0)

        self.allow(EXPORT_KEY)
        self.assertEqual(self.send().status_code, 202)

    def test_default_roles(self) -> None:
        for role, status in (("librarian", 202), ("it_admin", 202), ("teacher", 403)):
            with self.subTest(role=role):
                self.assertEqual(
                    self.client_as(role).post(EXPORT, {}, format="json").status_code, status
                )

    def test_module_off(self) -> None:
        self.allow(VIEW_KEY, EXPORT_KEY)
        disable_feature(self.tenant, "module.library")

        response = self.send()

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_bad_parameters_queue_nothing(self) -> None:
        self.allow(VIEW_KEY, EXPORT_KEY)

        for field, value in (
            ("format", "pdf"),
            ("category_id", "x"),
            ("search", "s" * 256),
            ("available", "maybe"),
        ):
            with self.subTest(field=field):
                response = self.send(**{field: value})
                self.assertEqual(response.status_code, 400)
                self.assertEqual(self.field_errors(response), {field})
        self.assertEqual(self.job_count(), 0)

    def test_job_without_a_scope_key_fails(self) -> None:
        self.allow(VIEW_KEY, EXPORT_KEY)
        with tenant_context(self.tenant.id):
            job = create_job(
                tenant_id=self.tenant.pk,
                job_type=CATALOGUE_EXPORT_JOB,
                payload={"filters": {}, "format": "csv"},
                actor_id=self.user.pk,
            )

        tasks.export_titles_task(
            tenant_id=str(self.tenant.pk), job_id=str(job.pk), actor_id=str(self.user.pk)
        )

        with tenant_context(self.tenant.id):
            job = BackgroundJob.objects.get(pk=job.pk)
        self.assertEqual((job.status, job.error), (JobStatus.FAILED, MISSING_SCOPE_PERMISSION))
        self.storage.put.assert_not_called()

    def test_job_is_sent_after_commit_and_audited(self) -> None:
        self.allow(VIEW_KEY, EXPORT_KEY)

        job = assert_sent_on_commit(
            self,
            tasks.export_titles_task,
            lambda: self.send(language="Urdu"),
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

        with tenant_context(self.tenant.id):
            audit = AuditLog.objects.get(resource_id=job.pk)
        self.assertEqual(
            (audit.action, audit.after),
            ("export", {"filters": {"language": "Urdu"}, "format": "csv"}),
        )
