"""Two transactions writing one catalogue at the same moment (L30, L52).

`TransactionTestCase`: one transaction stays open on this connection while a second one runs on
another thread, and `pg_locks` shows when the second is waiting.
"""

from __future__ import annotations

import datetime
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from decimal import Decimal
from unittest import mock

from django.db import connections
from django.test import TransactionTestCase
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from apps.fees_finance.models import Fine
from apps.library import tasks
from apps.library.categories.services import update_category
from apps.library.circulation.services import issue_copy, return_copy
from apps.library.copies.services import create_copy, set_copy_status
from apps.library.fines.services import OverdueFineSync, post_fine, sync_overdue_fines, waive_fine
from apps.library.members.services import (
    create_member,
    suspend_member_for_student,
    update_member,
)
from apps.library.models import (
    BookCategory,
    BookCopy,
    BookIssue,
    BookTitle,
    CopyStatus,
    LibraryFine,
    LibraryFineStatus,
    LibraryFineType,
    LibraryMember,
    LoanStatus,
    MemberStatus,
    MemberType,
    StockAudit,
    StockAuditScan,
    StockAuditStatus,
)
from apps.library.stock_audits import services as stock_audit_services
from apps.library.stock_audits.services import close_audit, scan_copy
from apps.library.tests.factories import (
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
)
from apps.library.titles.services import (
    assert_title_has_no_copies,
    create_title,
    merge_titles,
)
from apps.library.titles.services.import_titles import (
    RowOutcome,
    import_title_row,
    load_import_context,
)
from apps.staff_management.models import EmploymentStatus, Staff
from apps.staff_management.staff.services.exit import exit_staff
from apps.student_management.models import Student, StudentStatus
from apps.student_management.services import withdraw_student
from core.api.exceptions import Conflict, DomainRuleViolation
from core.audit.models import AuditLog
from core.imports.tabular import ROW_NUMBER_KEY
from core.tenancy.context import tenant_atomic
from core.tenancy.tests.concurrency import LOCK_WAIT_SECONDS, RaceMixin


