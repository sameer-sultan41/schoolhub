from __future__ import annotations

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.library.copies.services import set_copy_status
from apps.library.models import BookCopy, BookTitle, CopyStatus
from apps.library.numbering import next_accession_no
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    configure_library,
    grant,
    make_campus,
    make_copy,
    make_title,
)
from core.api.exceptions import DomainRuleViolation
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

COPIES = "/api/v1/book-copies"
READ_WRITE_KEYS = ("library.book.view", "library.book.create", "library.book.update")


def detail(copy) -> str:
    return f"{COPIES}/{copy.pk}"


class BookCopyTestCase(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.title = make_title(self.tenant)

    def post(self, **body):
        body = {"book_title_id": str(self.title.pk), **body}
        return self.client.post(COPIES, body, format="json")

    def patch(self, copy, **body):
        return self.client.patch(detail(copy), body, format="json")

    def created_no(self, **body) -> str:
        response = self.post(**body)
        self.assertEqual(response.status_code, 201)
        return response.json()["data"]["accession_no"]

    def assert_field_error(self, response, field: str, status: int = 400) -> None:
        self.assertEqual(response.status_code, status)
        self.assertEqual(self.field_errors(response), {field})

    def counts(self) -> tuple[int, int]:
        with tenant_context(self.tenant.id):
            title = BookTitle.objects.get(pk=self.title.pk)
        return title.total_copies, title.available_copies


class AccessionNumberTests(BookCopyTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()

    def test_accession_numbers_are_sequential_and_overridable(self) -> None:
        self.assertEqual(self.created_no(), "ACC-000001")
        self.assertEqual(self.created_no(), "ACC-000002")
        self.assertEqual(self.created_no(accession_no="  OLD   17 "), "OLD 17")
        self.assertEqual(self.created_no(), "ACC-000003")

        configure_library(self.tenant, accession_pattern="B{seq:03d}")
        self.assertEqual(self.created_no(), "B004")

    def test_duplicate_accession_returns_field_error(self) -> None:
        copy = make_copy(self.title, accession_no="Old 17")
        other = make_copy(self.title)

        for number in ("Old 17", "OLD 17", " old   17 "):
            with self.subTest(number=number):
                self.assert_field_error(self.post(accession_no=number), "accession_no")
                self.assert_field_error(self.patch(other, accession_no=number), "accession_no")
        self.assertEqual(self.patch(copy, accession_no="OLD 17").status_code, 200)
        self.assertEqual(self.counts(), (2, 2))

    def test_duplicate_barcode_returns_field_error(self) -> None:
        make_copy(self.title, barcode="Ab 1")
        other = make_copy(self.title)

        for barcode in ("Ab 1", " aB  1"):
            with self.subTest(barcode=barcode):
                self.assert_field_error(self.post(barcode=barcode), "barcode")
                self.assert_field_error(self.patch(other, barcode=barcode), "barcode")
        self.assertEqual(self.patch(other, barcode="").status_code, 200)

    def test_blank_barcodes_are_stored_as_empty_text_and_do_not_clash(self) -> None:
        for blank in ("", "", "   "):
            with self.subTest(blank=blank):
                response = self.post(barcode=blank)
                self.assertEqual(response.status_code, 201)
                self.assertEqual(response.json()["data"]["barcode"], "")
        copy = make_copy(self.title, barcode="Ab 1")

        self.assertEqual(self.patch(copy, barcode="").status_code, 200)

        with tenant_context(self.tenant.id):
            self.assertEqual(BookCopy.objects.filter(barcode="").count(), 4)

    def test_null_text_is_refused(self) -> None:
        for field in ("barcode", "shelf_location"):
            with self.subTest(field=field):
                self.assert_field_error(self.post(**{field: None}), field)

    def test_numbering_skips_numbers_typed_by_hand(self) -> None:
        for number in ("ACC-000001", "acc-000002", "ACC-000004"):
            self.created_no(accession_no=number)

        self.assertEqual(self.created_no(), "ACC-000003")
        self.assertEqual(self.created_no(), "ACC-000005")

    def test_a_long_run_of_typed_numbers_is_skipped_in_a_fixed_number_of_queries(self) -> None:
        def queries_to_number() -> tuple[str, int]:
            with tenant_context(self.tenant.id), CaptureQueriesContext(connection) as captured:
                number = next_accession_no(tenant_id=self.tenant.pk)
            return number, len(captured)

        make_copy(self.title, accession_no="ACC-000001")
        queries_to_number()  # creates the counter row
        make_copy(self.title, accession_no="ACC-000003")
        number, short = queries_to_number()
        self.assertEqual(number, "ACC-000004")
        for seq in range(5, 45):
            make_copy(self.title, accession_no=f"ACC-{seq:06d}")

        number, long = queries_to_number()

        self.assertEqual(number, "ACC-000045")
        self.assertEqual(long, short)

    def test_number_of_a_deleted_copy_is_not_reused(self) -> None:
        copy = make_copy(self.title, accession_no="ACC-000001")
        with tenant_context(self.tenant.id):
            copy.deleted_at = copy.created_at
            copy.save(update_fields=["deleted_at"])

        self.assertEqual(self.created_no(), "ACC-000002")
        self.assert_field_error(self.post(accession_no="ACC-000001"), "accession_no")


class BookCopyTests(BookCopyTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow_everything()

    def test_create_stores_the_school_the_actor_and_an_audit_row(self) -> None:
        response = self.post(purchase_price="250.50", condition="new")

        self.assertEqual(response.status_code, 201)
        self.assertIsNone(response.json()["data"]["campus_name"])
        with tenant_context(self.tenant.id):
            copy = BookCopy.objects.get(pk=response.json()["data"]["id"])
            audited = AuditLog.objects.filter(resource_id=copy.pk, action="create").count()
        self.assertEqual(copy.tenant_id, self.tenant.pk)
        self.assertEqual(copy.created_by, self.user.pk)
        self.assertEqual(audited, 1)
        self.assertEqual(self.counts(), (1, 1))

    def test_copy_status_change_updates_counts(self) -> None:
        copy = make_copy(self.title)
        make_copy(self.title)

        for status, expected in (
            (CopyStatus.DAMAGED, (2, 1)),
            (CopyStatus.LOST, (1, 1)),
            (CopyStatus.RESERVED, (2, 1)),
            (CopyStatus.WITHDRAWN, (1, 1)),
            (CopyStatus.AVAILABLE, (2, 2)),
        ):
            with self.subTest(status=status):
                response = self.patch(copy, status=status, shelf_location=f"for {status}")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["data"]["status"], status)
                self.assertEqual(self.counts(), expected)

    def test_manual_status_issued_refused(self) -> None:
        available = make_copy(self.title)
        issued = make_copy(self.title, status=CopyStatus.ISSUED)

        self.assert_field_error(self.post(status="issued"), "status", 422)
        self.assert_field_error(self.patch(available, status="issued"), "status", 422)
        self.assert_field_error(self.patch(issued, status="available"), "status", 422)

        self.assertEqual(self.counts(), (2, 1))

    def test_editing_an_issued_copy_may_send_its_status_back(self) -> None:
        issued = make_copy(self.title, status=CopyStatus.ISSUED)

        response = self.patch(issued, status="issued", shelf_location="B2")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["data"]["shelf_location"], "B2")

    def test_status_change_reads_the_stored_status_not_the_callers_copy(self) -> None:
        stale = make_copy(self.title)
        with tenant_context(self.tenant.id):
            BookCopy.objects.filter(pk=stale.pk).update(status=CopyStatus.ISSUED)

            with self.assertRaises(DomainRuleViolation):
                set_copy_status(copy=stale, status=CopyStatus.LOST, actor_id=self.user.pk)

    def test_copy_cannot_move_to_another_title(self) -> None:
        copy = make_copy(self.title)

        response = self.patch(copy, book_title_id=str(make_title(self.tenant).pk))

        self.assert_field_error(response, "book_title_id")

    def soft_delete(self, campus) -> None:
        with tenant_context(self.tenant.id):
            campus.deleted_at = campus.created_at
            campus.save(update_fields=["deleted_at"])

    def test_edit_may_send_back_the_deleted_campus_of_the_copy(self) -> None:
        campus = make_campus(self.tenant)
        copy = make_copy(self.title, campus=campus)
        self.soft_delete(campus)

        response = self.patch(copy, campus_id=str(campus.pk), shelf_location="B2")

        self.assertEqual(response.status_code, 200)
        with tenant_context(self.tenant.id):
            copy.refresh_from_db()
        self.assertEqual((copy.campus_id, copy.shelf_location), (campus.pk, "B2"))

    def test_copy_cannot_move_to_a_deleted_campus(self) -> None:
        old, other = make_campus(self.tenant), make_campus(self.tenant)
        copies = [make_copy(self.title, campus=old), make_copy(self.title)]
        self.soft_delete(old)
        self.soft_delete(other)

        for copy in copies:
            with self.subTest(campus_id=copy.campus_id):
                self.assert_field_error(self.patch(copy, campus_id=str(other.pk)), "campus_id")

    def test_deleted_title_and_campus_are_refused(self) -> None:
        campus = make_campus(self.tenant)
        self.soft_delete(campus)
        self.assert_field_error(self.post(campus_id=str(campus.pk)), "campus_id")

        self.client.delete(f"/api/v1/book-titles/{self.title.pk}")
        self.assert_field_error(self.post(), "book_title_id")

    def test_negative_price_is_refused(self) -> None:
        self.assert_field_error(self.post(purchase_price="-1"), "purchase_price")

    def test_filters(self) -> None:
        campus = make_campus(self.tenant)
        copy = make_copy(self.title, campus=campus, status=CopyStatus.LOST)
        make_copy(make_title(self.tenant))

        for query in (
            {"book_title_id": str(self.title.pk)},
            {"status": "lost"},
            {"campus_id": str(campus.pk)},
            {"search": copy.accession_no},
        ):
            with self.subTest(query=query):
                rows = self.client.get(COPIES, query).json()["data"]
                self.assertEqual([row["id"] for row in rows], [str(copy.pk)])

    def by_code(self, code: str) -> list[str]:
        response = self.client.get(COPIES, {"code": code})
        self.assertEqual(response.status_code, 200)
        return [row["id"] for row in response.json()["data"]]

    def test_code_is_an_exact_barcode_or_accession_number(self) -> None:
        copy = make_copy(self.title, accession_no="ACC 1", barcode="BC-1")
        make_copy(self.title, accession_no="ACC 10", barcode="BC-10")

        for code in ("ACC 1", "acc 1", "  ACC   1 ", "BC-1", "bc-1"):
            with self.subTest(code=code):
                self.assertEqual(self.by_code(code), [str(copy.pk)])
        for code in ("ACC", "BC", "1", self.title.title):
            with self.subTest(code=code):
                self.assertEqual(self.by_code(code), [])

    def test_code_matches_a_barcode_before_an_accession_number(self) -> None:
        make_copy(self.title, accession_no="X-1")
        by_barcode = make_copy(self.title, accession_no="X-2", barcode="X-1")

        self.assertEqual(self.by_code("X-1"), [str(by_barcode.pk)])

    def test_code_combines_with_the_other_filters(self) -> None:
        copy = make_copy(self.title, barcode="BC-1")

        response = self.client.get(COPIES, {"code": copy.barcode, "status": "lost"})

        self.assertEqual(response.json()["data"], [])

    def test_a_copy_cannot_be_deleted(self) -> None:
        self.assertEqual(self.client.delete(detail(make_copy(self.title))).status_code, 405)

    def test_list_query_count_does_not_grow_with_rows(self) -> None:
        def add_copy() -> None:
            make_copy(make_title(self.tenant), campus=make_campus(self.tenant))

        def queries() -> int:
            with CaptureQueriesContext(connection) as captured:
                self.assertEqual(self.client.get(COPIES).status_code, 200)
            return len(captured)

        add_copy()
        queries()
        one = queries()
        for _ in range(3):
            add_copy()

        self.assertEqual(queries(), one)


class BookCopyPermissionTests(BookCopyTestCase):
    def test_each_method_needs_its_own_key(self) -> None:
        copy = make_copy(self.title)
        self.assertEqual(self.client.get(COPIES).status_code, 403)

        self.allow("library.book.view")

        self.assertEqual(self.client.get(COPIES).status_code, 200)
        self.assertEqual(self.post().status_code, 403)
        self.assertEqual(self.patch(copy, shelf_location="B2").status_code, 403)


class BookCopyCampusScopeTests(BookCopyTestCase):
    """A librarian scoped to one campus works on its copies and on the shared ones."""

    def setUp(self) -> None:
        super().setUp()
        self.own_campus = make_campus(self.tenant)
        self.other_campus = make_campus(self.tenant)
        self.own = make_copy(self.title, campus=self.own_campus)
        self.shared = make_copy(self.title)
        self.foreign = make_copy(self.title, campus=self.other_campus)

    def allow_in_own_campus(self, *keys: str) -> None:
        grant(self.user, *keys, scope=RecordScope.CAMPUS, scope_ref=self.own_campus.pk)

    def test_reads_own_and_shared_copies_only(self) -> None:
        self.allow_in_own_campus(*READ_WRITE_KEYS)

        rows = self.client.get(COPIES).json()["data"]

        self.assertEqual({row["id"] for row in rows}, {str(self.own.pk), str(self.shared.pk)})
        self.assertEqual(self.client.get(detail(self.foreign)).status_code, 404)
        self.assertEqual(self.patch(self.foreign, shelf_location="B2").status_code, 404)

    def test_code_outside_the_callers_campuses_finds_nothing(self) -> None:
        self.allow_in_own_campus("library.book.view")
        # The other campus's barcode is this campus's accession number.
        make_copy(self.title, campus=self.other_campus, barcode="X-1")
        make_copy(self.title, campus=self.own_campus, accession_no="X-1")

        for code, expected in (
            ("X-1", []),
            (self.foreign.accession_no, []),
            (self.own.accession_no, [str(self.own.pk)]),
            (self.shared.accession_no, [str(self.shared.pk)]),
        ):
            with self.subTest(code=code):
                rows = self.client.get(COPIES, {"code": code}).json()["data"]
                self.assertEqual([row["id"] for row in rows], expected)

    def test_creates_in_own_campus_or_shared_only(self) -> None:
        self.allow_in_own_campus(*READ_WRITE_KEYS)

        self.assertEqual(self.post(campus_id=str(self.own_campus.pk)).status_code, 201)
        self.assertEqual(self.post().status_code, 201)
        self.assert_field_error(self.post(campus_id=str(self.other_campus.pk)), "campus_id")

    def test_cannot_move_a_copy_to_another_campus(self) -> None:
        self.allow_in_own_campus(*READ_WRITE_KEYS)

        for copy in (self.own, self.shared):
            response = self.patch(copy, campus_id=str(self.other_campus.pk))
            self.assert_field_error(response, "campus_id")

        self.assertEqual(self.patch(self.own, campus_id=None).status_code, 200)
        response = self.patch(self.shared, campus_id=str(self.own_campus.pk))
        self.assertEqual(response.status_code, 200)

    def test_a_school_wide_view_role_does_not_widen_a_campus_write_role(self) -> None:
        self.allow("library.book.view")
        self.allow_in_own_campus("library.book.create", "library.book.update")

        self.assertEqual(self.client.get(detail(self.foreign)).status_code, 200)
        self.assertEqual(self.patch(self.foreign, shelf_location="B2").status_code, 404)
        campus_id = str(self.other_campus.pk)
        self.assert_field_error(self.post(campus_id=campus_id), "campus_id")
        self.assert_field_error(self.patch(self.own, campus_id=campus_id), "campus_id")
