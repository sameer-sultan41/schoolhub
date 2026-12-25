from __future__ import annotations

from datetime import UTC, datetime
from unittest import mock

from django.db import connection
from django.test import SimpleTestCase
from django.test.utils import CaptureQueriesContext

from apps.library import uploads
from apps.library.isbn import is_valid_isbn, normalise_isbn
from apps.library.models import BookTitle, CopyStatus
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    FileFactory,
    TenantFactory,
    disable_feature,
    make_category,
    make_copy,
    make_title,
)
from apps.library.titles.viewset import BookTitleViewSet
from core.audit.models import AuditLog
from core.files.purposes import registry
from core.rbac.registry import registry as permissions
from core.rbac.roles import PORTAL_ROLES
from core.tenancy.context import tenant_context

TITLES = "/api/v1/book-titles"
ISBN_13 = "9780306406157"
CATALOGUE_PATHS = (TITLES, "/api/v1/book-copies", "/api/v1/book-categories")


def detail(title) -> str:
    return f"{TITLES}/{title.pk}"


class IsbnTests(SimpleTestCase):
    def test_check_digits(self) -> None:
        for isbn in ("9780306406157", "0306406152", "080442957X"):
            with self.subTest(isbn=isbn):
                self.assertTrue(is_valid_isbn(isbn))
        for isbn in (
            "9780306406158",
            "0306406153",
            "1230306406157",
            "X306406152",
            "٠٣٠٦٤٠٦١٥٢",
            "",
        ):
            with self.subTest(isbn=isbn):
                self.assertFalse(is_valid_isbn(isbn))

    def test_separators_and_case_are_normalised(self) -> None:
        self.assertEqual(normalise_isbn(" 0-8044\u20132957-x "), "080442957X")


