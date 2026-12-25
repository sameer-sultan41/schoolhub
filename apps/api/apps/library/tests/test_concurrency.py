"""Two transactions writing one catalogue at the same moment (L30, L52).

`TransactionTestCase`: one transaction stays open on this connection while a second one runs on
another thread, and `pg_locks` shows when the second is waiting.
"""

from __future__ import annotations

import datetime
import time
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor

from django.db import connection, connections
from django.test import TransactionTestCase
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.test import APIClient

from apps.library.categories.services import update_category
from apps.library.circulation.services import issue_copy, return_copy
from apps.library.copies.services import create_copy, set_copy_status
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
    LibraryMember,
    MemberStatus,
    MemberType,
)
from apps.library.tests.factories import (
    TenantFactory,
    UserFactory,
    authenticate,
    enable_feature,
    grant,
    make_category,
    make_copy,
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

LOCK_WAIT_SECONDS = 10
LOCK_POLL_SECONDS = 0.05


class CatalogueConcurrencyTests(TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.user = UserFactory(tenant=self.tenant)
        with tenant_atomic(self.tenant.id):
            self.title = make_title(self.tenant)

    def race(self, first: Callable[[], object], second: Callable[[], object]) -> object:
        """Run `second` while `first` is uncommitted; return its result, or the refusal it got."""

        def contender() -> object:
            try:
                with tenant_atomic(self.tenant.id):
                    return second()
            except APIException as refusal:
                return refusal
            finally:
                connections.close_all()  # this thread's own connection

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                first()
                contending = pool.submit(contender)
                self.wait_until_blocked(contending)
            return contending.result(timeout=LOCK_WAIT_SECONDS)

    def wait_until_blocked(self, contending: Future) -> None:
        deadline = time.monotonic() + LOCK_WAIT_SECONDS
        while time.monotonic() < deadline:
            with connection.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM pg_locks WHERE NOT granted")
                (waiting,) = cursor.fetchone()
            if waiting:
                return
            self.assertFalse(contending.done(), "the second transaction never waited")
            time.sleep(LOCK_POLL_SECONDS)
        self.fail("the second transaction never waited on a lock")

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
