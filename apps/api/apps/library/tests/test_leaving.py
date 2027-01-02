"""What happens to a person's books and membership when they leave (ADR-0045).

Every route out goes through the students, staff or promotions code, which knows the library
only through the exit-hook registries. These tests use the library's real registrations.
"""

from __future__ import annotations

import datetime
import re
from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.academics.promotions import services as promotions
from apps.academics.promotions.tests.test_promotion import PREPARE_KEYS, PromotionTestCase
from apps.library.circulation.services import mark_lost
from apps.library.clearance import MAX_BOOKS_NAMED
from apps.library.fines.services import waive_fine
from apps.library.models import (
    BookIssue,
    CopyStatus,
    LibraryFine,
    LibraryFineType,
    LibraryMember,
    LoanStatus,
    MemberStatus,
)
from apps.library.tests.base import LibraryAPITestCase
from apps.library.tests.factories import (
    UserFactory,
    authenticate,
    disable_feature,
    enable_feature,
    make_campus,
    make_copy,
    make_fine,
    make_loan,
    make_member,
    make_staff,
    make_student,
    make_title,
)
from apps.school_organization.tests.factories import SectionFactory
from apps.staff_management.models import EmploymentStatus, Staff
from apps.student_management.models import Student, StudentStatus, TransferType
from apps.student_management.services import approve_transfer, complete_transfer, request_transfer
from apps.student_management.tests.factories import GuardianFactory
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context