class BookTitleTestCase(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()

    def post(self, **body):
        body = {"title": "Physics", "authors": "R. Khan", **body}
        return self.client.post(TITLES, body, format="json")

    def patch(self, title, /, **body):
        return self.client.patch(detail(title), body, format="json")

    def listed(self, **query) -> list[str]:
        response = self.client.get(TITLES, query)
        self.assertEqual(response.status_code, 200)
        return [row["id"] for row in response.json()["data"]]


class BookTitleWriteTests(BookTitleTestCase):
    def test_create_stores_the_school_the_actor_and_an_audit_row(self) -> None:
        response = self.post(total_copies=9, available_copies=9)

        self.assertEqual(response.status_code, 201)
        with tenant_context(self.tenant.id):
            title = BookTitle.objects.get(pk=response.json()["data"]["id"])
            audited = AuditLog.objects.filter(resource_id=title.pk, action="create").count()
        self.assertEqual(title.tenant_id, self.tenant.pk)
        self.assertEqual(title.created_by, self.user.pk)
        self.assertEqual((title.total_copies, title.available_copies), (0, 0))
        self.assertEqual(audited, 1)

    def test_isbn_unique_per_tenant_and_unset_allowed_twice(self) -> None:
        self.assertEqual(self.post(isbn=ISBN_13).status_code, 201)
        other = make_title(self.tenant)

        for refused in (self.post(isbn=ISBN_13), self.patch(other, isbn=ISBN_13)):
            self.assertEqual(refused.status_code, 400)
            self.assertEqual(self.field_errors(refused), {"isbn"})
        for _ in range(2):
            self.assertEqual(self.post().status_code, 201)

    def test_blank_isbns_are_stored_as_empty_text_and_do_not_clash(self) -> None:
        for blank in ("", "", "   "):
            with self.subTest(blank=blank):
                response = self.post(isbn=blank)
                self.assertEqual(response.status_code, 201)
                self.assertEqual(response.json()["data"]["isbn"], "")
        title = make_title(self.tenant, isbn=ISBN_13)

        self.assertEqual(self.patch(title, isbn="").status_code, 200)

        with tenant_context(self.tenant.id):
            self.assertEqual(BookTitle.objects.filter(isbn="").count(), 4)

    def test_unset_text_is_empty_and_null_is_refused(self) -> None:
        unset = self.post().json()["data"]

        for field in ("subtitle", "isbn", "publisher", "edition", "language", "description"):
            with self.subTest(field=field):
                self.assertEqual(unset[field], "")
                refused = self.post(**{field: None})
                self.assertEqual(refused.status_code, 400)
                self.assertEqual(self.field_errors(refused), {field})

    def test_same_isbn_allowed_in_another_tenant(self) -> None:
        make_title(TenantFactory(), isbn=ISBN_13)

        self.assertEqual(self.post(isbn=ISBN_13).status_code, 201)

    def test_hyphenated_isbn_matches_plain(self) -> None:
        created = self.post(isbn="978-0-306-40615-7")

        self.assertEqual(created.json()["data"]["isbn"], ISBN_13)
        self.assertEqual(self.field_errors(self.post(isbn=ISBN_13)), {"isbn"})
        for term in (ISBN_13, "978-0-306-40615-7"):
            self.assertEqual(self.listed(search=term), [created.json()["data"]["id"]])

    def test_isbn_of_a_deleted_title_can_be_used_again(self) -> None:
        title = make_title(self.tenant, isbn=ISBN_13)
        self.assertEqual(self.client.delete(detail(title)).status_code, 204)

        self.assertEqual(self.post(isbn=ISBN_13).status_code, 201)

    def test_wrong_check_digit_and_impossible_year_are_refused(self) -> None:
        for body in (
            {"isbn": "9780306406158"},
            {"publication_year": self.tenant.local_date().year + 2},
            {"publication_year": 0},
        ):
            with self.subTest(body=body):
                response = self.post(**body)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(self.field_errors(response), set(body))

    def test_publication_year_limit_follows_the_schools_date(self) -> None:
        with tenant_context(self.tenant.id):
            type(self.tenant).objects.filter(pk=self.tenant.pk).update(timezone="Asia/Karachi")
        # 31 December 2025 in UTC, already 1 January 2026 in Karachi.
        now = datetime(2025, 12, 31, 20, 0, tzinfo=UTC)

        with mock.patch("django.utils.timezone.now", return_value=now):
            allowed = self.post(publication_year=2027)
            refused = self.post(publication_year=2028)

        self.assertEqual(allowed.status_code, 201)
        self.assertEqual(refused.status_code, 400)
        self.assertEqual(self.field_errors(refused), {"publication_year"})

    def test_deleted_category_is_refused(self) -> None:
        category = make_category(self.tenant)
        self.client.delete(f"/api/v1/book-categories/{category.pk}")
        title = make_title(self.tenant)

        for response in (
            self.post(book_category_id=str(category.pk)),
            self.patch(title, book_category_id=str(category.pk)),
        ):
            self.assertEqual(response.status_code, 400)
            self.assertEqual(self.field_errors(response), {"book_category_id"})

    def test_edit_keeps_the_copy_counts(self) -> None:
        title = make_title(self.tenant)
        make_copy(title)

        response = self.patch(title, title="Renamed", total_copies=0)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["data"]["title"], "Renamed")
        self.assertEqual(response.json()["data"]["total_copies"], 1)

    def test_delete_title_with_copies_returns_409(self) -> None:
        title = make_title(self.tenant)
        make_copy(title, status=CopyStatus.WITHDRAWN)

        self.assertEqual(self.client.delete(detail(title)).status_code, 409)

        self.assertEqual(self.client.get(detail(title)).status_code, 200)
        self.assertEqual(self.client.delete(detail(make_title(self.tenant))).status_code, 204)

    def test_cover_needs_the_registered_purpose_and_is_served_by_the_title(self) -> None:
        with tenant_context(self.tenant.id):
            cover = FileFactory(tenant=self.tenant, purpose=uploads.BOOK_COVER.key)
            other = FileFactory(tenant=self.tenant)

        accepted = self.post(cover_file_id=str(cover.pk))
        refused = self.post(cover_file_id=str(other.pk))

        self.assertEqual(accepted.status_code, 201)
        self.assertIn(cover.storage_key, accepted.json()["data"]["cover_url"])
        self.assertEqual(refused.status_code, 422)
        self.assertEqual(self.field_errors(refused), {"cover_file_id"})
        self.assertIn(uploads.BOOK_COVER.key, registry.module_gated_keys())

    def test_audit_rows_do_not_keep_the_signed_cover_link(self) -> None:
        with tenant_context(self.tenant.id):
            cover = FileFactory(tenant=self.tenant, purpose=uploads.BOOK_COVER.key)
        title = make_title(self.tenant, cover_file=cover)

        response = self.patch(title, title="Renamed")

        self.assertIn(cover.storage_key, response.json()["data"]["cover_url"])
        with tenant_context(self.tenant.id):
            audit = AuditLog.objects.get(resource_id=title.pk, action="update")
        for recorded in (audit.before, audit.after):
            self.assertEqual(recorded["cover_url"], "[redacted]")
            self.assertEqual(recorded["cover_file_id"], str(cover.pk))


