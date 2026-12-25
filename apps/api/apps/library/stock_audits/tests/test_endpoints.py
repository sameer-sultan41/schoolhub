from __future__ import annotations

import uuid

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.library.models import (
    BookCopy,
    BookTitle,
    CopyStatus,
    LibraryFine,
    StockAudit,
    StockAuditScan,
    StockAuditStatus,
)
from apps.library.stock_audits.serializers import MAX_MARKED_COPIES
from apps.library.stock_audits.services import close_audit
from apps.library.stock_audits.viewset import StockAuditViewSet
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    disable_feature,
    grant,
    make_audit,
    make_campus,
    make_category,
    make_copy,
    make_scan,
    make_title,
)
from core.audit.models import AuditLog
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

AUDITS = "/api/v1/stock-audits"
VIEW = "library.stock-audit.view"
CREATE = "library.stock-audit.create"
UPDATE = "library.stock-audit.update"
KINDS = ("missing", "unexpected", "on_loan")
READS_ALLOWED = {"list": 200, "detail": 200, "differences": 200}


class StockAuditTestCase(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.title = make_title(self.tenant)

    def start(self, client=None, **body):
        return (client or self.client).post(AUDITS, body, format="json")

    def scan(self, audit: StockAudit, code: str, client=None):
        return (client or self.client).post(
            f"{AUDITS}/{audit.pk}:scan", {"code": code}, format="json"
        )

    def close(self, audit: StockAudit, *, lost=(), withdrawn=(), client=None):
        body = {
            "mark_lost_ids": [str(copy.pk) for copy in lost],
            "mark_withdrawn_ids": [str(copy.pk) for copy in withdrawn],
        }
        return (client or self.client).post(f"{AUDITS}/{audit.pk}:close", body, format="json")

    def differences(self, audit: StockAudit, client=None, **query):
        return (client or self.client).get(f"{AUDITS}/{audit.pk}/differences", query)

    def found(self, audit: StockAudit) -> dict[str, list[str]]:
        """Accession numbers per kind that has any, once every count agrees with its list."""
        lists = {}
        for kind in KINDS:
            response = self.differences(audit, kind=kind)
            self.assertEqual(response.status_code, 200, response.content)
            lists[kind] = [row["accession_no"] for row in response.json()["data"]]
            counts = response.json()["meta"]["counts"]
            self.assertEqual(counts[kind], len(lists[kind]))
        self.assertEqual(counts, {kind: len(numbers) for kind, numbers in lists.items()})
        return {kind: numbers for kind, numbers in lists.items() if numbers}

    def copy(self, number: str, *, title: BookTitle | None = None, **fields) -> BookCopy:
        return make_copy(title or self.title, accession_no=number, **fields)

    def stored(self, row):
        with tenant_context(self.tenant.id):
            return type(row).objects.get(pk=row.pk)

    def scan_count(self) -> int:
        with tenant_context(self.tenant.id):
            return StockAuditScan.objects.count()

    def audit_rows(self, row, action: str) -> list[AuditLog]:
        with tenant_context(self.tenant.id):
            return list(AuditLog.objects.filter(resource_id=row.pk, action=action))

    def assert_field_error(self, response, field: str, status: int = 400) -> None:
        self.assertEqual(response.status_code, status, response.content)
        self.assertEqual(self.field_errors(response), {field})


class StartTests(StockAuditTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, CREATE, UPDATE)
        self.campus = make_campus(self.tenant, name="North")
        self.category = make_category(self.tenant, name="Science")

    def test_start_stores_its_scope_and_who_started_it(self) -> None:
        response = self.start(campus_id=str(self.campus.pk), book_category_id=str(self.category.pk))

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()["data"]
        self.assertEqual((data["campus_name"], data["book_category_name"]), ("North", "Science"))
        self.assertEqual((data["status"], data["summary"]), ("open", None))
        self.assertEqual(data["started_by_id"], str(self.user.pk))
        with tenant_context(self.tenant.id):
            audit = StockAudit.objects.get()
        self.assertEqual((audit.campus_id, audit.created_by), (self.campus.pk, self.user.pk))
        self.assertEqual(len(self.audit_rows(audit, "create")), 1)

    def test_one_audit_is_open_per_campus_and_category(self) -> None:
        campus = {"campus_id": str(self.campus.pk)}
        category = {"book_category_id": str(self.category.pk)}
        scopes = ({}, campus, category, {**campus, **category})
        for scope in scopes:
            with self.subTest(scope=scope):
                self.assertEqual(self.start(**scope).status_code, 201)
        for scope in scopes:
            with self.subTest(again=scope):
                self.assertEqual(self.start(**scope).status_code, 409)
        with tenant_context(self.tenant.id):
            self.assertEqual(StockAudit.objects.count(), 4)

    def test_a_closed_audit_does_not_block_the_next(self) -> None:
        self.assertEqual(self.close(make_audit(self.tenant)).status_code, 200)

        self.assertEqual(self.start().status_code, 201)

    def test_deleted_campus_or_category_is_refused(self) -> None:
        for field, row in (("campus_id", self.campus), ("book_category_id", self.category)):
            with self.subTest(field=field):
                with tenant_context(self.tenant.id):
                    row.deleted_at = row.created_at
                    row.save(update_fields=["deleted_at"])
                self.assert_field_error(self.start(**{field: str(row.pk)}), field)

    def test_list_filters(self) -> None:
        audit = make_audit(self.tenant, campus=self.campus, book_category=self.category)
        self.close(audit)
        make_audit(self.tenant)

        for query in (
            {"status": "closed"},
            {"campus_id": str(self.campus.pk)},
            {"category_id": str(self.category.pk)},
        ):
            with self.subTest(query=query):
                rows = self.client.get(AUDITS, query).json()["data"]
                self.assertEqual([row["id"] for row in rows], [str(audit.pk)])

    def test_audits_started_together_page_apart(self) -> None:
        audits = [make_audit(self.tenant, campus=make_campus(self.tenant)) for _ in range(3)]

        self.assert_ties_page_apart(AUDITS, StockAuditViewSet, audits)

    def test_list_query_count_does_not_grow_with_rows(self) -> None:
        def add_audit() -> None:
            campus, category = make_campus(self.tenant), make_category(self.tenant)
            make_audit(self.tenant, campus=campus, book_category=category)

        def queries() -> int:
            with CaptureQueriesContext(connection) as captured:
                self.assertEqual(self.client.get(AUDITS).status_code, 200)
            return len(captured)

        add_audit()
        queries()
        one = queries()
        for _ in range(3):
            add_audit()

        self.assertEqual(queries(), one)

    def test_an_audit_cannot_be_edited_or_deleted(self) -> None:
        url = f"{AUDITS}/{make_audit(self.tenant).pk}"

        self.assertEqual(self.client.patch(url, {}, format="json").status_code, 405)
        self.assertEqual(self.client.delete(url).status_code, 405)


class ScanTests(StockAuditTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, UPDATE)
        self.audit = make_audit(self.tenant)

    def scanned_copy(self, code: str) -> str:
        response = self.scan(self.audit, code)
        self.assertIn(response.status_code, (200, 201), response.content)
        return response.json()["data"]["accession_no"]

    def test_code_is_a_barcode_or_else_an_accession_number_in_any_case(self) -> None:
        self.copy("Acc 1", barcode="Bc-1")
        self.copy("Bc-1")

        self.assertEqual(self.scanned_copy("bC-1"), "Acc 1")
        self.assertEqual(self.scanned_copy("  aCC   1 "), "Acc 1")
        self.assertEqual(self.scan_count(), 1)

    def test_scanning_twice_counts_once(self) -> None:
        self.copy("A-1")

        first, second = self.scan(self.audit, "A-1"), self.scan(self.audit, "a-1")

        self.assertEqual((first.status_code, second.status_code), (201, 200))
        self.assertEqual(first.json()["data"], second.json()["data"])
        self.assertEqual(self.scan_count(), 1)
        self.assertEqual(len(self.audit_rows(self.audit, "scan")), 1)

    def test_unknown_code_returns_field_error(self) -> None:
        deleted = self.copy("GONE")
        with tenant_context(self.tenant.id):
            deleted.deleted_at = deleted.created_at
            deleted.save(update_fields=["deleted_at"])

        # cspell:disable-next-line
        for code in ("NOPE", "GONE", "", "   ", "x" * 101, "کتاب", "\u200b", "\x00"):
            with self.subTest(code=code):
                self.assert_field_error(self.scan(self.audit, code), "code")
        response = self.client.post(f"{AUDITS}/{self.audit.pk}:scan", {}, format="json")
        self.assert_field_error(response, "code")
        self.assertEqual(self.scan_count(), 0)

    def test_closed_audit_rejects_scans(self) -> None:
        self.copy("A-1")
        self.assertEqual(self.close(self.audit).status_code, 200)

        self.assertEqual(self.scan(self.audit, "A-1").status_code, 409)

        self.assertEqual(self.scan_count(), 0)


class DifferenceTests(StockAuditTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW)

    def test_copy_on_loan_is_not_missing(self) -> None:
        self.copy("SHELF")
        self.copy("LOAN", status=CopyStatus.ISSUED)

        found = self.found(make_audit(self.tenant))

        self.assertEqual(found, {"missing": ["SHELF"], "on_loan": ["LOAN"]})

    def test_scanned_copies_are_no_longer_missing(self) -> None:
        audit = make_audit(self.tenant)
        make_scan(audit, self.copy("A-1"))
        self.copy("A-2")

        self.assertEqual(self.found(audit), {"missing": ["A-2"]})

    def test_scans_of_another_audit_do_not_count(self) -> None:
        copy = self.copy("A-1")
        make_scan(make_audit(self.tenant, book_category=make_category(self.tenant)), copy)

        self.assertEqual(self.found(make_audit(self.tenant)), {"missing": ["A-1"]})

    def test_withdrawn_lost_and_issued_copies_are_unexpected_once_scanned(self) -> None:
        audit = make_audit(self.tenant)
        statuses = (CopyStatus.ISSUED, CopyStatus.LOST, CopyStatus.WITHDRAWN)
        copies = [self.copy(status.value, status=status) for status in statuses]
        self.assertEqual(self.found(audit), {"on_loan": ["issued"]})

        for copy in copies:
            make_scan(audit, copy)

        self.assertEqual(self.found(audit), {"unexpected": ["issued", "lost", "withdrawn"]})

    def test_campus_audit_expects_neither_shared_nor_other_campuses_copies(self) -> None:
        campus = make_campus(self.tenant)
        own = self.copy("OWN", campus=campus)
        shared = self.copy("SHARED")
        other = self.copy("OTHER", campus=make_campus(self.tenant))
        audit = make_audit(self.tenant, campus=campus)
        self.assertEqual(self.found(audit), {"missing": ["OWN"]})

        for copy in (own, shared, other):
            make_scan(audit, copy)

        self.assertEqual(self.found(audit), {"unexpected": ["OTHER"]})

    def test_category_audit_includes_nested_subcategories(self) -> None:
        science = make_category(self.tenant)
        physics = make_category(self.tenant, parent=science)
        optics = make_category(self.tenant, parent=physics)
        art = make_category(self.tenant)
        copies = [
            self.copy(number, title=make_title(self.tenant, book_category=category))
            for number, category in (
                ("1-SCIENCE", science),
                ("2-PHYSICS", physics),
                ("3-OPTICS", optics),
                ("4-ART", art),
                ("5-NONE", None),
            )
        ]
        audit = make_audit(self.tenant, book_category=science)
        self.assertEqual(self.found(audit), {"missing": ["1-SCIENCE", "2-PHYSICS", "3-OPTICS"]})

        for copy in copies:
            make_scan(audit, copy)

        self.assertEqual(self.found(audit), {"unexpected": ["4-ART", "5-NONE"]})

    def test_pages_follow_the_accession_number(self) -> None:
        audit = make_audit(self.tenant)
        for number in ("A-3", "A-1", "A-2"):
            self.copy(number)

        seen = []
        for page in (1, 2, 3):
            body = self.differences(audit, page=page, page_size=1).json()
            seen.append(body["data"][0]["accession_no"])
            self.assertEqual(body["meta"]["pagination"]["total_count"], 3)
            self.assertEqual(body["meta"]["counts"]["missing"], 3)

        self.assertEqual(seen, ["A-1", "A-2", "A-3"])

    def test_unknown_kind_is_a_field_error(self) -> None:
        self.assert_field_error(self.differences(make_audit(self.tenant), kind="x"), "kind")

    def test_query_count_does_not_grow_with_copies(self) -> None:
        audit = make_audit(self.tenant, book_category=make_category(self.tenant))

        def add_copy() -> None:
            category = make_category(self.tenant, parent=audit.book_category)
            title = make_title(self.tenant, book_category=category)
            make_copy(title, campus=make_campus(self.tenant))

        def queries(rows: int) -> int:
            with CaptureQueriesContext(connection) as captured:
                response = self.differences(audit)
            self.assertEqual(len(response.json()["data"]), rows)
            return len(captured)

        add_copy()
        queries(1)
        one = queries(1)
        for _ in range(3):
            add_copy()

        self.assertEqual(queries(4), one)


class CloseTests(StockAuditTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, UPDATE)
        self.campus = make_campus(self.tenant)
        self.audit = make_audit(self.tenant, campus=self.campus)
        self.gone, self.torn, self.unsure, self.shelved = (
            self.copy(number, campus=self.campus) for number in ("A-1", "A-2", "A-3", "A-4")
        )
        self.on_loan = self.copy("A-5", campus=self.campus, status=CopyStatus.ISSUED)
        self.stray = self.copy("A-6", campus=make_campus(self.tenant))
        make_scan(self.audit, self.shelved)
        make_scan(self.audit, self.stray)

    def test_close_marks_only_missing_copies(self) -> None:
        response = self.close(self.audit, lost=[self.gone], withdrawn=[self.torn])

        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()["data"]
        self.assertEqual((data["status"], data["closed_by_id"]), ("closed", str(self.user.pk)))
        self.assertEqual(
            data["summary"],
            {
                "expected": 5,
                "scanned": 2,
                "missing": 3,
                "unexpected": 1,
                "on_loan": 1,
                "marked_lost": 1,
                "marked_withdrawn": 1,
            },
        )
        for copy, status in (
            (self.gone, "lost"),
            (self.torn, "withdrawn"),
            (self.unsure, "available"),
            (self.shelved, "available"),
            (self.on_loan, "issued"),
            (self.stray, "available"),
        ):
            with self.subTest(copy=copy.accession_no):
                self.assertEqual(self.stored(copy).status, status)
        title = self.stored(self.title)
        self.assertEqual((title.total_copies, title.available_copies), (4, 3))
        with tenant_context(self.tenant.id):
            self.assertFalse(LibraryFine.objects.exists())

    def test_the_audit_and_each_marked_copy_are_audited(self) -> None:
        self.close(self.audit, lost=[self.gone], withdrawn=[self.torn])

        self.assertEqual(len(self.audit_rows(self.audit, "close")), 1)
        for copy, status in ((self.gone, "lost"), (self.torn, "withdrawn")):
            with self.subTest(status=status):
                (row,) = self.audit_rows(copy, "update")
                self.assertEqual(row.actor_id, self.user.pk)
                self.assertEqual(
                    row.after,
                    {
                        "status": status,
                        "previous_status": "available",
                        "stock_audit_id": str(self.audit.pk),
                    },
                )
        self.assertEqual(self.audit_rows(self.unsure, "update"), [])

    def test_a_copy_issued_while_closing_is_in_one_list_only(self) -> None:
        """The copy goes out just after the first statement that compares copies with scans."""
        issued = []

        def issue_after_comparison(execute, sql, params, many, context):
            result = execute(sql, params, many, context)
            compares = '"library_stock_audit_scans"' in sql and 'FROM "book_copies"' in sql
            if compares and not issued:
                issued.append(self.unsure.pk)
                BookCopy.objects.filter(pk=self.unsure.pk).update(status=CopyStatus.ISSUED)
            return result

        with connection.execute_wrapper(issue_after_comparison):
            self.assertEqual(self.close(self.audit).status_code, 200)

        self.assertEqual(issued, [self.unsure.pk])
        findings = self.stored(self.audit).findings
        holding = [kind for kind, ids in findings.items() if str(self.unsure.pk) in ids]
        self.assertEqual(holding, ["missing"])

    def test_a_copy_that_is_not_missing_refuses_the_whole_close(self) -> None:
        unknown = BookCopy(pk=uuid.uuid4())
        for copy, named in (
            (self.shelved, True),
            (self.on_loan, True),
            (self.stray, False),
            (unknown, False),
        ):
            for field, marks in (
                ("mark_lost_ids", {"lost": [self.gone, copy]}),
                ("mark_withdrawn_ids", {"withdrawn": [self.gone, copy]}),
            ):
                with self.subTest(copy=copy.accession_no, field=field):
                    response = self.close(self.audit, **marks)

                    self.assert_field_error(response, field, 422)
                    issue = response.json()["error"]["details"][0]["issue"]
                    self.assertEqual(
                        issue.startswith(f"No longer missing: {copy.accession_no}."), named
                    )
                    if not named:
                        self.assertEqual(issue, "Some of these copies are not part of this audit.")
        self.assertEqual(self.stored(self.audit).status, StockAuditStatus.OPEN)
        self.assertEqual(self.stored(self.gone).status, CopyStatus.AVAILABLE)

    def test_a_long_refusal_names_five_copies(self) -> None:
        scanned = [self.copy(f"B-{n}", campus=self.campus) for n in range(1, 8)]
        for copy in scanned:
            make_scan(self.audit, copy)

        response = self.close(self.audit, lost=scanned)

        issue = response.json()["error"]["details"][0]["issue"]
        self.assertIn("B-1, B-2, B-3, B-4, B-5 and 2 more.", issue)

    def test_a_copy_cannot_be_both_lost_and_withdrawn(self) -> None:
        response = self.close(self.audit, lost=[self.gone], withdrawn=[self.torn, self.gone])

        self.assert_field_error(response, "mark_withdrawn_ids")
        self.assertEqual(self.stored(self.audit).status, StockAuditStatus.OPEN)

    def test_a_repeated_id_is_marked_and_counted_once(self) -> None:
        response = self.close(self.audit, lost=[self.gone, self.gone])

        self.assertEqual(response.json()["data"]["summary"]["marked_lost"], 1)

    def test_number_of_marked_copies_is_limited(self) -> None:
        response = self.close(self.audit, lost=[self.gone] * (MAX_MARKED_COPIES + 1))

        self.assert_field_error(response, "mark_lost_ids")

    def test_nothing_need_be_marked_and_a_second_close_is_a_conflict(self) -> None:
        url = f"{AUDITS}/{self.audit.pk}:close"

        self.assertEqual(self.client.post(url, {}, format="json").status_code, 200)
        self.assertEqual(self.close(self.audit, lost=[self.gone]).status_code, 409)

        self.assertEqual(self.stored(self.gone).status, CopyStatus.AVAILABLE)

    def test_lists_stay_as_they_were_at_close(self) -> None:
        expected = {
            "missing": ["A-1", "A-2", "A-3"],
            "unexpected": ["A-6"],
            "on_loan": ["A-5"],
        }
        self.assertEqual(self.found(self.audit), expected)
        self.close(self.audit, lost=[self.gone])
        with tenant_context(self.tenant.id):
            BookCopy.objects.filter(pk=self.on_loan.pk).update(status=CopyStatus.AVAILABLE)
            BookCopy.objects.filter(pk=self.shelved.pk).update(status=CopyStatus.LOST)
            BookCopy.objects.filter(pk=self.stray.pk).update(campus=self.campus)
        self.copy("A-7", campus=self.campus)

        self.assertEqual(self.found(self.audit), expected)


class StockAuditPermissionTests(StockAuditTestCase):
    def statuses(self, client=None) -> dict[str, int]:
        """What each route answers; the audits are fresh, so only access can refuse one."""
        self.copy("A-1")
        audit = make_audit(self.tenant)
        campus = make_campus(self.tenant)
        reader = client or self.client
        return {
            "list": reader.get(AUDITS).status_code,
            "detail": reader.get(f"{AUDITS}/{audit.pk}").status_code,
            "differences": self.differences(audit, client).status_code,
            "start": self.start(client, campus_id=str(campus.pk)).status_code,
            "scan": self.scan(audit, "A-1", client).status_code,
            "close": self.close(audit, client=client).status_code,
        }

    def test_librarian_does_everything(self) -> None:
        self.assertEqual(
            self.statuses(self.client_as("librarian")),
            {**READS_ALLOWED, "start": 201, "scan": 201, "close": 200},
        )

    def test_principal_only_reads(self) -> None:
        self.assertEqual(
            self.statuses(self.client_as("principal")),
            {**READS_ALLOWED, "start": 403, "scan": 403, "close": 403},
        )

    def test_other_roles_reach_nothing(self) -> None:
        self.assertEqual(set(self.statuses(self.client_as("teacher")).values()), {403})

    def test_students_are_refused_even_with_the_keys(self) -> None:
        grant(self.user, VIEW, CREATE, UPDATE, is_restricted_principal=True)

        self.assertEqual(set(self.statuses().values()), {403})

    def test_each_write_needs_its_own_key(self) -> None:
        self.allow(VIEW, CREATE)
        audit = make_audit(self.tenant)

        self.assertEqual(self.start(campus_id=str(make_campus(self.tenant).pk)).status_code, 201)
        self.assertEqual(self.scan(audit, "A-1").status_code, 403)
        self.assertEqual(self.close(audit).status_code, 403)

    def test_module_off(self) -> None:
        self.allow(VIEW, CREATE, UPDATE)
        disable_feature(self.tenant, "module.library")

        self.assertEqual(set(self.statuses().values()), {403})
        self.assertEqual(self.client.get(AUDITS).json()["error"]["code"], "module_disabled")


class StockAuditCampusScopeTests(StockAuditTestCase):
    """A librarian of one campus audits that campus, and only reads a whole-school audit."""

    def setUp(self) -> None:
        super().setUp()
        self.own_campus = make_campus(self.tenant)
        self.other_campus = make_campus(self.tenant)
        self.own = self.copy("OWN", campus=self.own_campus)
        self.shared = self.copy("SHARED")
        self.foreign = self.copy("FOREIGN", campus=self.other_campus)
        self.own_audit = make_audit(self.tenant, campus=self.own_campus)
        self.other_audit = make_audit(self.tenant, campus=self.other_campus)
        self.school_audit = make_audit(self.tenant)

    def allow_in_own_campus(self, *keys: str) -> None:
        grant(self.user, *keys, scope=RecordScope.CAMPUS, scope_ref=self.own_campus.pk)

    def close_as_admin(self, audit: StockAudit) -> None:
        with tenant_context(self.tenant.id):
            close_audit(
                audit_id=audit.pk,
                mark_lost_ids=[],
                mark_withdrawn_ids=[],
                actor_id=self.user.pk,
            )

    def test_reads_own_and_whole_school_audits_only(self) -> None:
        self.allow_in_own_campus(VIEW, UPDATE)

        rows = self.client.get(AUDITS).json()["data"]

        self.assertEqual(
            {row["id"] for row in rows}, {str(self.own_audit.pk), str(self.school_audit.pk)}
        )
        url = f"{AUDITS}/{self.other_audit.pk}"
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertEqual(self.differences(self.other_audit).status_code, 404)
        self.assertEqual(self.scan(self.other_audit, "OWN").status_code, 404)
        self.assertEqual(self.close(self.other_audit).status_code, 404)

    def test_works_on_the_audit_of_their_own_campus(self) -> None:
        self.allow_in_own_campus(VIEW, UPDATE)

        self.assertEqual(self.scan(self.own_audit, "SHARED").status_code, 201)
        response = self.close(self.own_audit, lost=[self.own])

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"]["summary"]["missing"], 1)
        self.assertEqual(self.stored(self.own).status, CopyStatus.LOST)

    def test_cannot_change_a_whole_school_audit(self) -> None:
        self.allow_in_own_campus(VIEW, UPDATE)

        self.assertEqual(self.scan(self.school_audit, "OWN").status_code, 403)
        self.assertEqual(self.close(self.school_audit, lost=[self.own]).status_code, 403)

        self.assertEqual(self.scan_count(), 0)
        self.assertEqual(self.stored(self.school_audit).status, StockAuditStatus.OPEN)
        self.assertEqual(self.stored(self.own).status, CopyStatus.AVAILABLE)

    def test_a_school_wide_view_role_does_not_widen_a_campus_write_role(self) -> None:
        self.allow(VIEW)
        self.allow_in_own_campus(UPDATE)

        self.assertEqual(self.scan(self.school_audit, "OWN").status_code, 403)
        self.assertEqual(self.scan(self.other_audit, "OWN").status_code, 404)
        self.assert_field_error(self.scan(self.own_audit, "FOREIGN"), "code")

    def test_starts_an_audit_of_their_own_campus_only(self) -> None:
        self.allow_in_own_campus(VIEW, CREATE)
        category_id = str(make_category(self.tenant).pk)

        for campus_id in (str(self.other_campus.pk), None):
            with self.subTest(campus_id=campus_id):
                response = self.start(campus_id=campus_id, book_category_id=category_id)
                self.assert_field_error(response, "campus_id")
        response = self.start(campus_id=str(self.own_campus.pk), book_category_id=category_id)
        self.assertEqual(response.status_code, 201, response.content)

    def test_copy_of_another_campus_reads_as_an_unknown_code(self) -> None:
        self.allow_in_own_campus(VIEW, UPDATE)

        foreign, unknown = self.scan(self.own_audit, "FOREIGN"), self.scan(self.own_audit, "NOPE")

        self.assert_field_error(foreign, "code")
        self.assertEqual(foreign.json()["error"]["details"], unknown.json()["error"]["details"])

    def test_whole_school_result_shows_only_copies_they_may_read(self) -> None:
        self.allow_in_own_campus(VIEW)
        url = f"{AUDITS}/{self.school_audit.pk}"

        for state in ("open", "closed"):
            with self.subTest(state=state):
                if state == "closed":
                    self.close_as_admin(self.school_audit)
                self.assertEqual(self.found(self.school_audit), {"missing": ["OWN", "SHARED"]})
                self.assertIsNone(self.client.get(url).json()["data"]["summary"])

        self.allow(VIEW)
        self.assertEqual(self.client.get(url).json()["data"]["summary"]["missing"], 3)
        self.assertEqual(self.found(self.school_audit), {"missing": ["FOREIGN", "OWN", "SHARED"]})

    def test_barcode_of_another_campus_does_not_fall_through_to_an_own_copy(self) -> None:
        self.copy("X-1", campus=self.own_campus)
        self.copy("FAR", campus=self.other_campus, barcode="X-1")
        self.allow_in_own_campus(VIEW, UPDATE)

        self.assert_field_error(self.scan(self.own_audit, "X-1"), "code")

        self.assertEqual(self.scan_count(), 0)

    def test_summary_of_a_campus_audit_counts_only_copies_they_may_read(self) -> None:
        make_scan(self.own_audit, self.foreign)
        make_scan(self.own_audit, self.shared)
        self.close_as_admin(self.own_audit)
        self.allow_in_own_campus(VIEW)
        detail = self.client.get(f"{AUDITS}/{self.own_audit.pk}").json()["data"]
        rows = self.client.get(AUDITS, {"status": "closed"}).json()["data"]

        self.assertEqual(self.found(self.own_audit), {"missing": ["OWN"]})
        for summary in (detail["summary"], rows[0]["summary"]):
            self.assertEqual(
                summary,
                {
                    "expected": 1,
                    "scanned": 1,
                    "missing": 1,
                    "unexpected": 0,
                    "on_loan": 0,
                    "marked_lost": 0,
                    "marked_withdrawn": 0,
                },
            )

        self.allow(VIEW)
        response = self.client.get(f"{AUDITS}/{self.own_audit.pk}")
        summary = response.json()["data"]["summary"]
        self.assertEqual((summary["scanned"], summary["unexpected"]), (2, 1))

    def test_audit_trail_of_a_close_keeps_the_whole_result(self) -> None:
        make_scan(self.own_audit, self.foreign)
        self.allow_in_own_campus(VIEW, UPDATE)

        response = self.close(self.own_audit)

        self.assertEqual(response.json()["data"]["summary"]["unexpected"], 0)
        (row,) = self.audit_rows(self.own_audit, "close")
        self.assertEqual(row.after["summary"]["unexpected"], 1)

    def test_list_query_count_does_not_grow_with_closed_audits(self) -> None:
        self.allow_in_own_campus(VIEW)

        def add_closed_audit() -> None:
            category = make_category(self.tenant)
            audit = make_audit(self.tenant, campus=self.own_campus, book_category=category)
            make_scan(audit, self.foreign)
            self.close_as_admin(audit)

        def queries(rows: int) -> int:
            with CaptureQueriesContext(connection) as captured:
                response = self.client.get(AUDITS, {"status": "closed"})
            self.assertEqual(len(response.json()["data"]), rows)
            return len(captured)

        add_closed_audit()
        queries(1)
        one = queries(1)
        for _ in range(3):
            add_closed_audit()

        self.assertEqual(queries(4), one)
