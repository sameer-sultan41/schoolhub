"""`POST /book-titles:import` and the job behind it."""

from __future__ import annotations

import csv
import io
from decimal import Decimal
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.library import tasks
from apps.library.models import BookCopy, BookTitle, CopyCondition, CopyStatus
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    configure_library,
    disable_feature,
    grant,
    make_campus,
    make_category,
    make_copy,
    make_title,
)
from apps.library.titles.services import import_titles, merge_titles
from apps.library.titles.services.import_titles import MAX_COPIES_PER_ROW
from core.api.exceptions import DomainRuleViolation
from core.audit.models import AuditLog
from core.jobs.models import BackgroundJob, JobStatus
from core.jobs.tests.base import assert_sent_on_commit
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_context

IMPORT = "/api/v1/book-titles:import"
IMPORT_KEY = "library.book.import"
ISBN_13 = "9780306406157"


def csv_file(*rows: dict[str, object], columns: tuple[str, ...] = ()) -> SimpleUploadedFile:
    """A CSV of `rows`, with `title` and `authors` filled in where a row leaves them out."""
    filled = [{"title": "Physics", "authors": "R. Khan", **row} for row in rows]
    header = columns or tuple(dict.fromkeys(name for row in filled for name in row))
    text = io.StringIO()
    writer = csv.DictWriter(text, fieldnames=header, extrasaction="ignore")
    writer.writeheader()
    writer.writerows(filled)
    return SimpleUploadedFile("books.csv", text.getvalue().encode(), content_type="text/csv")


class ImportTestCase(LibraryAPITestCase):
    def send(self, upload: SimpleUploadedFile):
        return self.client.post(IMPORT, {"file": upload}, format="multipart")

    def run_import(self, *rows: dict[str, object], columns: tuple[str, ...] = ()) -> BackgroundJob:
        return self.finished_job(lambda: self.send(csv_file(*rows, columns=columns)))

    def outcome(self, *rows: dict[str, object]) -> dict:
        job = self.run_import(*rows)
        self.assertEqual(job.status, JobStatus.SUCCEEDED, job.error)
        return job.result

    def refused(self, *rows: dict[str, object]) -> list[tuple[str, str]]:
        """The (row, field) of each reported error; row 2 is the first under the header."""
        return [(error["row"], error["field"]) for error in self.outcome(*rows)["errors"]]

    def titles(self) -> list[BookTitle]:
        with tenant_context(self.tenant.id):
            return list(BookTitle.objects.alive().order_by("title"))

    def copies(self) -> list[BookCopy]:
        with tenant_context(self.tenant.id):
            return list(
                BookCopy.objects.alive()
                .select_related("book_title", "campus")
                .order_by("accession_no")
            )