class BookTitleListTests(BookTitleTestCase):
    def test_titles_with_the_same_name_page_apart(self) -> None:
        rows = [make_title(self.tenant, title="Physics") for _ in range(2)]

        self.assert_ties_page_apart(TITLES, BookTitleViewSet, rows)

    def test_search_matches_prefix_and_urdu_title(self) -> None:
        physics = make_title(self.tenant, title="Concepts of Physics", authors="H. G. Wells")
        # cspell:disable-next-line
        urdu_fields = {"title": "اردو کی پہلی کتاب", "subtitle": "حصہ اول", "authors": "آزاد"}
        urdu = make_title(self.tenant, **urdu_fields)
        make_title(self.tenant, title="Chemistry")

        for term in ("phys", "wells con", "PHYSICS"):
            with self.subTest(term=term):
                self.assertEqual(self.listed(search=term), [str(physics.pk)])
        # cspell:disable-next-line
        for term in ("کتا", "حصہ", "آزاد"):
            with self.subTest(term=term):
                self.assertEqual(self.listed(search=term), [str(urdu.pk)])
        self.assertEqual(self.listed(search="phys chem"), [])

    def test_search_punctuation_only_returns_200(self) -> None:
        make_title(self.tenant)

        for term in ("'", "\\", "&", "!!", ":*", "(", "-", "' | '", "\\'"):
            with self.subTest(term=term):
                self.assertEqual(self.listed(search=term), [])

    def test_search_operators_are_plain_text(self) -> None:
        title = make_title(self.tenant, title="Children's Atlas")
        make_title(self.tenant, title="Physics")

        for term in ("children's", "atlas & children", "atlas:*"):
            with self.subTest(term=term):
                self.assertEqual(self.listed(search=term), [str(title.pk)])
        self.assertEqual(self.listed(search="atlas | physics"), [])

    def test_search_finds_a_copy_by_exact_barcode_or_accession_number(self) -> None:
        title = make_title(self.tenant)
        make_copy(title, accession_no="ACC-000042", barcode="BC 77")

        for term in ("acc-000042", "bc  77"):
            with self.subTest(term=term):
                self.assertEqual(self.listed(search=term), [str(title.pk)])
        self.assertEqual(self.listed(search="ACC-0000"), [])

    def test_search_term_is_bounded(self) -> None:
        self.assertEqual(self.client.get(TITLES, {"search": "a" * 256}).status_code, 400)

    def test_available_filter_excludes_fully_issued(self) -> None:
        issued = make_title(self.tenant)
        make_copy(issued, status=CopyStatus.ISSUED)
        partly = make_title(self.tenant)
        make_copy(partly, status=CopyStatus.ISSUED)
        make_copy(partly)

        self.assertEqual(self.listed(available="true"), [str(partly.pk)])
        self.assertEqual(self.listed(available="false"), [str(issued.pk)])

    def test_category_and_language_filters(self) -> None:
        category = make_category(self.tenant)
        title = make_title(self.tenant, book_category=category, language="Urdu")
        make_title(self.tenant, language="English")

        self.assertEqual(self.listed(category_id=str(category.pk)), [str(title.pk)])
        self.assertEqual(self.listed(language="urdu"), [str(title.pk)])

    def test_list_query_count_does_not_grow_with_rows(self) -> None:
        def add_title() -> None:
            with tenant_context(self.tenant.id):
                cover = FileFactory(tenant=self.tenant, purpose=uploads.BOOK_COVER.key)
            category = make_category(self.tenant)
            make_copy(make_title(self.tenant, cover_file=cover, book_category=category))

        def queries() -> int:
            with CaptureQueriesContext(connection) as captured:
                self.listed()
            return len(captured)

        add_title()
        self.listed()
        one = queries()
        for _ in range(3):
            add_title()

        self.assertEqual(queries(), one)


class BookTitlePermissionTests(LibraryAPITestCase):
    def test_each_method_needs_its_own_key(self) -> None:
        title = make_title(self.tenant)
        self.assertEqual(self.client.get(TITLES).status_code, 403)

        self.allow("library.book.view")

        self.assertEqual(self.client.get(TITLES).status_code, 200)
        body = {"title": "New", "authors": "A"}
        self.assertEqual(self.client.post(TITLES, body, format="json").status_code, 403)
        self.assertEqual(self.client.patch(detail(title), body, format="json").status_code, 403)
        self.assertEqual(self.client.delete(detail(title)).status_code, 403)

    def test_students_guardians_and_a_disabled_module_are_refused(self) -> None:
        self.allow_everything()
        for role in PORTAL_ROLES:
            # Without the view key the 403 would prove nothing about the role.
            self.assertIn("library.book.view", permissions.keys_for_role(role))
            client = self.client_as(role)
            for path in CATALOGUE_PATHS:
                with self.subTest(role=role, path=path):
                    self.assertEqual(client.get(path).status_code, 403)

        disable_feature(self.tenant, "module.library")

        for path in CATALOGUE_PATHS:
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.json()["error"]["code"], "module_disabled")
