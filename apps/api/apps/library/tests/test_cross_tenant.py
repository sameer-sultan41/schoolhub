"""Another school's library data is never visible or writable (invariant 2)."""

from __future__ import annotations

import datetime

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
)
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    FileFactory,
    TenantFactory,
    configure_library,
    enable_feature,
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
        for query in ({}, {"search": "FOREIGN"}):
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