class LeavingTestCase(LibraryAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.students")
        enable_feature(self.tenant, "module.staff")

    def lend(self, member: LibraryMember, title: str, accession_no: str, **loan) -> BookIssue:
        copy = make_copy(
            make_title(self.tenant, title=title),
            accession_no=accession_no,
            status=CopyStatus.ISSUED,
        )
        return make_loan(member, copy, **loan)

    def assert_member_status(self, member: LibraryMember, status: str) -> None:
        with tenant_context(self.tenant.id):
            self.assertEqual(LibraryMember.objects.get(pk=member.pk).status, status)

    def assert_suspended_by_the_actor(self, member: LibraryMember) -> None:
        self.assert_member_status(member, MemberStatus.SUSPENDED)
        with tenant_context(self.tenant.id):
            audit = AuditLog.objects.get(resource_id=member.pk)
        self.assertEqual(audit.after["status"], MemberStatus.SUSPENDED)
        self.assertEqual(audit.actor_id, self.user.pk)


class StudentLeavingTests(LeavingTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(
            "students.student.withdraw",
            "students.withdrawal.approve",
            "students.student.delete",
            "students.student.view",
        )
        self.campus = make_campus(self.tenant)
        self.student = make_student(self.tenant, campus=self.campus)
        self.member = make_member(self.tenant, student=self.student)

    def withdraw(self, *, waive: bool = False):
        return self.client.post(
            f"/api/v1/students/{self.student.pk}:withdraw",
            {
                "reason": "Family relocation",
                "effective_date": "2026-06-01",
                "waive_clearance": waive,
            },
            format="json",
        )

    def complete(self, transfer_type: str, **fields) -> None:
        requester = UserFactory(tenant=self.tenant)
        with tenant_context(self.tenant.id):
            transfer = request_transfer(
                student=self.student,
                transfer_type=transfer_type,
                reason="Family relocation.",
                effective_date=datetime.date(2026, 6, 1),
                from_campus=self.campus,
                actor_id=requester.pk,
                tenant_id=self.tenant.id,
                **fields,
            )
            approve_transfer(transfer=transfer, actor_id=self.user.pk)
            complete_transfer(transfer=transfer, actor_id=self.user.pk)

    def test_withdrawal_blocked_by_open_loan(self) -> None:
        self.lend(self.member, "Atlas", "ACC-1", due_on=datetime.date(2026, 5, 1))
        self.lend(
            self.member,
            "Botany",
            "ACC-2",
            due_on=datetime.date(2026, 5, 2),
            status=LoanStatus.OVERDUE,
        )
        self.lend(self.member, "Chess", "ACC-3", status=LoanStatus.LOST)

        response = self.withdraw()

        self.assertEqual(response.status_code, 422, response.json())
        self.assertIn(
            "Cannot withdraw: 2 library books not returned: Atlas (ACC-1), Botany (ACC-2).",
            response.content.decode(),
        )
        self.assertEqual(response.json()["error"]["meta"], {"reason": "clearance_blocked"})
        with tenant_context(self.tenant.id):
            self.assertEqual(Student.objects.get(pk=self.student.pk).status, StudentStatus.ACTIVE)
        self.assert_member_status(self.member, MemberStatus.ACTIVE)

    def test_other_withdrawal_refusals_are_not_marked_as_clearance(self) -> None:
        self.assertEqual(self.withdraw().status_code, 200)

        response = self.withdraw()

        self.assertEqual(response.status_code, 422, response.json())
        self.assertNotIn("meta", response.json()["error"])

    def test_a_principal_can_waive_clearance_and_a_school_admin_cannot(self) -> None:
        self.lend(self.member, "Atlas", "ACC-1")

        self.client = self.client_as("school_admin")
        refused = self.withdraw(waive=True)
        self.assertEqual(refused.status_code, 422, refused.json())
        self.assertEqual(self.field_errors(refused), {"waive_clearance"})
        with tenant_context(self.tenant.id):
            self.assertEqual(Student.objects.get(pk=self.student.pk).status, StudentStatus.ACTIVE)

        self.client = self.client_as("principal")
        self.assertEqual(self.withdraw().status_code, 422)
        self.assertEqual(self.withdraw(waive=True).status_code, 200)

    def test_blocker_names_a_few_books_and_counts_the_rest(self) -> None:
        for number in range(1, MAX_BOOKS_NAMED + 3):
            self.lend(self.member, f"Volume {number}", f"ACC-{number}")

        text = self.withdraw().content.decode()

        self.assertIn(f"{MAX_BOOKS_NAMED + 2} library books not returned", text)
        self.assertIn(f"Volume {MAX_BOOKS_NAMED} (ACC-{MAX_BOOKS_NAMED}) and 2 more.", text)
        self.assertNotIn(f"ACC-{MAX_BOOKS_NAMED + 1}", text)

    def test_another_students_loan_is_not_a_blocker(self) -> None:
        self.lend(make_member(self.tenant), "Atlas", "ACC-1")

        self.assertEqual(self.withdraw().status_code, 200)

    def test_waived_withdrawal_suspends_member(self) -> None:
        loan = self.lend(self.member, "Atlas", "ACC-1")

        response = self.withdraw(waive=True)

        self.assertEqual(response.status_code, 200, response.json())
        self.assert_suspended_by_the_actor(self.member)
        with tenant_context(self.tenant.id):
            self.assertEqual(BookIssue.objects.get(pk=loan.pk).status, LoanStatus.ISSUED)

    def test_suspended_member_can_still_return(self) -> None:
        loan = self.lend(self.member, "Atlas", "ACC-1")
        self.assertEqual(self.withdraw(waive=True).status_code, 200)
        self.allow("library.book.return", "library.issue.view", "library.member.view")

        response = self.client.post(
            f"/api/v1/book-issues/{loan.pk}:return", {"condition": "good"}, format="json"
        )

        self.assertEqual(response.status_code, 200, response.json())
        self.assertEqual(response.json()["data"]["status"], LoanStatus.RETURNED)
        self.assert_member_status(self.member, MemberStatus.SUSPENDED)

    def test_outgoing_transfer_suspends_member(self) -> None:
        self.lend(self.member, "Atlas", "ACC-1")

        self.complete(TransferType.OUTGOING, external_school_name="Another School")

        self.assert_suspended_by_the_actor(self.member)

    def test_inter_campus_transfer_keeps_member_active(self) -> None:
        self.lend(self.member, "Atlas", "ACC-1")
        destination = make_campus(self.tenant)

        self.complete(TransferType.INTER_CAMPUS, to_campus=destination)

        with tenant_context(self.tenant.id):
            self.assertEqual(Student.objects.get(pk=self.student.pk).campus_id, destination.pk)
        self.assert_member_status(self.member, MemberStatus.ACTIVE)

    def test_delete_with_open_loan_returns_409(self) -> None:
        loan = self.lend(self.member, "Atlas", "ACC-1")
        url = f"/api/v1/students/{self.student.pk}"

        refused = self.client.delete(url)

        self.assertEqual(refused.status_code, 409, refused.content)
        self.assertIn("1 library book not returned: Atlas (ACC-1).", refused.content.decode())
        self.assert_member_status(self.member, MemberStatus.ACTIVE)

        with tenant_context(self.tenant.id):
            self.assertTrue(Student.objects.alive().filter(pk=self.student.pk).exists())
            mark_lost(issue_id=loan.pk, actor_id=self.user.pk)

        # The lost book's own fine blocks until someone settles it.
        unsettled = self.client.delete(url)
        self.assertEqual(unsettled.status_code, 409, unsettled.content)
        self.assertIn("1 library fine not settled", unsettled.content.decode())
        with tenant_context(self.tenant.id):
            fine = LibraryFine.objects.get(book_issue=loan)
            waive_fine(fine_id=fine.pk, reason="Replaced by the family", actor_id=self.user.pk)

        self.assertEqual(self.client.delete(url).status_code, 204)
        self.assert_suspended_by_the_actor(self.member)

    def test_unsettled_fine_blocks_withdrawal(self) -> None:
        loan = self.lend(self.member, "Atlas", "ACC-1", status=LoanStatus.RETURNED)
        priced = make_fine(loan, amount=Decimal("40.00"))
        unpriced = make_fine(loan, fine_type=LibraryFineType.LOST, amount=Decimal("0"))

        refused = self.withdraw()

        self.assertEqual(refused.status_code, 422, refused.json())
        self.assertIn(
            "Cannot withdraw: 2 library fines not settled, 40.00 in total, 1 not priced yet.",
            refused.content.decode(),
        )
        with tenant_context(self.tenant.id):
            for fine in (priced, unpriced):
                waive_fine(fine_id=fine.pk, reason="Goodwill", actor_id=self.user.pk)
        self.assertEqual(self.withdraw().status_code, 200)

    def test_module_off_adds_no_blocker(self) -> None:
        loan = self.lend(self.member, "Atlas", "ACC-1")
        make_fine(loan)
        disable_feature(self.tenant, "module.library")

        response = self.withdraw()

        self.assertEqual(response.status_code, 200, response.json())
        # Suspended all the same, so switching the module back on does not let them borrow.
        self.assert_member_status(self.member, MemberStatus.SUSPENDED)


class StaffLeavingTests(LeavingTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow("staff.staff.update", "staff.staff.delete", "staff.staff.view")
        self.staff = make_staff(self.tenant)
        self.member = make_member(self.tenant, user_id=self.staff.user_id)

    def exit(self):
        return self.client.post(
            f"/api/v1/staff/{self.staff.pk}:exit",
            {"exit_date": "2026-06-30", "exit_reason": "Relocating"},
            format="json",
        )

    def test_staff_exit_blocked_by_open_loan(self) -> None:
        loan = self.lend(self.member, "Atlas", "ACC-1")

        refused = self.exit()

        self.assertEqual(refused.status_code, 422, refused.json())
        self.assertIn(
            "1 library book not returned: Atlas (ACC-1). "
            "Each must be returned or marked lost first.",
            refused.content.decode(),
        )
        with tenant_context(self.tenant.id):
            self.assertEqual(
                Staff.objects.get(pk=self.staff.pk).employment_status, EmploymentStatus.ACTIVE
            )
            mark_lost(issue_id=loan.pk, actor_id=self.user.pk)
        self.assert_member_status(self.member, MemberStatus.ACTIVE)

        self.assertEqual(self.exit().status_code, 200)
        self.assert_suspended_by_the_actor(self.member)

    def test_delete_with_open_loan_returns_409(self) -> None:
        loan = self.lend(self.member, "Atlas", "ACC-1")
        url = f"/api/v1/staff/{self.staff.pk}"

        refused = self.client.delete(url)

        self.assertEqual(refused.status_code, 409, refused.content)
        self.assertIn("1 library book not returned: Atlas (ACC-1).", refused.content.decode())
        with tenant_context(self.tenant.id):
            self.assertTrue(Staff.objects.alive().filter(pk=self.staff.pk).exists())
            mark_lost(issue_id=loan.pk, actor_id=self.user.pk)

        self.assertEqual(self.client.delete(url).status_code, 204)
        self.assert_suspended_by_the_actor(self.member)

    def test_leaving_suspends_a_member_whose_login_a_guardian_shares(self) -> None:
        """Ending staff access unlinks a shared login; the membership hangs on that login."""
        leave = {
            "exit": self.exit,
            "delete": lambda: self.client.delete(f"/api/v1/staff/{self.staff.pk}"),
        }
        for route, request in leave.items():
            with self.subTest(route=route):
                self.staff = make_staff(self.tenant)
                member = make_member(self.tenant, user_id=self.staff.user_id)
                with tenant_context(self.tenant.id):
                    GuardianFactory(tenant=self.tenant, user_id=self.staff.user_id)

                self.assertIn(request().status_code, (200, 204))

                with tenant_context(self.tenant.id):
                    self.assertIsNone(Staff.objects.get(pk=self.staff.pk).user_id)
                self.assert_suspended_by_the_actor(member)

    def test_module_off_adds_no_blocker(self) -> None:
        self.lend(self.member, "Atlas", "ACC-1")
        disable_feature(self.tenant, "module.library")

        response = self.exit()

        self.assertEqual(response.status_code, 200, response.json())
        self.assert_member_status(self.member, MemberStatus.SUSPENDED)


class GraduationTests(PromotionTestCase):
    def graduate(self) -> tuple[LibraryMember, list[str]]:
        """Graduate a student who has a book; return their membership and the locking queries."""
        self.allow(*PREPARE_KEYS)
        with tenant_context(self.tenant.id):
            top_section = SectionFactory(
                tenant=self.tenant, school_class=self.next_class, campus=self.campus
            )
        # In the top class, so the default proposal graduates them.
        student = self.enroll_classmate(school_class=self.next_class, section=top_section)
        member = make_member(self.tenant, student=student)
        make_loan(member, make_copy(make_title(self.tenant), status=CopyStatus.ISSUED))

        batch_id = self.create_batch(school_class=self.next_class)
        self.assertEqual(self.transition(batch_id, "submit").status_code, 200)
        authenticate(self.client, self.second_user("academics.promotion.approve"))
        self.assertEqual(self.transition(batch_id, "approve").status_code, 200)
        with CaptureQueriesContext(connection) as captured:
            report = promotions.execute_batch(
                batch_id=batch_id, tenant_id=self.tenant.id, actor_id=self.user.pk
            )
        self.assertEqual(report["graduated"], [{"student_id": str(student.pk)}], report)
        locks = [q["sql"] for q in captured if re.search(r"FOR (NO KEY )?UPDATE", q["sql"])]
        return member, locks

    def test_graduation_suspends_member(self) -> None:
        member, _ = self.graduate()

        with tenant_context(self.tenant.id):
            self.assertEqual(LibraryMember.objects.get(pk=member.pk).status, MemberStatus.SUSPENDED)

    def test_a_graduate_cannot_be_a_member_again(self) -> None:
        member, _ = self.graduate()
        enable_feature(self.tenant, "module.library")
        authenticate(self.client, self.user)
        self.allow("library.member.view", "library.member.create", "library.member.update")
        url = "/api/v1/library-members"

        reactivated = self.client.patch(f"{url}/{member.pk}", {"status": "active"}, format="json")
        with tenant_context(self.tenant.id):
            # Another student's membership now, so the graduate has none.
            LibraryMember.objects.filter(pk=member.pk).update(student_id=self.student.pk)
        created = self.client.post(
            url, {"member_type": "student", "student_id": str(member.student_id)}, format="json"
        )

        for response in (reactivated, created):
            self.assertEqual(response.status_code, 422, response.json())
            self.assertEqual(
                response.json()["error"]["details"][0]["issue"],
                "Student is graduated, not active.",
            )
        with tenant_context(self.tenant.id):
            self.assertEqual(LibraryMember.objects.get().status, MemberStatus.SUSPENDED)

    def test_graduation_locks_the_student_before_the_enrollment(self) -> None:
        """The order a withdrawal takes them in; the reverse could deadlock with one."""
        _, locks = self.graduate()

        def first_lock_on(table: str) -> int:
            return next(i for i, sql in enumerate(locks) if f'FROM "{table}"' in sql)

        self.assertLess(first_lock_on("students"), first_lock_on("student_enrollments"))
