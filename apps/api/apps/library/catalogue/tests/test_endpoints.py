from __future__ import annotations

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.library.catalogue.viewset import LibraryCatalogueViewSet
from apps.library.models import BookTitle, CopyStatus
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    FileFactory,
    disable_feature,
    grant,
    make_campus,
    make_category,
    make_copy,
    make_title,
)
from apps.library.uploads import BOOK_COVER
from core.rbac.models import RecordScope
from core.rbac.roles import PORTAL_ROLES
from core.tenancy.context import tenant_context

CATALOGUE = "/api/v1/library-catalogue"
TITLES = "/api/v1/book-titles"
VIEW = "library.book.view"


class LibraryCatalogueTests(LibraryAPITestCase):
    def listed(self, **query) -> list[str]:
        response = self.client.get(CATALOGUE, query)
        self.assertEqual(response.status_code, 200)
        return [row["title"] for row in response.json()["data"]]

    def test_shows_only_what_a_borrower_needs(self) -> None:
        self.allow(VIEW)
        category = make_category(self.tenant, name="Science")
        title = make_title(self.tenant, title="Cosmos", book_category=category)
        make_copy(title)
        make_copy(title, status=CopyStatus.ISSUED)

        (row,) = self.client.get(CATALOGUE).json()["data"]

        self.assertEqual(
            set(row),
            {
                "id",
                "title",
                "subtitle",
                "authors",
                "category_name",
                "language",
                "cover_url",
                "available_copies",
            },
        )
        self.assertEqual((row["category_name"], row["available_copies"]), ("Science", 1))
        self.assertIsNone(row["cover_url"])

    def test_title_without_a_category_is_listed(self) -> None:
        self.allow(VIEW)
        make_title(self.tenant, book_category=None)

        (row,) = self.client.get(CATALOGUE).json()["data"]

        self.assertIsNone(row["category_name"])

    def test_search_and_filters(self) -> None:
        self.allow(VIEW)
        category = make_category(self.tenant)
        cosmos = make_title(self.tenant, title="Cosmos", book_category=category, language="en")
        make_copy(cosmos)
        make_title(self.tenant, title="Bridge", language="ur")
        deleted = make_title(self.tenant, title="Withdrawn title")
        with tenant_context(self.tenant.id):
            BookTitle.objects.filter(pk=deleted.pk).update(deleted_at=timezone.now())

        for query, expected in (
            ({}, ["Bridge", "Cosmos"]),
            ({"search": "cos"}, ["Cosmos"]),
            ({"language": "ur"}, ["Bridge"]),
            ({"category_id": category.pk}, ["Cosmos"]),
            ({"available": "true"}, ["Cosmos"]),
        ):
            with self.subTest(query=query):
                self.assertEqual(self.listed(**query), expected)

    def test_students_and_guardians_read_this_but_not_the_staff_titles(self) -> None:
        make_title(self.tenant, title="Cosmos")
        for role in PORTAL_ROLES:
            with self.subTest(role=role):
                client = self.client_as(role)
                response = client.get(CATALOGUE)
                self.assertEqual(response.status_code, 200)
                self.assertEqual([row["title"] for row in response.json()["data"]], ["Cosmos"])
                self.assertEqual(client.get(TITLES).status_code, 403)

    def test_own_and_campus_scopes_read_the_whole_catalogue(self) -> None:
        make_title(self.tenant, title="Cosmos")
        grant(self.user, VIEW, scope=RecordScope.OWN)
        self.assertEqual(self.listed(), ["Cosmos"])

        grant(self.user, VIEW, scope=RecordScope.CAMPUS, scope_ref=make_campus(self.tenant).pk)
        self.assertEqual(self.listed(), ["Cosmos"])

    def test_needs_the_key_and_the_module(self) -> None:
        self.assertEqual(self.client.get(CATALOGUE).status_code, 403)

        self.allow(VIEW)
        self.assertEqual(self.client.get(CATALOGUE).status_code, 200)
        self.assertEqual(self.client.post(CATALOGUE, {}, format="json").status_code, 405)

        disable_feature(self.tenant, "module.library")
        response = self.client.get(CATALOGUE)
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_query_count_does_not_grow_with_titles(self) -> None:
        self.allow(VIEW)

        def add_title() -> None:
            with tenant_context(self.tenant.id):
                cover = FileFactory(tenant=self.tenant, purpose=BOOK_COVER.key)
            make_title(self.tenant, book_category=make_category(self.tenant), cover_file=cover)

        def queries() -> int:
            with CaptureQueriesContext(connection) as captured:
                self.assertEqual(self.client.get(CATALOGUE).status_code, 200)
            return len(captured)

        add_title()
        queries()  # warm the permission and feature caches
        before = queries()
        for _ in range(3):
            add_title()

        self.assertEqual(queries(), before)

    def test_equal_titles_page_apart(self) -> None:
        self.allow(VIEW)
        rows = [make_title(self.tenant, title="Same") for _ in range(4)]

        self.assert_ties_page_apart(CATALOGUE, LibraryCatalogueViewSet, rows)
