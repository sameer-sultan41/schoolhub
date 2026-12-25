"""Another school's library data is never visible or writable (invariant 2)."""

from __future__ import annotations

import datetime
import json

from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APIClient

from apps.library.exports.jobs import DOWNLOAD_KEYS
from apps.library.features import CATALOGUE_SEARCH_FEATURE
from apps.library.models import (
    BookCategory,
    BookCopy,
    BookIssue,
    BookTitle,
    CopyStatus,
    LibraryFine,
    LibraryFineStatus,
    LibraryMember,
    LoanStatus,
    StockAudit,
    StockAuditScan,
    StockAuditStatus,
)
from apps.library.reports.definitions import REPORTS
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    FileFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    configure_library,
    enable_feature,
    grant,
    make_audit,
    make_campus,
    make_category,
    make_copy,
    make_fee_head,
    make_fine,
    make_loan,
    make_member,
    make_staff,
    make_student,
    make_title,
    stored_library,
)
from apps.library.uploads import BOOK_COVER
from core.ai.providers.fake import fake_provider, ok_result
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.tests.factories import BackgroundJobFactory
from core.tenancy.context import tenant_context

SETTINGS = "/api/v1/library-settings"


class CrossTenantSettingsTests(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.library")

    def test_settings_read_and_write_only_the_callers_school(self) -> None:
        configure_library(self.other, student_max_books=9)
        configure_library(self.tenant, student_max_books=4)

        self.assertEqual(self.client.get(SETTINGS).json()["data"]["student_max_books"], 4)

        response = self.client.patch(SETTINGS, {"student_max_books": 6}, format="json")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(stored_library(self.tenant), {"student_max_books": 6})
        self.assertEqual(stored_library(self.other), {"student_max_books": 9})

    def test_another_schools_fine_head_is_neither_offered_nor_accepted(self) -> None:
        for tenant in (self.tenant, self.other):
            enable_feature(tenant, "module.fees_finance")
        own = make_fee_head(self.tenant)
        foreign = make_fee_head(self.other)

        options = self.client.get(SETTINGS).json()["data"]["fine_fee_head_options"]
        refused = self.client.patch(SETTINGS, {"fine_fee_head_id": str(foreign.pk)}, format="json")

        self.assertEqual([option["id"] for option in options], [str(own.pk)])
        self.assertEqual(refused.status_code, 400)
        self.assertEqual(self.field_errors(refused), {"fine_fee_head_id"})


class CrossTenantCatalogueTests(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.library")
        self.category = make_category(self.other, name="Foreign")
        self.title = make_title(self.other, title="Foreign", book_category=self.category)
        self.copy = make_copy(self.title, accession_no="FOREIGN-1", barcode="FOREIGN-2")
        self.rows = {
            "/api/v1/book-categories": self.category,
            "/api/v1/book-titles": self.title,
            "/api/v1/book-copies": self.copy,
        }

    def test_lists_and_searches_show_nothing(self) -> None:
        for path in self.rows:
            for query in ({}, {"search": "Foreign"}, {"search": "FOREIGN-1"}):
                with self.subTest(path=path, query=query):
                    self.assertEqual(self.client.get(path, query).json()["data"], [])
        filters = {
            "/api/v1/book-categories": {"parent_id": str(self.category.pk)},
            "/api/v1/book-titles": {"category_id": str(self.category.pk)},
            "/api/v1/book-copies": {"book_title_id": str(self.title.pk)},
        }
        for path, query in filters.items():
            with self.subTest(path=path, query=query):
                self.assertEqual(self.client.get(path, query).json()["data"], [])
        for code in (self.copy.accession_no, self.copy.barcode):
            with self.subTest(code=code):
                rows = self.client.get("/api/v1/book-copies", {"code": code}).json()["data"]
                self.assertEqual(rows, [])

    def test_asking_neither_sends_nor_finds_another_schools_catalogue(self) -> None:
        enable_feature(self.tenant, CATALOGUE_SEARCH_FEATURE)
        make_title(self.other, title="Foreign too", language="Turkish")
        fake_provider.reset()
        self.addCleanup(fake_provider.reset)
        guessed = {
            "search": "Foreign",
            "category_id": "c1",
            "language": "Turkish",
            "available": None,
            "confidence": 1,
        }
        fake_provider.script(ok_result(json.dumps(guessed)))

        response = self.client.post(
            "/api/v1/book-titles:ask", {"question": "an atlas"}, format="json"
        )

        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual(data["results"], [])
        self.assertEqual(
            data["interpreted_filters"],
            {"search": "Foreign", "category_id": None, "language": None, "available": None},
        )
        for secret in ("Foreign", str(self.category.pk), "Turkish"):
            self.assertNotIn(secret, fake_provider.last_call.user)

    def test_detail_edit_and_delete_return_404(self) -> None:
        bodies = {
            "/api/v1/book-categories": {"name": "Taken"},
            "/api/v1/book-titles": {"title": "Taken"},
            "/api/v1/book-copies": {"shelf_location": "Taken"},
        }
        for path, row in self.rows.items():
            url = f"{path}/{row.pk}"
            with self.subTest(path=path):
                self.assertEqual(self.client.get(url).status_code, 404)
                response = self.client.patch(url, bodies[path], format="json")
                self.assertEqual(response.status_code, 404)
        for path in ("/api/v1/book-categories", "/api/v1/book-titles"):
            with self.subTest(path=path):
                url = f"{path}/{self.rows[path].pk}"
                self.assertEqual(self.client.delete(url).status_code, 404)

        with tenant_context(self.other.id):
            self.assertEqual(BookCategory.objects.alive().get().name, "Foreign")
            self.assertEqual(BookTitle.objects.alive().get().title, "Foreign")
            self.assertEqual(BookCopy.objects.alive().get().shelf_location, "")

    def test_another_schools_ids_are_refused_as_references(self) -> None:
        own_title = make_title(self.tenant)
        with tenant_context(self.other.id):
            cover = FileFactory(tenant=self.other, purpose=BOOK_COVER.key)
        title = {"title": "T", "authors": "A"}
        for path, body, field, foreign in (
            ("/api/v1/book-categories", {"name": "N"}, "parent_id", self.category),
            ("/api/v1/book-titles", title, "book_category_id", self.category),
            ("/api/v1/book-titles", title, "cover_file_id", cover),
            ("/api/v1/book-copies", {}, "book_title_id", self.title),
            (
                "/api/v1/book-copies",
                {"book_title_id": str(own_title.pk)},
                "campus_id",
                make_campus(self.other),
            ),
        ):
            with self.subTest(path=path, field=field):
                response = self.client.post(path, {**body, field: str(foreign.pk)}, format="json")
                self.assertEqual(response.status_code, 400)
                self.assertEqual(self.field_errors(response), {field})

    def test_merge_reaches_neither_side_of_another_schools_title(self) -> None:
        own = make_title(self.tenant)
        for target, source in ((own, self.title), (self.title, own)):
            with self.subTest(target=target.title):
                response = self.client.post(
                    f"/api/v1/book-titles/{target.pk}:merge",
                    {"source_id": str(source.pk)},
                    format="json",
                )
                self.assertEqual(response.status_code, 404)

        with tenant_context(self.other.id):
            self.assertEqual(BookCopy.objects.get().book_title_id, self.title.pk)
            self.assertIsNone(BookTitle.objects.get().deleted_at)

    def test_labels_refuse_another_schools_copy(self) -> None:
        own = make_copy(make_title(self.tenant))

        response = self.client.post(
            "/api/v1/book-copies:labels",
            {"copy_ids": [str(own.pk), str(self.copy.pk)]},
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.field_errors(response), {"copy_ids"})

    def test_export_holds_only_the_callers_school(self) -> None:
        make_copy(make_title(self.tenant, title="Own"), accession_no="OWN-1")
        storage = self.capture_storage()

        self.finished_job(lambda: self.client.post("/api/v1/book-titles:export", {}, format="json"))

        text = storage.put.call_args.kwargs["data"].decode()
        self.assertIn("OWN-1", text)
        self.assertNotIn("Foreign", text)
        self.assertNotIn("FOREIGN", text)

    def test_import_matches_nothing_of_another_school(self) -> None:
        campus = make_campus(self.other, code="FAR")
        lines = (
            "title,authors,accession_no,category,campus_code",
            "Foreign,A. Author,FOREIGN-1,,",
            "Refused,A. Author,,Foreign,",
            f"Refused,A. Author,,,{campus.code}",
        )
        upload = SimpleUploadedFile("books.csv", "\n".join(lines).encode())

        job = self.finished_job(
            lambda: self.client.post(
                "/api/v1/book-titles:import", {"file": upload}, format="multipart"
            )
        )

        self.assertEqual((job.result["succeeded"], job.result["skipped"]), (1, 0))
        self.assertEqual(
            [error["field"] for error in job.result["errors"]], ["category", "campus_code"]
        )
        with tenant_context(self.other.id):
            self.assertEqual(BookCopy.objects.count(), 1)

    def test_another_schools_export_is_not_found(self) -> None:
        for job_type in DOWNLOAD_KEYS:
            with self.subTest(job_type=job_type):
                with tenant_context(self.other.id):
                    job = BackgroundJobFactory(
                        tenant=self.other,
                        job_type=job_type,
                        status=JobStatus.SUCCEEDED,
                        created_by=self.user.pk,
                        result={"result_file_id": str(FileFactory(tenant=self.other).pk)},
                    )

                response = self.client.post(f"/api/v1/library-exports/{job.pk}:download")

                self.assertEqual(response.status_code, 404)

    def test_numbering_and_uniqueness_are_per_school(self) -> None:
        own_title = make_title(self.tenant)
        make_copy(self.title, accession_no="ACC-000001")
        body = {"book_title_id": str(own_title.pk), "barcode": "FOREIGN-2"}

        response = self.client.post("/api/v1/book-copies", body, format="json")

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["data"]["accession_no"], "ACC-000001")


class CrossTenantMemberTests(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.library")
        self.pupil = make_member(self.other, member_no="FOREIGN-S")
        self.teacher = make_member(
            self.other, user_id=make_staff(self.other).user_id, member_no="FOREIGN-T"
        )

    def test_list_detail_and_edit_reach_nothing(self) -> None:
        for query in ({}, {"search": "FOREIGN"}, {"member_no": "FOREIGN-S"}):
            with self.subTest(query=query):
                self.assertEqual(
                    self.client.get("/api/v1/library-members", query).json()["data"], []
                )
        for member in (self.pupil, self.teacher):
            url = f"/api/v1/library-members/{member.pk}"
            with self.subTest(member_type=member.member_type):
                self.assertEqual(self.client.get(url).status_code, 404)
                response = self.client.patch(url, {"status": "closed"}, format="json")
                self.assertEqual(response.status_code, 404)
        with tenant_context(self.other.id):
            self.assertEqual(
                list(LibraryMember.objects.values_list("status", flat=True)), ["active"] * 2
            )

    def test_another_schools_people_cannot_be_enrolled(self) -> None:
        student = make_student(self.other)
        staff = make_staff(self.other)
        for body, field in (
            ({"member_type": "student", "student_id": str(student.pk)}, "student_id"),
            ({"member_type": "staff", "user_id": str(staff.user_id)}, "user_id"),
        ):
            with self.subTest(field=field):
                response = self.client.post("/api/v1/library-members", body, format="json")
                self.assertEqual(response.status_code, 400)
                self.assertEqual(self.field_errors(response), {field})
        with tenant_context(self.tenant.id):
            self.assertEqual(LibraryMember.objects.count(), 0)


class CrossTenantCirculationTests(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.library")
        self.foreign_title = make_title(self.other, title="FOREIGN")
        self.foreign_copy = make_copy(self.foreign_title)
        self.foreign_member = make_member(self.other)
        # Due tomorrow, so a renewal could only be refused by tenant scoping.
        self.foreign_loan = make_loan(
            self.foreign_member,
            make_copy(self.foreign_title, status=CopyStatus.ISSUED),
            due_on=self.other.local_date() + datetime.timedelta(days=1),
        )

    def assert_other_school_untouched(self) -> None:
        with tenant_context(self.other.id):
            loan = BookIssue.objects.get()
            self.assertEqual((loan.status, loan.renewals_count), (LoanStatus.ISSUED, 0))
            copy = BookCopy.objects.get(pk=self.foreign_copy.pk)
            self.assertEqual(copy.status, CopyStatus.AVAILABLE)

    def test_loans_reach_nothing(self) -> None:
        url = f"/api/v1/book-issues/{self.foreign_loan.pk}"
        for query in (
            {},
            {"member_id": self.foreign_member.pk},
            {"student_id": self.foreign_member.student_id},
            {"book_title_id": self.foreign_title.pk},
            {"book_copy_id": self.foreign_loan.book_copy_id},
        ):
            with self.subTest(query=query):
                response = self.client.get("/api/v1/book-issues", query)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["data"], [])
        self.assertEqual(self.client.get(url).status_code, 404)
        for action, body in (("return", {"condition": "good"}), ("renew", {}), ("mark-lost", {})):
            with self.subTest(action=action):
                response = self.client.post(f"{url}:{action}", body, format="json")
                self.assertEqual(response.status_code, 404)
        self.assert_other_school_untouched()

    def test_neither_a_foreign_copy_nor_a_foreign_member_can_be_used(self) -> None:
        own_copy = make_copy(make_title(self.tenant))
        own_member = make_member(self.tenant)

        response = self.client.post(
            f"/api/v1/book-copies/{self.foreign_copy.pk}:issue",
            {"member_id": str(own_member.pk)},
            format="json",
        )
        self.assertEqual(response.status_code, 404)
        response = self.client.post(
            f"/api/v1/book-copies/{own_copy.pk}:issue",
            {"member_id": str(self.foreign_member.pk)},
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.field_errors(response), {"member_id"})

        self.assert_other_school_untouched()
        with tenant_context(self.tenant.id):
            self.assertEqual(BookIssue.objects.count(), 0)

    def test_catalogue_lists_only_the_callers_school(self) -> None:
        make_title(self.tenant, title="OWN")

        rows = self.client.get("/api/v1/library-catalogue").json()["data"]

        self.assertEqual([row["title"] for row in rows], ["OWN"])


class CrossTenantFineTests(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.library")
        self.foreign_loan = make_loan(
            make_member(self.other), make_copy(make_title(self.other)), status=LoanStatus.RETURNED
        )
        self.foreign_fine = make_fine(self.foreign_loan)

    def test_fines_reach_nothing(self) -> None:
        url = f"/api/v1/library-fines/{self.foreign_fine.pk}"

        for query in ({}, {"member_id": str(self.foreign_loan.library_member_id)}):
            with self.subTest(query=query):
                self.assertEqual(self.client.get("/api/v1/library-fines", query).json()["data"], [])
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertEqual(self.client.patch(url, {"amount": "1.00"}, format="json").status_code, 404)
        for action, body in (("waive", {"reason": "Goodwill"}), ("post", {})):
            with self.subTest(action=action):
                response = self.client.post(f"{url}:{action}", body, format="json")
                self.assertEqual(response.status_code, 404)
        with tenant_context(self.other.id):
            stored = LibraryFine.objects.get(pk=self.foreign_fine.pk)
        self.assertEqual(
            (stored.status, stored.amount), (LibraryFineStatus.PENDING, self.foreign_fine.amount)
        )

    def test_another_schools_loan_cannot_be_fined(self) -> None:
        body = {
            "book_issue_id": str(self.foreign_loan.pk),
            "fine_type": "damage",
            "amount": "10.00",
        }
        response = self.client.post("/api/v1/library-fines", body, format="json")

        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.field_errors(response), {"book_issue_id"})


class CrossTenantStockAuditTests(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.library")
        self.foreign_copy = make_copy(make_title(self.other), accession_no="FOREIGN-1")
        self.foreign_audit = make_audit(self.other)

    def test_every_route_of_another_schools_audit_is_not_found(self) -> None:
        url = f"/api/v1/stock-audits/{self.foreign_audit.pk}"

        self.assertEqual(self.client.get("/api/v1/stock-audits").json()["data"], [])
        for path in (url, f"{url}/differences"):
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path).status_code, 404)
        for action, body in (
            ("scan", {"code": "FOREIGN-1"}),
            ("close", {"mark_lost_ids": [str(self.foreign_copy.pk)]}),
        ):
            with self.subTest(action=action):
                response = self.client.post(f"{url}:{action}", body, format="json")
                self.assertEqual(response.status_code, 404)

        with tenant_context(self.other.id):
            self.assertEqual(StockAudit.objects.get().status, "open")
            self.assertEqual(StockAuditScan.objects.count(), 0)
            self.assertEqual(BookCopy.objects.get().status, CopyStatus.AVAILABLE)

    def test_an_audit_cannot_cover_another_schools_campus_or_category(self) -> None:
        for field, foreign in (
            ("campus_id", make_campus(self.other)),
            ("book_category_id", make_category(self.other)),
        ):
            with self.subTest(field=field):
                response = self.client.post(
                    "/api/v1/stock-audits", {field: str(foreign.pk)}, format="json"
                )
                self.assertEqual(response.status_code, 400)
                self.assertEqual(self.field_errors(response), {field})

    def test_another_schools_copy_is_neither_expected_nor_scanned_nor_marked(self) -> None:
        url = f"/api/v1/stock-audits/{make_audit(self.tenant).pk}"

        response = self.client.get(f"{url}/differences")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["data"], [])
        response = self.client.post(f"{url}:scan", {"code": "FOREIGN-1"}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.field_errors(response), {"code"})
        response = self.client.post(
            f"{url}:close", {"mark_lost_ids": [str(self.foreign_copy.pk)]}, format="json"
        )
        self.assertEqual(response.status_code, 422)
        self.assertNotIn("FOREIGN-1", response.content.decode())

        with tenant_context(self.other.id):
            self.assertEqual(BookCopy.objects.get().status, CopyStatus.AVAILABLE)