class CatalogueConcurrencyTests(RaceMixin, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            self.title = make_title(self.tenant)

    def assert_field_refused(self, outcome: object, field: str) -> None:
        self.assertIsInstance(outcome, ValidationError)
        self.assertEqual(set(outcome.detail), {field})

    def add_copy(self, title: BookTitle | None = None, **fields) -> BookCopy:
        return create_copy(book_title=title or self.title, tenant=self.tenant, **fields)

    def join(self, student: Student) -> Callable[[], object]:
        return lambda: create_member(
            member_type=MemberType.STUDENT, student=student, actor_id=self.user.pk
        )

    def test_concurrent_memberships_of_one_student_are_a_field_error(self) -> None:
        with tenant_atomic(self.tenant.id):
            student = make_student(self.tenant)

        self.assert_field_refused(self.race(self.join(student), self.join(student)), "student_id")

    def test_membership_waits_for_a_withdrawal_and_is_refused(self) -> None:
        with tenant_atomic(self.tenant.id):
            student = make_student(self.tenant)

        def withdraw() -> None:
            Student.objects.filter(pk=student.pk).update(status=StudentStatus.WITHDRAWN)

        outcome = self.race(withdraw, self.join(student))

        self.assertIsInstance(outcome, DomainRuleViolation)

    def test_suspension_waits_for_a_membership_being_created(self) -> None:
        with tenant_atomic(self.tenant.id):
            student = make_student(self.tenant)

        self.race(
            self.join(student),
            lambda: suspend_member_for_student(student_id=student.pk, actor_id=self.user.pk),
        )

        with tenant_atomic(self.tenant.id):
            stored = LibraryMember.objects.get(student_id=student.pk)
        self.assertEqual(stored.status, MemberStatus.SUSPENDED)

    def suspension_race(self, second: Callable[[LibraryMember], object]) -> tuple[object, ...]:
        """Run `second` on a member read as active while its suspension is still uncommitted."""
        with tenant_atomic(self.tenant.id):
            member = make_member(self.tenant)
            stale = LibraryMember.objects.get(pk=member.pk)

        outcome = self.race(
            lambda: suspend_member_for_student(student_id=member.student_id, actor_id=self.user.pk),
            lambda: second(stale),
        )
        with tenant_atomic(self.tenant.id):
            stored = LibraryMember.objects.get(pk=member.pk)
            audits = AuditLog.objects.filter(resource_id=member.pk)
            return outcome, stored, [audit.after["status"] for audit in audits]

    def test_status_change_over_a_concurrent_suspension_is_a_conflict(self) -> None:
        client = APIClient()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.library")
            grant(self.user, "library.member.view", "library.member.update")
            authenticate(client, self.user)

        response, stored, audited = self.suspension_race(
            lambda member: client.patch(
                f"/api/v1/library-members/{member.pk}", {"status": "active"}, format="json"
            )
        )

        self.assertEqual(response.status_code, 409, response.content)
        self.assertEqual(stored.status, MemberStatus.SUSPENDED)
        self.assertEqual(audited, ["suspended"])

    def test_limit_change_over_a_concurrent_suspension_reports_it(self) -> None:
        outcome, stored, _ = self.suspension_race(lambda member: update_member(member, max_books=7))

        self.assertIsInstance(outcome, LibraryMember)
        self.assertEqual(outcome.status, MemberStatus.SUSPENDED)
        self.assertEqual((stored.status, stored.max_books), (MemberStatus.SUSPENDED, 7))

    def test_concurrent_duplicates_are_field_errors(self) -> None:
        with tenant_atomic(self.tenant.id):
            other = make_title(self.tenant)

        isbn = {"tenant": self.tenant, "title": "T", "authors": "A", "isbn": "0306406152"}
        self.assert_field_refused(
            self.race(lambda: create_title(**isbn), lambda: create_title(**isbn)), "isbn"
        )
        self.assert_field_refused(
            self.race(
                lambda: self.add_copy(accession_no="OLD 17"),
                lambda: self.add_copy(other, accession_no="old 17"),
            ),
            "accession_no",
        )
        self.assert_field_refused(
            self.race(
                lambda: self.add_copy(accession_no="X1", barcode="BC"),
                lambda: self.add_copy(other, accession_no="X2", barcode="bc"),
            ),
            "barcode",
        )

    def test_generated_number_typed_by_a_concurrent_request_is_replaced(self) -> None:
        with tenant_atomic(self.tenant.id):
            other = make_title(self.tenant)

        copy = self.race(
            lambda: self.add_copy(accession_no="ACC-000001"),
            lambda: self.add_copy(other),
        )

        self.assertIsInstance(copy, BookCopy)
        self.assertEqual(copy.accession_no, "ACC-000002")

    def test_concurrent_status_changes_are_both_counted(self) -> None:
        with tenant_atomic(self.tenant.id):
            copies = [make_copy(self.title) for _ in range(3)]

        def lose(copy: BookCopy) -> Callable[[], object]:
            return lambda: set_copy_status(copy=copy, status=CopyStatus.LOST, actor_id=self.user.pk)

        self.race(lose(copies[0]), lose(copies[1]))

        with tenant_atomic(self.tenant.id):
            title = BookTitle.objects.get(pk=self.title.pk)
        self.assertEqual((title.total_copies, title.available_copies), (1, 1))

    def test_title_delete_waits_for_a_copy_being_added(self) -> None:
        outcome = self.race(self.add_copy, lambda: assert_title_has_no_copies(self.title))

        self.assertIsInstance(outcome, Conflict)

    def test_overlapping_imports_of_one_row_add_it_once(self) -> None:
        row = {ROW_NUMBER_KEY: "2", "title": "Physics", "authors": "R. Khan", "copies": "2"}
        with tenant_atomic(self.tenant.id):
            grant(self.user, "library.book.import")
        context = load_import_context([row], tenant_id=self.tenant.pk, actor_id=self.user.pk)

        def import_row() -> RowOutcome:
            return import_title_row(row=row, context=context)

        outcome = self.race(import_row, import_row)

        self.assertIsInstance(outcome, RowOutcome)
        self.assertIsNone(outcome.error)
        self.assertEqual((outcome.skipped["row"], outcome.skipped["field"]), ("2", "title"))
        with tenant_atomic(self.tenant.id):
            title = BookTitle.objects.get(title="Physics")
            self.assertEqual(BookCopy.objects.filter(book_title=title).count(), 2)

    def test_import_replacing_a_taken_number_still_avoids_the_files_own(self) -> None:
        rows = [
            {ROW_NUMBER_KEY: "2", "title": "New", "authors": "R. Khan"},
            {ROW_NUMBER_KEY: "3", "title": "Old", "accession_no": "acc-000002"},
        ]
        with tenant_atomic(self.tenant.id):
            grant(self.user, "library.book.import")
        context = load_import_context(rows, tenant_id=self.tenant.pk, actor_id=self.user.pk)

        outcome = self.race(
            lambda: self.add_copy(accession_no="ACC-000001"),
            lambda: import_title_row(row=rows[0], context=context),
        )

        self.assertEqual(outcome, RowOutcome())
        with tenant_atomic(self.tenant.id):
            copy = BookCopy.objects.get(book_title__title="New")
        self.assertEqual(copy.accession_no, "ACC-000003")

    def merge_away(self, target: BookTitle) -> Callable[[], object]:
        return lambda: merge_titles(
            target_id=target.pk, source_id=self.title.pk, actor_id=self.user.pk
        )

    def test_merge_waits_for_a_copy_being_added_and_leaves_the_title(self) -> None:
        with tenant_atomic(self.tenant.id):
            target = make_title(self.tenant)

        outcome = self.race(self.add_copy, self.merge_away(target))

        self.assertIsInstance(outcome, Conflict)
        with tenant_atomic(self.tenant.id):
            source = BookTitle.objects.get(pk=self.title.pk)
            holders = set(BookCopy.objects.values_list("book_title_id", flat=True))
        self.assertIsNone(source.deleted_at)
        self.assertEqual((source.total_copies, holders), (1, {self.title.pk}))

    def test_copy_added_during_a_merge_is_refused(self) -> None:
        with tenant_atomic(self.tenant.id):
            target = make_title(self.tenant)

        self.assert_field_refused(
            self.race(self.merge_away(target), self.add_copy), "book_title_id"
        )

    def test_two_moves_cannot_form_a_cycle(self) -> None:
        with tenant_atomic(self.tenant.id):
            one = make_category(self.tenant)
            two = make_category(self.tenant)

        def move(category: BookCategory, parent: BookCategory) -> Callable[[], object]:
            return lambda: update_category(category, parent=parent)

        self.assert_field_refused(self.race(move(one, two), move(two, one)), "parent_id")

    def issue(self, copy: BookCopy, member: LibraryMember) -> Callable[[], object]:
        return lambda: issue_copy(
            copy_id=copy.pk,
            member_id=member.pk,
            due_on=None,
            override_reason="",
            actor_id=self.user.pk,
        )

    def loan_count(self) -> int:
        with tenant_atomic(self.tenant.id):
            return BookIssue.objects.count()

    def exit(self, staff: Staff) -> Callable[[], object]:
        return lambda: exit_staff(
            staff=staff,
            exit_date=datetime.date(2026, 6, 30),
            exit_reason="Relocating",
            actor_id=self.user.pk,
        )

    def withdraw(self, student: Student) -> Callable[[], object]:
        return lambda: withdraw_student(
            student=student,
            reason="Relocating",
            effective_date=datetime.date(2026, 6, 1),
            actor_id=self.user.pk,
        )

    def staff_borrower(self) -> tuple[Staff, LibraryMember, BookCopy]:
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.library")
            staff = make_staff(self.tenant)
            return staff, make_member(self.tenant, user_id=staff.user_id), make_copy(self.title)

    def student_borrower(self) -> tuple[Student, LibraryMember, BookCopy]:
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.library")
            student = make_student(self.tenant)
            return student, make_member(self.tenant, student=student), make_copy(self.title)

    def test_issue_during_staff_exit_is_refused(self) -> None:
        staff, member, copy = self.staff_borrower()

        outcome = self.race(self.exit(staff), self.issue(copy, member))

        self.assertIsInstance(outcome, DomainRuleViolation)
        # The person's refusal; the suspended member would be refused on `member_id`.
        self.assertEqual(set(outcome.detail), {"non_field"})
        self.assertEqual(self.loan_count(), 0)

    def test_staff_exit_during_an_issue_is_refused(self) -> None:
        staff, member, copy = self.staff_borrower()

        outcome = self.race(self.issue(copy, member), self.exit(staff))

        self.assertIsInstance(outcome, DomainRuleViolation)
        self.assertIn(copy.accession_no, str(outcome.detail["non_field"]))
        with tenant_atomic(self.tenant.id):
            stored = Staff.objects.get(pk=staff.pk)
        self.assertEqual(stored.employment_status, EmploymentStatus.ACTIVE)

    def test_issue_during_withdrawal_is_refused(self) -> None:
        student, member, copy = self.student_borrower()

        outcome = self.race(self.withdraw(student), self.issue(copy, member))

        self.assertIsInstance(outcome, DomainRuleViolation)
        # The person's refusal; the suspended member would be refused on `member_id`.
        self.assertEqual(set(outcome.detail), {"non_field"})
        self.assertEqual(self.loan_count(), 0)

    def test_withdrawal_during_an_issue_is_refused(self) -> None:
        student, member, copy = self.student_borrower()

        outcome = self.race(self.issue(copy, member), self.withdraw(student))

        self.assertIsInstance(outcome, DomainRuleViolation)
        self.assertIn(copy.accession_no, str(outcome.detail["non_field"]))
        with tenant_atomic(self.tenant.id):
            stored = Student.objects.get(pk=student.pk)
        self.assertEqual(stored.status, StudentStatus.ACTIVE)

    def test_second_of_two_simultaneous_exits_is_a_conflict(self) -> None:
        staff, _, _ = self.staff_borrower()
        with tenant_atomic(self.tenant.id):
            stale = Staff.objects.get(pk=staff.pk)

        self.assertIsInstance(self.race(self.exit(staff), self.exit(stale)), Conflict)

    def test_concurrent_issue_of_one_copy_yields_one_loan(self) -> None:
        with tenant_atomic(self.tenant.id):
            copy = make_copy(self.title)
            one, two = make_member(self.tenant), make_member(self.tenant)

        outcome = self.race(self.issue(copy, one), self.issue(copy, two))

        self.assertIsInstance(outcome, DomainRuleViolation)
        self.assertEqual(self.loan_count(), 1)

    def test_concurrent_issue_respects_quota(self) -> None:
        with tenant_atomic(self.tenant.id):
            copies = [make_copy(self.title), make_copy(make_title(self.tenant))]
            member = make_member(self.tenant, max_books=1)

        outcome = self.race(*(self.issue(copy, member) for copy in copies))

        self.assertIsInstance(outcome, DomainRuleViolation)
        self.assertEqual(set(outcome.detail), {"member_id"})
        self.assertEqual(self.loan_count(), 1)

    def test_concurrent_returns_of_one_loan_end_it_once(self) -> None:
        with tenant_atomic(self.tenant.id):
            copy = make_copy(self.title)
            loan = self.issue(copy, make_member(self.tenant))()

        def bring_back(condition: str) -> Callable[[], object]:
            return lambda: return_copy(issue_id=loan.pk, condition=condition, actor_id=self.user.pk)

        outcome = self.race(bring_back("good"), bring_back("damaged"))

        self.assertIsInstance(outcome, Conflict)
        with tenant_atomic(self.tenant.id):
            self.assertEqual(BookCopy.objects.get(pk=copy.pk).status, CopyStatus.AVAILABLE)


class FinePostingRaceTests(RaceMixin, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            for flag in ("module.library", "module.fees_finance"):
                enable_feature(self.tenant, flag)
            configure_library(self.tenant, fine_fee_head_id=str(make_fee_head(self.tenant).pk))
            copy = make_copy(make_title(self.tenant))
            loan = make_loan(make_member(self.tenant), copy, status=LoanStatus.RETURNED)
            self.fine = make_fine(loan)

    def post(self) -> LibraryFine:
        return post_fine(fine_id=self.fine.pk, actor_id=self.user.pk)

    def waive(self) -> LibraryFine:
        return waive_fine(fine_id=self.fine.pk, reason="Goodwill", actor_id=self.user.pk)

    def assert_outcome(self, status: str, *, finance_fines: int) -> None:
        with tenant_atomic(self.tenant.id):
            self.assertEqual(LibraryFine.objects.get(pk=self.fine.pk).status, status)
            self.assertEqual(Fine.objects.count(), finance_fines)

    def test_simultaneous_posts_create_one_finance_fine(self) -> None:
        self.assertIsInstance(self.race(self.post, self.post), Conflict)
        self.assert_outcome(LibraryFineStatus.POSTED, finance_fines=1)

    def test_waiver_waits_for_a_posting_and_is_refused(self) -> None:
        self.assertIsInstance(self.race(self.post, self.waive), Conflict)
        self.assert_outcome(LibraryFineStatus.POSTED, finance_fines=1)

    def test_posting_waits_for_a_waiver_and_charges_nothing(self) -> None:
        self.assertIsInstance(self.race(self.waive, self.post), Conflict)
        self.assert_outcome(LibraryFineStatus.WAIVED, finance_fines=0)


class NightlyJobRaceTests(RaceMixin, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.library")
            configure_library(self.tenant, overdue_rate_per_day="10.00")
        self.today = self.tenant.local_date()

    def loan_due(self, days: int) -> BookIssue:
        """A loan due `days` from today; negative is overdue."""
        with tenant_atomic(self.tenant.id):
            copy = make_copy(make_title(self.tenant), status=CopyStatus.ISSUED)
            return make_loan(
                make_member(self.tenant),
                copy,
                issued_on=self.today - datetime.timedelta(days=30),
                due_on=self.today + datetime.timedelta(days=days),
            )

    def bring_back(self, loan: BookIssue) -> BookIssue:
        return return_copy(issue_id=loan.pk, condition="good", actor_id=self.user.pk)

    def run_job(self) -> int:
        return tasks.update_tenant_loans(self.tenant.id)

    def stored(self, loan: BookIssue) -> BookIssue:
        with tenant_atomic(self.tenant.id):
            return BookIssue.objects.get(pk=loan.pk)

    def only_fine(self) -> LibraryFine:
        with tenant_atomic(self.tenant.id):
            return LibraryFine.objects.get()

    def test_loan_returned_during_run_stays_returned(self) -> None:
        loan = self.loan_due(-5)

        changed = self.race(lambda: self.bring_back(loan), self.run_job)

        self.assertEqual(changed, 0)
        stored = self.stored(loan)
        self.assertEqual((stored.status, stored.returned_on), (LoanStatus.RETURNED, self.today))
        self.assertEqual(self.only_fine().amount, Decimal("50.00"))

    def test_loan_returned_during_run_gets_no_reminder(self) -> None:
        loan = self.loan_due(0)

        self.assertEqual(self.race(lambda: self.bring_back(loan), self.run_job), 0)

        self.assertIsNone(self.stored(loan).last_notified_on)

    def late_loan_with_fine(self) -> tuple[BookIssue, LibraryFine]:
        """A loan five days late whose fine was last updated the day before."""
        loan = self.loan_due(-5)
        with tenant_atomic(self.tenant.id):
            fine = make_fine(loan, fine_type=LibraryFineType.OVERDUE, amount=Decimal("40.00"))
        return loan, fine

    def waive(self, fine: LibraryFine) -> LibraryFine:
        return waive_fine(fine_id=fine.pk, reason="Goodwill", actor_id=self.user.pk)

    def test_waiver_during_a_run_is_refused_and_the_fine_updated(self) -> None:
        loan, fine = self.late_loan_with_fine()

        self.assertIsInstance(self.race(self.run_job, lambda: self.waive(fine)), Conflict)

        stored = self.only_fine()
        self.assertEqual(
            (stored.status, stored.amount), (LibraryFineStatus.PENDING, Decimal("50.00"))
        )
        self.assertEqual(self.stored(loan).status, LoanStatus.OVERDUE)

    def test_waiver_waits_for_a_return_and_is_allowed(self) -> None:
        loan, fine = self.late_loan_with_fine()

        outcome = self.race(lambda: self.bring_back(loan), lambda: self.waive(fine))

        self.assertIsInstance(outcome, LibraryFine)
        stored = self.only_fine()
        self.assertEqual(
            (stored.status, stored.amount), (LibraryFineStatus.WAIVED, Decimal("50.00"))
        )

    def test_return_during_a_batch_waits_without_deadlock(self) -> None:
        """The return starts once the batch holds its loans, before it inserts their fines."""
        loan = self.loan_due(-5)
        returning: list[Future] = []

        def contender() -> BookIssue:
            try:
                with tenant_atomic(self.tenant.id):
                    return self.bring_back(loan)
            finally:
                connections.close_all()  # this thread's own connection

        pool = ThreadPoolExecutor(max_workers=1)
        self.addCleanup(pool.shutdown)

        def sync_after_return_starts(
            *, issues: list[BookIssue], as_of: datetime.date
        ) -> OverdueFineSync:
            returning.append(pool.submit(contender))
            self.wait_until_blocked(returning[0])
            return sync_overdue_fines(issues=issues, as_of=as_of)

        with mock.patch.object(tasks, "sync_overdue_fines", sync_after_return_starts):
            changed = self.run_job()
        returning[0].result(timeout=LOCK_WAIT_SECONDS)

        self.assertEqual(changed, 2)  # the loan and its fine
        self.assertEqual(self.stored(loan).status, LoanStatus.RETURNED)
        self.assertEqual(self.only_fine().amount, Decimal("50.00"))


class StockAuditRaceTests(RaceMixin, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, "module.library")
            self.copy = make_copy(make_title(self.tenant), accession_no="ACC-000009")
            self.member = make_member(self.tenant)
            self.audit = make_audit(self.tenant)

    def issue(self) -> BookIssue:
        return issue_copy(
            copy_id=self.copy.pk,
            member_id=self.member.pk,
            due_on=None,
            override_reason="",
            actor_id=self.user.pk,
        )

    def scan(self) -> tuple[StockAuditScan, bool]:
        return scan_copy(
            audit_id=self.audit.pk,
            code=self.copy.accession_no,
            reachable=BookCopy.objects.alive(),
            actor_id=self.user.pk,
        )

    def close_marking_lost(self) -> StockAudit:
        return close_audit(
            audit_id=self.audit.pk,
            mark_lost_ids=[self.copy.pk],
            mark_withdrawn_ids=[],
            actor_id=self.user.pk,
        )

    def assert_stored(self, *, audit: str, copy: str, scans: int, loans: int) -> None:
        with tenant_atomic(self.tenant.id):
            self.assertEqual(StockAudit.objects.get().status, audit)
            self.assertEqual(BookCopy.objects.get().status, copy)
            self.assertEqual(StockAuditScan.objects.count(), scans)
            self.assertEqual(BookIssue.objects.count(), loans)

    def assert_no_longer_missing(self, outcome: object) -> None:
        self.assertIsInstance(outcome, DomainRuleViolation)
        self.assertEqual(set(outcome.detail), {"mark_lost_ids"})
        self.assertIn("ACC-000009", str(outcome.detail["mark_lost_ids"]))

    def test_close_waits_for_an_issue_and_names_the_copy(self) -> None:
        self.assert_no_longer_missing(self.race(self.issue, self.close_marking_lost))
        self.assert_stored(audit=StockAuditStatus.OPEN, copy=CopyStatus.ISSUED, scans=0, loans=1)

    def test_issue_waits_for_a_close_and_is_refused(self) -> None:
        outcome = self.race(self.close_marking_lost, self.issue)

        self.assertIsInstance(outcome, DomainRuleViolation)
        self.assertEqual(set(outcome.detail), {"non_field"})
        self.assert_stored(audit=StockAuditStatus.CLOSED, copy=CopyStatus.LOST, scans=0, loans=0)

    def test_simultaneous_scans_of_one_copy_count_once(self) -> None:
        _, created = self.race(self.scan, self.scan)

        self.assertFalse(created)
        self.assert_stored(audit=StockAuditStatus.OPEN, copy=CopyStatus.AVAILABLE, scans=1, loans=0)

    def test_scan_waits_for_a_close_and_is_refused(self) -> None:
        self.assertIsInstance(self.race(self.close_marking_lost, self.scan), Conflict)
        self.assert_stored(audit=StockAuditStatus.CLOSED, copy=CopyStatus.LOST, scans=0, loans=0)

    def test_close_waits_for_a_scan_and_names_the_copy(self) -> None:
        self.assert_no_longer_missing(self.race(self.scan, self.close_marking_lost))
        self.assert_stored(audit=StockAuditStatus.OPEN, copy=CopyStatus.AVAILABLE, scans=1, loans=0)

    def test_simultaneous_starts_open_one_audit(self) -> None:
        # Another campus's audit, so `setUp`'s whole-school one is not the conflict.
        clients = [APIClient(), APIClient()]
        with tenant_atomic(self.tenant.id):
            grant(self.user, "library.stock-audit.view", "library.stock-audit.create")
            for client in clients:
                authenticate(client, self.user)
            body = {"campus_id": str(make_campus(self.tenant).pk)}
        answers = []

        def start(client: APIClient) -> Callable[[], None]:
            return lambda: answers.append(client.post("/api/v1/stock-audits", body, format="json"))

        self.race(start(clients[0]), start(clients[1]))

        self.assertEqual([answer.status_code for answer in answers], [201, 409])
        # Any other integrity error is also a 409, with a general message.
        self.assertEqual(answers[1].json()["error"]["message"], stock_audit_services.ALREADY_OPEN)
        with tenant_atomic(self.tenant.id):
            self.assertEqual(StockAudit.objects.filter(campus_id=body["campus_id"]).count(), 1)

    def test_audits_sharing_titles_close_together_without_deadlock(self) -> None:
        """The second close starts once the first has marked one copy of the two it will mark."""
        with tenant_atomic(self.tenant.id):
            titles = [make_title(self.tenant), make_title(self.tenant)]
            closes = []
            # The two audits mark the titles' copies in opposite orders.
            for ordered in (titles, titles[::-1]):
                campus = make_campus(self.tenant)
                copies = [make_copy(title, campus=campus) for title in ordered]
                closes.append((make_audit(self.tenant, campus=campus).pk, copies))

        def close(index: int) -> StockAudit:
            audit_id, copies = closes[index]
            return close_audit(
                audit_id=audit_id,
                mark_lost_ids=[copy.pk for copy in copies],
                mark_withdrawn_ids=[],
                actor_id=self.user.pk,
            )

        def contender() -> StockAudit:
            try:
                with tenant_atomic(self.tenant.id):
                    return close(1)
            finally:
                connections.close_all()  # this thread's own connection

        pool = ThreadPoolExecutor(max_workers=1)
        self.addCleanup(pool.shutdown)
        contending: list[Future] = []

        def mark_then_let_the_other_start(**fields) -> BookCopy:
            copy = set_copy_status(**fields)
            if not contending:
                contending.append(pool.submit(contender))
                self.wait_until_blocked(contending[0])
            return copy

        with (
            mock.patch.object(
                stock_audit_services, "set_copy_status", mark_then_let_the_other_start
            ),
            tenant_atomic(self.tenant.id),
        ):
            close(0)
        contending[0].result(timeout=LOCK_WAIT_SECONDS)

        with tenant_atomic(self.tenant.id):
            for title in BookTitle.objects.filter(pk__in=[title.pk for title in titles]):
                self.assertEqual((title.total_copies, title.available_copies), (0, 0))
