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
)
from apps.library.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    configure_library,
    enable_feature,
    grant,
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
from apps.library.titles.services import assert_title_has_no_copies, create_title
from apps.staff_management.models import EmploymentStatus, Staff
from apps.staff_management.staff.services.exit import exit_staff
from apps.student_management.models import Student, StudentStatus
from apps.student_management.services import withdraw_student
from core.api.exceptions import Conflict, DomainRuleViolation
from core.audit.models import AuditLog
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