class CrossTenantReportTests(LibraryAPITestCase):
    """Another school's loans, fines and audits are in no report, whatever the filters name."""

    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()
        self.other = TenantFactory()
        enable_feature(self.other, "module.library")
        today = self.other.local_date()
        self.campus, self.category = make_campus(self.other), make_category(self.other)
        title = make_title(self.other, book_category=self.category)
        member = make_member(self.other, student=make_student(self.other, campus=self.campus))
        copy = make_copy(title, campus=self.campus, status=CopyStatus.ISSUED)
        loan = make_loan(
            member,
            copy,
            issued_on=today - datetime.timedelta(days=20),
            due_on=today - datetime.timedelta(days=6),
        )
        make_fine(loan)
        make_audit(
            self.other,
            campus=self.campus,
            book_category=self.category,
            status=StockAuditStatus.CLOSED,
            closed_at=timezone.now(),
            summary=dict.fromkeys(
                ("expected", "scanned", "missing", "marked_lost", "marked_withdrawn"), 1
            ),
        )
        self.filters: tuple[dict[str, str], ...] = (
            {},
            {"campus_id": str(self.campus.pk)},
            {"category_id": str(self.category.pk)},
        )

    def rows(self, client: APIClient, kind: str, filters: dict[str, str]) -> list[dict]:
        response = client.get(f"/api/v1/library-reports/{kind}", filters)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["data"]["rows"]

    def exported(self, kind: str, filters: dict[str, str]) -> BackgroundJob:
        url = f"/api/v1/library-reports/{kind}:export"
        return self.finished_job(lambda: self.client.post(url, filters, format="json"))

    def test_no_report_shows_another_schools_data(self) -> None:
        owner = UserFactory(tenant=self.other)
        grant(owner, "library.report.view", "library.fine-report.view")
        owner_client = APIClient()
        authenticate(owner_client, owner)

        for kind in REPORTS:
            for filters in self.filters:
                with self.subTest(kind=kind, filters=filters):
                    self.assertEqual(len(self.rows(owner_client, kind, filters)), 1)
                    self.assertEqual(self.rows(self.client, kind, filters), [])

    def test_no_total_counts_another_schools_data(self) -> None:
        def totals(kind: str) -> dict:
            return self.client.get(f"/api/v1/library-reports/{kind}").json()["data"]["totals"]

        self.assertEqual(set(totals("circulation").values()), {0})
        overdue = totals("overdue")
        self.assertEqual((overdue["overdue_loans"], overdue["fines"]["pending"]["count"]), (0, 0))
        self.assertEqual(set(totals("utilization").values()), {0, None})
        self.assertEqual(set(totals("stock-audit").values()), {0, None})

    def test_no_export_holds_another_schools_data(self) -> None:
        self.capture_storage()

        for kind in REPORTS:
            for filters in self.filters:
                with self.subTest(kind=kind, filters=filters):
                    job = self.exported(kind, filters)
                    self.assertEqual((job.status, job.result["rows"]), (JobStatus.SUCCEEDED, 0))