class ImportRowTests(ImportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(IMPORT_KEY)

    def test_import_reports_errors_per_row_and_keeps_valid_rows(self) -> None:
        result = self.outcome(
            {"title": "Kept first", "copies": "2"},
            {"title": "No authors", "authors": " "},
            {"title": "Bad ISBN", "isbn": "9780306406158"},
            {"title": "Bad year", "publication_year": "3000"},
            {"title": "Unknown category", "category": "Poetry"},
            {"title": "Unknown campus", "campus_code": "NOWHERE"},
            {"title": "Bad price", "purchase_price": "-1"},
            {"title": "Bad condition", "condition": "chewed"},
            {"title": "T" * 256},
            {"title": "Kept last"},
        )

        self.assertEqual(
            [(error["row"], error["field"]) for error in result["errors"]],
            [
                ("3", "authors"),
                ("4", "isbn"),
                ("5", "publication_year"),
                ("6", "category"),
                ("7", "campus_code"),
                ("8", "purchase_price"),
                ("9", "condition"),
                ("10", "title"),
            ],
        )
        self.assertTrue(all(error["issue"] for error in result["errors"]))
        self.assertEqual(
            {key: result[key] for key in ("total", "succeeded", "skipped", "failed")},
            {"total": 10, "succeeded": 2, "skipped": 0, "failed": 8},
        )
        self.assertEqual([title.title for title in self.titles()], ["Kept first", "Kept last"])
        self.assertEqual(len(self.copies()), 3)

    def test_every_column_is_stored(self) -> None:
        campus = make_campus(self.tenant)
        category = make_category(self.tenant, name="Science  Fiction")

        self.outcome(
            {
                # cspell:disable-next-line
                "title": "طبیعیات",
                "authors": "R. Khan, S. Ali",
                "subtitle": "Part 1",
                "isbn": "978-0-306-40615-7",
                "publisher": "Oxford",
                "edition": "2nd",
                "publication_year": "2020",
                "language": "Urdu",
                "description": "For grade 9 📚",
                "category": " science fiction ",
                "accession_no": "OLD  17",
                "barcode": "BC-17",
                "campus_code": campus.code,
                "shelf_location": "B-4",
                "purchase_date": "2025-03-01",
                "purchase_price": "450.50",
                "condition": "Fair",
            }
        )

        (title,), (copy,) = self.titles(), self.copies()
        self.assertEqual(
            (title.title, title.authors, title.subtitle, title.isbn, title.publisher),
            # cspell:disable-next-line
            ("طبیعیات", "R. Khan, S. Ali", "Part 1", ISBN_13, "Oxford"),
        )
        self.assertEqual(
            (title.edition, title.publication_year, title.language, title.description),
            ("2nd", 2020, "Urdu", "For grade 9 📚"),
        )
        self.assertEqual(title.book_category_id, category.pk)
        self.assertEqual((title.total_copies, title.available_copies), (1, 1))
        self.assertEqual((title.created_by, copy.created_by), (self.user.pk, self.user.pk))
        self.assertEqual((copy.book_title_id, copy.campus_id), (title.pk, campus.pk))
        self.assertEqual(
            (copy.accession_no, copy.barcode, copy.shelf_location),
            ("OLD 17", "BC-17", "B-4"),
        )
        self.assertEqual(copy.purchase_date.isoformat(), "2025-03-01")
        self.assertEqual(copy.purchase_price, Decimal("450.50"))
        self.assertEqual((copy.condition, copy.status), (CopyCondition.FAIR, CopyStatus.AVAILABLE))

    def test_reimport_of_same_file_adds_no_copies(self) -> None:
        rows = (
            {"title": "By ISBN", "isbn": ISBN_13, "copies": "2"},
            {"title": "By name", "edition": "1st"},
            {"title": "By number", "accession_no": "OLD-1"},
        )
        self.assertEqual(self.outcome(*rows)["succeeded"], 3)
        before = [copy.pk for copy in self.copies()]

        again = self.outcome(*rows)

        self.assertEqual((again["succeeded"], again["skipped"], again["failed"]), (0, 3, 0))
        self.assertEqual(again["errors"], [])
        self.assertEqual(
            [(row["row"], row["field"]) for row in again["skipped_rows"]],
            [("2", "title"), ("3", "title"), ("4", "accession_no")],
        )
        self.assertEqual(len(before), 4)
        self.assertEqual([copy.pk for copy in self.copies()], before)
        self.assertEqual(len(self.titles()), 3)

    def test_matched_title_gains_the_numbered_copy_and_is_not_edited(self) -> None:
        title = make_title(self.tenant, title="Physics", authors="R. Khan", isbn=ISBN_13)

        result = self.outcome(
            {"title": "Other name", "isbn": ISBN_13, "publisher": "New", "accession_no": "OLD-1"}
        )

        self.assertEqual(result["succeeded"], 1)
        (stored,) = self.titles()
        self.assertEqual((stored.pk, stored.title, stored.publisher), (title.pk, "Physics", ""))
        self.assertEqual([copy.book_title_id for copy in self.copies()], [title.pk])

    def test_repeated_title_with_two_numbers_is_one_title_with_two_copies(self) -> None:
        self.outcome(
            {"title": "Physics", "edition": "2nd", "accession_no": "OLD-1"},
            {"title": "PHYSICS", "authors": "r. khan", "edition": "2ND", "accession_no": "OLD-2"},
            {"title": "Physics", "edition": "3rd", "accession_no": "OLD-3"},
        )

        self.assertEqual(
            [(title.edition, title.total_copies) for title in self.titles_by_edition()],
            [("2nd", 2), ("3rd", 1)],
        )

    def titles_by_edition(self) -> list[BookTitle]:
        return sorted(self.titles(), key=lambda title: title.edition)

    def test_number_twice_in_one_file_skips_the_second_row(self) -> None:
        result = self.outcome(
            {"title": "First", "accession_no": "OLD-1"},
            {"title": "Second", "accession_no": "old-1"},
        )

        self.assertEqual(
            [(row["row"], row["field"]) for row in result["skipped_rows"]],
            [("3", "accession_no")],
        )
        self.assertEqual([title.title for title in self.titles()], ["First"])

    def test_generated_number_is_never_one_typed_anywhere_in_the_file(self) -> None:
        configure_library(self.tenant, accession_pattern="ACC {seq:03d}")

        result = self.outcome(
            {"title": "New book", "copies": "2"},
            {"title": "Old book", "accession_no": " acc  001 "},
            {"title": "Refused", "accession_no": "ACC 002", "isbn": "9780306406158"},
            {"title": "Typed twice", "accession_no": "ACC 001"},
        )

        self.assertEqual(
            [(error["row"], error["field"]) for error in result["errors"]], [("4", "isbn")]
        )
        self.assertEqual(
            [(row["row"], row["field"]) for row in result["skipped_rows"]],
            [("5", "accession_no")],
        )
        self.assertEqual(
            {(copy.book_title.title, copy.accession_no) for copy in self.copies()},
            {("New book", "ACC 003"), ("New book", "ACC 004"), ("Old book", "acc 001")},
        )

    def test_number_of_a_deleted_copy_is_not_used_again(self) -> None:
        copy = make_copy(make_title(self.tenant), accession_no="OLD-1")
        with tenant_context(self.tenant.id):
            BookCopy.objects.filter(pk=copy.pk).update(deleted_at=timezone.now())

        result = self.outcome({"title": "Second", "accession_no": "OLD-1"})

        self.assertEqual((result["skipped"], result["failed"]), (1, 0))

    def test_refused_copy_leaves_no_title_behind(self) -> None:
        make_copy(make_title(self.tenant, title="Held"), barcode="BC-1")

        self.assertEqual(self.refused({"title": "New", "barcode": "bc-1"}), [("2", "barcode")])

        self.assertEqual([title.title for title in self.titles()], ["Held"])

    def test_copies_are_limited_and_exclude_a_number_or_barcode(self) -> None:
        refused = self.refused(
            {"title": "A", "copies": "0"},
            {"title": "B", "copies": str(MAX_COPIES_PER_ROW + 1)},
            {"title": "C", "copies": "2", "accession_no": "OLD-1"},
            {"title": "D", "copies": "2", "barcode": "BC-1"},
            {"title": "E", "copies": "1", "accession_no": "OLD-2", "barcode": "BC-2"},
        )

        self.assertEqual(
            refused, [("2", "copies"), ("3", "copies"), ("4", "accession_no"), ("5", "barcode")]
        )
        self.assertEqual([copy.accession_no for copy in self.copies()], ["OLD-2"])

    def test_neutralised_cells_are_stored_as_they_were_typed(self) -> None:
        self.outcome({"title": "'=1+1", "authors": "'tis A. Author", "accession_no": "'-5"})

        (title,), (copy,) = self.titles(), self.copies()
        self.assertEqual((title.title, title.authors), ("=1+1", "'tis A. Author"))
        self.assertEqual(copy.accession_no, "-5")

    def test_business_rule_refusal_fails_its_own_row_only(self) -> None:
        refusals = [DomainRuleViolation({"status": "No."}), DomainRuleViolation("No.")]
        with mock.patch.object(
            import_titles,
            "create_copy",
            wraps=import_titles.create_copy,
            side_effect=[*refusals, mock.DEFAULT],
        ):
            refused = self.refused({"title": "A"}, {"title": "B"}, {"title": "Kept"})

        self.assertEqual(refused, [("2", "status"), ("3", "non_field")])
        self.assertEqual([title.title for title in self.titles()], ["Kept"])

    def test_file_asking_for_too_many_copies_saves_nothing(self) -> None:
        with mock.patch.object(import_titles, "MAX_COPIES_PER_FILE", 3):
            refused = self.run_import({"title": "A", "copies": "3"}, {"title": "B"})
            self.assertEqual(self.titles(), [])
            allowed = self.run_import(
                {"title": "A", "copies": "2"}, {"title": "B"}, {"title": "C", "copies": "x"}
            )

        self.assertEqual(refused.status, JobStatus.FAILED)
        self.assertIn("asks for 4 copies", refused.error)
        self.assertEqual((allowed.result["succeeded"], allowed.result["failed"]), (2, 1))

    def test_category_name_under_two_parents_is_refused(self) -> None:
        for name in ("Science", "History"):
            parent = make_category(self.tenant, name=name)
            make_category(self.tenant, name="General", parent=parent)

        self.assertEqual(self.refused({"category": "General"}), [("2", "category")])
        self.assertEqual(self.titles(), [])

    def test_new_copy_of_a_known_title_still_has_its_category_and_campus_checked(self) -> None:
        make_title(self.tenant, title="Physics", authors="R. Khan")

        refused = self.refused(
            {"category": "Poetry", "accession_no": "OLD-1"},
            {"campus_code": "NOWHERE", "accession_no": "OLD-2"},
        )

        self.assertEqual(refused, [("2", "category"), ("3", "campus_code")])
        self.assertEqual(self.copies(), [])

    def test_title_lookups_use_the_index_under_row_level_security(self) -> None:
        with tenant_context(self.tenant.id):
            target = make_title(self.tenant, title="Kept")
            merged = {"merged_into": target, "deleted_at": timezone.now()}
            BookTitle.objects.bulk_create(
                BookTitle(
                    tenant=self.tenant,
                    title=f"Book {number}",
                    authors="A. Author",
                    **(merged if number % 2 else {}),
                )
                for number in range(400)
            )
            with CaptureQueriesContext(connection) as captured:
                import_titles._existing_title({"title": "Nowhere", "authors": "A. Author"})
            with connection.cursor() as cursor:
                cursor.execute("ANALYZE book_titles")
                cursor.execute("SET LOCAL enable_seqscan = off")
                plans = []
                for query in captured.captured_queries:
                    cursor.execute(f"EXPLAIN {query['sql']}")
                    plans.append("\n".join(line for (line,) in cursor.fetchall()))

        self.assertEqual(len(plans), 2)  # the live title, then a merged one
        for plan in plans:
            self.assertRegex(plan, r"Index Cond: .*title_upper")

    def test_unprintable_text_fails_its_own_row_only(self) -> None:
        refused = self.refused(
            {"title": "A", "campus_code": "MA\x00IN"},
            {"title": "B\x00"},
            {"title": "C", "condition": "go\x00od"},
            {"title": "Kept"},
        )

        self.assertEqual(refused, [("2", "campus_code"), ("3", "title"), ("4", "condition")])
        self.assertEqual([title.title for title in self.titles()], ["Kept"])

    def test_campuses_and_categories_are_read_once_per_file(self) -> None:
        campus = make_campus(self.tenant)
        make_category(self.tenant, name="Science")
        shared = {"campus_code": campus.code, "category": "Science"}

        with CaptureQueriesContext(connection) as captured:
            self.outcome(*({"title": f"Title {number}", **shared} for number in range(3)))

        for table in ("campuses", "book_categories"):
            reads = [
                query["sql"]
                for query in captured
                if f'FROM "{table}"' in query["sql"] and "FOR UPDATE" not in query["sql"]
            ]
            with self.subTest(table=table):
                self.assertEqual(len(reads), 1, reads)


class ImportAfterMergeTests(ImportTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(IMPORT_KEY)

    def merge(self, source: str, *, into: str) -> None:
        """Merge the live title named `source` into the one named `into`."""
        ids = {title.title: title.pk for title in self.titles()}
        with tenant_context(self.tenant.id):
            merge_titles(target_id=ids[into], source_id=ids[source], actor_id=self.user.pk)

    def assert_reimport_adds_nothing(self, *rows: dict[str, object], fields: list[str]) -> None:
        """Import `rows` again: each is skipped on its field in `fields`, and nothing is added."""
        titles, copies = self.titles(), self.copies()

        again = self.outcome(*rows)

        self.assertEqual((again["succeeded"], again["failed"]), (0, 0), again["errors"])
        self.assertEqual([row["field"] for row in again["skipped_rows"]], fields)
        self.assertEqual(self.titles(), titles)
        self.assertEqual(self.copies(), copies)

    def test_reimport_after_merges_skips_every_row(self) -> None:
        rows = (
            {"title": "Physics", "copies": "2"},
            {"title": "Physics (dup)", "copies": "3"},
            {"title": "Physics (old)", "accession_no": "OLD-1"},
        )
        self.outcome(*rows)
        self.merge("Physics (dup)", into="Physics")
        self.merge("Physics (old)", into="Physics")
        self.assertEqual([title.total_copies for title in self.titles()], [6])

        self.assert_reimport_adds_nothing(*rows, fields=["title", "title", "accession_no"])

    def test_reimport_finds_a_merged_title_by_its_isbn(self) -> None:
        self.outcome({"title": "Physics"}, {"title": "Physics (dup)", "isbn": ISBN_13})
        self.merge("Physics (dup)", into="Physics")

        self.assert_reimport_adds_nothing({"title": "Retyped", "isbn": ISBN_13}, fields=["title"])

    def test_reimport_after_a_chain_of_merges_skips_every_row(self) -> None:
        rows = ({"title": "First"}, {"title": "Second", "isbn": ISBN_13}, {"title": "Third"})
        self.outcome(*rows)
        self.merge("First", into="Second")
        self.merge("Second", into="Third")

        self.assert_reimport_adds_nothing(*rows, fields=["title", "title", "title"])

    def test_row_is_new_when_the_merge_target_was_deleted(self) -> None:
        source = make_title(self.tenant, title="Source", authors="R. Khan", edition="")
        target = make_title(self.tenant, title="Target")
        self.merge("Source", into="Target")
        with tenant_context(self.tenant.id):
            BookTitle.objects.filter(pk=target.pk).update(deleted_at=timezone.now())

        result = self.outcome({"title": "Source"})

        self.assertEqual((result["succeeded"], result["skipped"]), (1, 0))
        (title,), (copy,) = self.titles(), self.copies()
        self.assertNotIn(title.pk, (source.pk, target.pk))
        self.assertEqual((title.title, copy.book_title_id), ("Source", title.pk))

    def test_new_number_on_a_merged_title_goes_to_its_target(self) -> None:
        make_title(self.tenant, title="Source", authors="R. Khan", edition="")
        target = make_title(self.tenant, title="Target")
        self.merge("Source", into="Target")

        self.outcome({"title": "Source", "accession_no": "OLD-1"})

        self.assertEqual([title.title for title in self.titles()], ["Target"])
        self.assertEqual([copy.book_title_id for copy in self.copies()], [target.pk])

    def test_live_title_is_matched_before_a_merged_one(self) -> None:
        make_title(self.tenant, title="Source", authors="R. Khan", edition="")
        make_title(self.tenant, title="Target")
        self.merge("Source", into="Target")
        live = make_title(self.tenant, title="Source", authors="R. Khan", edition="")

        self.outcome({"title": "Source", "accession_no": "OLD-1"})

        self.assertEqual([copy.book_title_id for copy in self.copies()], [live.pk])


class ImportScopeTests(ImportTestCase):
    def test_campus_scoped_importer_adds_to_own_campus_and_shared_only(self) -> None:
        here, there = make_campus(self.tenant), make_campus(self.tenant)
        grant(self.user, IMPORT_KEY, scope=RecordScope.CAMPUS, scope_ref=here.pk)

        refused = self.refused(
            {"title": "Here", "campus_code": here.code},
            {"title": "There", "campus_code": there.code},
            {"title": "Shared"},
        )

        self.assertEqual(refused, [("3", "campus_code")])
        self.assertEqual({copy.campus_id for copy in self.copies()}, {here.pk, None})
        self.assertEqual([title.title for title in self.titles()], ["Here", "Shared"])


class ImportRequestTests(ImportTestCase):
    def test_import_needs_its_own_key(self) -> None:
        self.allow("library.book.view", "library.book.create", "library.book.export")

        self.assertEqual(self.send(csv_file({})).status_code, 403)
        self.assertEqual(self.job_count(), 0)

        self.allow(IMPORT_KEY)
        self.assertEqual(self.send(csv_file({})).status_code, 202)

    def test_default_roles(self) -> None:
        for role, status in (("librarian", 202), ("it_admin", 202), ("teacher", 403)):
            with self.subTest(role=role):
                response = self.client_as(role).post(
                    IMPORT, {"file": csv_file({})}, format="multipart"
                )
                self.assertEqual(response.status_code, status)

    def test_module_off(self) -> None:
        self.allow(IMPORT_KEY)
        disable_feature(self.tenant, "module.library")

        response = self.send(csv_file({}))

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "module_disabled")

    def test_missing_and_oversized_files_queue_nothing(self) -> None:
        self.allow(IMPORT_KEY)

        missing = self.client.post(IMPORT, {}, format="multipart")
        with mock.patch("core.imports.tabular.MAX_IMPORT_FILE_BYTES", 10):
            oversized = self.send(csv_file({}))

        self.assertEqual((missing.status_code, oversized.status_code), (400, 422))
        for response in (missing, oversized):
            self.assertEqual(self.field_errors(response), {"file"})
        self.assertEqual(self.job_count(), 0)

    def test_missing_required_column_fails_the_job_and_names_it(self) -> None:
        self.allow(IMPORT_KEY)

        job = self.run_import({}, columns=("title",))

        self.assertEqual(job.status, JobStatus.FAILED)
        self.assertIn("authors", job.error)
        self.assertEqual(self.titles(), [])

    def test_unexpected_failure_shows_a_fixed_message(self) -> None:
        self.allow(IMPORT_KEY)

        with (
            mock.patch.object(tasks, "import_title_row", side_effect=RuntimeError("secret")),
            self.assertLogs("apps.library.tasks", level="ERROR"),
        ):
            job = self.run_import({})

        self.assertEqual((job.status, job.error), (JobStatus.FAILED, tasks.IMPORT_FAILED))

    def test_job_is_sent_after_commit_and_audited(self) -> None:
        self.allow(IMPORT_KEY)

        job = assert_sent_on_commit(
            self,
            tasks.import_titles_task,
            lambda: self.send(csv_file({})),
            tenant_id=self.tenant.pk,
            actor_id=self.user.pk,
        )

        with tenant_context(self.tenant.id):
            audit = AuditLog.objects.get(resource_id=job.pk)
        self.assertEqual((audit.action, audit.after), ("import", {"filename": "books.csv"}))
