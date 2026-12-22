"""Another school's library data is never visible or writable (invariant 2)."""

from __future__ import annotations

from apps.library.models import BookCategory, BookCopy, BookTitle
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
