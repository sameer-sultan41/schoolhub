from __future__ import annotations

from decimal import Decimal

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.fees_finance.models import Fine, FineType
from apps.library.circulation.tests.test_endpoints import CirculationTestCase
from apps.library.fines.viewset import LibraryFineViewSet
from apps.library.models import (
    BookIssue,
    LibraryFine,
    LibraryFineStatus,
    LibraryFineType,
    LoanStatus,
)
from apps.library.notifications import FINE_POSTED
from apps.library.tests.factories import (
    UserFactory,
    authenticate,
    configure_library,
    disable_feature,
    enable_feature,
    grant,
    make_campus,
    make_copy,
    make_fee_head,
    make_fine,
    make_member,
    make_staff,
    make_student,
    make_title,
)
from apps.student_management.models import Student, StudentStatus
from apps.student_management.tests.factories import GuardianFactory, StudentGuardianFactory
from core.notifications.models import Notification
from core.rbac.models import RecordScope
from core.rbac.registry import registry
from core.tenancy.context import tenant_context

FINES = "/api/v1/library-fines"
VIEW = "library.fine.view"
CREATE = "library.fine.create"
UPDATE = "library.fine.update"
WAIVE = "library.fine.waive"
FEES = "module.fees_finance"

STAFF_ONLY = {"assessed_by_id", "waived_by_id", "waived_reason"}


class FineTestCase(CirculationTestCase):
    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, FEES)
        self.head = make_fee_head(self.tenant)
        configure_library(self.tenant, fine_fee_head_id=str(self.head.pk))

    def closed_loan(self, member=None, *, status: str = LoanStatus.RETURNED, **fields) -> BookIssue:
        return self.open_loan(member, status=status, **fields)

    def fine(self, loan: BookIssue | None = None, **fields) -> LibraryFine:
        return make_fine(loan or self.closed_loan(), **fields)

    def create(self, loan: BookIssue, fine_type: str = "damage", amount: str = "25.00"):
        body = {"book_issue_id": str(loan.pk), "fine_type": fine_type, "amount": amount}
        return self.client.post(FINES, body, format="json")

    def edit(self, fine: LibraryFine, amount: str = "75.00"):
        return self.client.patch(f"{FINES}/{fine.pk}", {"amount": amount}, format="json")

    def waive(self, fine: LibraryFine, reason: str = "Goodwill"):
        return self.client.post(f"{FINES}/{fine.pk}:waive", {"reason": reason}, format="json")

    def post(self, fine: LibraryFine, *, key: str | None = None):
        headers = {"Idempotency-Key": key} if key else {}
        return self.client.post(f"{FINES}/{fine.pk}:post", {}, format="json", headers=headers)

    def fine_ids(self, **query) -> set[str]:
        response = self.client.get(FINES, query)
        self.assertEqual(response.status_code, 200)
        return {row["id"] for row in response.json()["data"]}

    def finance_fines(self) -> list[Fine]:
        with tenant_context(self.tenant.id):
            return list(Fine.objects.all())

    def assert_unchanged(self, fine: LibraryFine) -> None:
        stored = self.stored(fine)
        self.assertEqual((stored.status, stored.amount), (fine.status, fine.amount))
        self.assertEqual(self.finance_fines(), [])


class AssessTests(FineTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, CREATE, UPDATE, WAIVE)

    def assert_no_fine(self) -> None:
        with tenant_context(self.tenant.id):
            self.assertFalse(LibraryFine.objects.exists())

    def test_damaged_or_lost_book_can_be_charged(self) -> None:
        for fine_type, status in (("damage", LoanStatus.RETURNED), ("lost", LoanStatus.LOST)):
            with self.subTest(fine_type=fine_type):
                loan = self.closed_loan(status=status)

                response = self.create(loan, fine_type)

                self.assertEqual(response.status_code, 201, response.content)
                data = response.json()["data"]
                self.assertEqual((data["amount"], data["status"]), ("25.00", "pending"))
                self.assertEqual(data["assessed_by_id"], str(self.user.pk))
                self.assertEqual(data["member_id"], str(loan.library_member_id))
                with tenant_context(self.tenant.id):
                    row = LibraryFine.objects.get(pk=data["id"])
                self.assertEqual(len(self.audits(row, "create")), 1)

    def test_type_must_fit_how_the_loan_ended(self) -> None:
        cases = (
            ("damage", LoanStatus.ISSUED),
            ("damage", LoanStatus.LOST),
            ("lost", LoanStatus.RETURNED),
        )
        for fine_type, status in cases:
            with self.subTest(fine_type=fine_type, status=status):
                response = self.create(self.closed_loan(status=status), fine_type)
                self.assert_refused(response, 422, "fine_type")
        self.assert_no_fine()

    def test_overdue_fine_cannot_be_added_by_hand(self) -> None:
        self.assert_refused(self.create(self.closed_loan(), "overdue"), 400, "fine_type")
        self.assert_no_fine()

    def test_amount_must_be_positive_and_fit(self) -> None:
        loan = self.closed_loan()
        for amount in ("0", "-1.00", "1.234", "99999999999999.00", "ten"):
            with self.subTest(amount=amount):
                self.assert_refused(self.create(loan, amount=amount), 400, "amount")
        self.assert_no_fine()

    def test_staff_loan_cannot_be_fined(self) -> None:
        staff = make_member(self.tenant, user_id=make_staff(self.tenant).user_id)

        self.assert_refused(self.create(self.closed_loan(staff)), 422, "book_issue_id")
        self.assert_no_fine()

    def test_second_fine_of_a_type_returns_409(self) -> None:
        loan = self.closed_loan()
        self.fine(loan, status=LibraryFineStatus.WAIVED)

        response = self.create(loan)

        self.assert_refused(response, 409)
        self.assertIn("already has a damage fine", response.content.decode())

    def test_deleted_loan_or_student_is_refused(self) -> None:
        loan = self.closed_loan()
        with tenant_context(self.tenant.id):
            Student.objects.filter(pk=loan.library_member.student_id).update(
                deleted_at=loan.created_at
            )
        self.assert_refused(self.create(loan), 422, "book_issue_id")
        with tenant_context(self.tenant.id):
            BookIssue.objects.filter(pk=loan.pk).update(deleted_at=loan.created_at)
        self.assert_refused(self.create(loan), 400, "book_issue_id")
        self.assert_no_fine()

    def test_editing_amount_makes_editor_the_assessor(self) -> None:
        first = UserFactory(tenant=self.tenant)
        fine = self.fine(assessed_by=first)

        response = self.edit(fine)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["data"]["amount"], "75.00")
        self.assertEqual(self.stored(fine).assessed_by_id, self.user.pk)
        [audit] = self.audits(fine, "update")
        self.assertEqual((audit.before["amount"], audit.after["amount"]), ("50.00", "75.00"))
        self.assertEqual(self.waive(fine).status_code, 403)

    def test_edit_needs_an_amount_and_ignores_other_fields(self) -> None:
        fine = self.fine()

        response = self.client.patch(f"{FINES}/{fine.pk}", {"status": "waived"}, format="json")

        self.assert_refused(response, 400, "amount")
        self.assert_unchanged(fine)

    def test_settled_fine_cannot_be_edited(self) -> None:
        for status in (LibraryFineStatus.POSTED, LibraryFineStatus.WAIVED):
            with self.subTest(status=status):
                fine = self.fine(status=status)
                self.assert_refused(self.edit(fine), 409)
                self.assert_unchanged(fine)

    def test_overdue_draft_edit_refused_before_return(self) -> None:
        loan = self.open_loan(due_on=self.days(-3))
        fine = self.fine(loan, fine_type=LibraryFineType.OVERDUE)

        self.assert_refused(self.edit(fine), 409)
        self.assert_unchanged(fine)

        with tenant_context(self.tenant.id):
            BookIssue.objects.filter(pk=loan.pk).update(status=LoanStatus.RETURNED)
        self.assertEqual(self.edit(fine).status_code, 200)


class WaiveTests(FineTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, WAIVE)

    def test_waiver_records_who_and_why(self) -> None:
        fine = self.fine(assessed_by=UserFactory(tenant=self.tenant))

        response = self.waive(fine, "Family hardship")

        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual((data["status"], data["waived_reason"]), ("waived", "Family hardship"))
        self.assertEqual(self.stored(fine).waived_by_id, self.user.pk)
        self.assertEqual(len(self.audits(fine, "waive")), 1)

    def test_assessor_cannot_waive(self) -> None:
        fine = self.fine(assessed_by=self.user)

        response = self.waive(fine)

        self.assert_refused(response, 403)
        self.assertIn("someone else must waive it", response.content.decode())
        self.assert_unchanged(fine)

    def test_reason_is_required_and_bounded(self) -> None:
        fine = self.fine()
        for reason in ("", "   ", "x" * 501):
            with self.subTest(length=len(reason)):
                self.assert_refused(self.waive(fine, reason), 400, "reason")
        self.assert_unchanged(fine)

    def test_waived_fine_cannot_be_waived_again(self) -> None:
        self.assert_refused(self.waive(self.fine(status=LibraryFineStatus.WAIVED)), 409)

    def test_overdue_fine_cannot_be_waived_while_the_book_is_out(self) -> None:
        for status in (LoanStatus.ISSUED, LoanStatus.OVERDUE):
            with self.subTest(status=status):
                loan = self.open_loan(due_on=self.days(-3), status=status)
                fine = self.fine(loan, fine_type=LibraryFineType.OVERDUE)

                response = self.waive(fine)

                self.assert_refused(response, 409)
                self.assertIn("returned or marked lost", response.content.decode())
                self.assert_unchanged(fine)
                self.assertEqual(self.audits(fine, "waive"), [])

    def test_overdue_fine_can_be_waived_once_the_loan_ends(self) -> None:
        self.allow("library.issue.view", "library.member.view", "library.book.return")
        configure_library(self.tenant, overdue_rate_per_day="10.00", grace_days=0)
        for action, body in (("return", {"condition": "good"}), ("mark-lost", {})):
            with self.subTest(action=action):
                loan = self.open_loan(due_on=self.days(-3))
                self.assertEqual(self.act(loan, action, **body).status_code, 200)
                with tenant_context(self.tenant.id):
                    fine = LibraryFine.objects.get(
                        book_issue=loan, fine_type=LibraryFineType.OVERDUE
                    )

                self.assertEqual(self.waive(fine).status_code, 200)

                stored = self.stored(fine)
                self.assertEqual(
                    (stored.status, stored.amount), (LibraryFineStatus.WAIVED, Decimal("30.00"))
                )

    def test_school_admin_and_principal_can_waive_with_default_keys(self) -> None:
        for role in ("school_admin", "principal"):
            with self.subTest(role=role):
                self.client = self.client_as(role)
                self.assertEqual(self.waive(self.fine()).status_code, 200)

    def test_librarian_cannot_waive_with_default_keys(self) -> None:
        self.client = self.client_as("librarian")
        fine = self.fine()

        self.assert_refused(self.waive(fine), 403)
        self.assert_unchanged(fine)


class PostTests(FineTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, CREATE)

    def test_posting_creates_the_finance_fine(self) -> None:
        cases = (
            (LibraryFineType.DAMAGE, LoanStatus.RETURNED, FineType.DAMAGE),
            (LibraryFineType.LOST, LoanStatus.LOST, FineType.LIBRARY),
            (LibraryFineType.OVERDUE, LoanStatus.RETURNED, FineType.LIBRARY),
        )
        for fine_type, loan_status, finance_type in cases:
            with self.subTest(fine_type=fine_type):
                fine = self.fine(self.closed_loan(status=loan_status), fine_type=fine_type)

                response = self.post(fine)

                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(response.json()["data"]["status"], "posted")
                with tenant_context(self.tenant.id):
                    charge = Fine.objects.get(source_module="library", source_reference=fine.pk)
                    accession_no = fine.book_issue.book_copy.accession_no
                self.assertEqual(response.json()["data"]["posted_fine_id"], str(charge.pk))
                self.assertEqual((charge.fine_type, charge.amount), (finance_type, fine.amount))
                self.assertEqual(charge.fee_head_id, self.head.pk)
                self.assertEqual(charge.student_id, fine.library_member.student_id)
                self.assertIn(accession_no, charge.reason)
                self.assertIn(self.title.title, charge.reason)
                self.assertEqual(len(self.audits(fine, "post")), 1)

    def test_reason_keeps_the_accession_number_of_a_long_title(self) -> None:
        title = make_title(self.tenant, title="B" * 255)
        copy = make_copy(title, accession_no="N" * 50)
        fine = self.fine(self.closed_loan(copy=copy), fine_type=LibraryFineType.OVERDUE)

        self.assertEqual(self.post(fine).status_code, 200)

        [charge] = self.finance_fines()
        self.assertLessEqual(len(f"{charge.get_fine_type_display()}: {charge.reason}"), 255)
        self.assertIn("N" * 50, charge.reason)

    def test_post_twice_creates_one_finance_fine(self) -> None:
        fine = self.fine()

        first, replay = self.post(fine, key="k1"), self.post(fine, key="k1")

        self.assertEqual((first.status_code, replay.status_code), (200, 200))
        self.assertEqual(first.json()["data"], replay.json()["data"])
        self.assert_refused(self.post(fine, key="k2"), 409)
        self.assertEqual(len(self.finance_fines()), 1)

    def test_post_before_return_refused(self) -> None:
        loan = self.open_loan(due_on=self.days(-3))
        fine = self.fine(loan, fine_type=LibraryFineType.OVERDUE)

        self.assert_refused(self.post(fine), 409)
        self.assert_unchanged(fine)

    def test_lost_loan_overdue_fine_can_be_posted(self) -> None:
        self.allow("library.issue.view", "library.member.view", "library.book.return")
        configure_library(self.tenant, overdue_rate_per_day="10.00", grace_days=0)
        loan = self.open_loan(due_on=self.days(-3))
        self.assertEqual(self.act(loan, "mark-lost").status_code, 200)
        with tenant_context(self.tenant.id):
            fine = LibraryFine.objects.get(book_issue=loan, fine_type=LibraryFineType.OVERDUE)

        self.assertEqual(self.post(fine).status_code, 200)
        self.assertEqual([charge.amount for charge in self.finance_fines()], [Decimal("30.00")])

    def test_unpriced_draft_cannot_be_posted(self) -> None:
        fine = self.fine(amount=Decimal("0"))

        self.assert_refused(self.post(fine), 422, "amount")
        self.assert_unchanged(fine)

    def test_waived_fine_cannot_be_posted(self) -> None:
        fine = self.fine(status=LibraryFineStatus.WAIVED)

        self.assert_refused(self.post(fine), 409)
        self.assert_unchanged(fine)

    def test_post_without_fee_head_names_setting(self) -> None:
        fine = self.fine()
        unusable = (
            None,
            str(make_fee_head(self.tenant, is_active=False).pk),
            str(make_fee_head(self.tenant, category="tuition").pk),
        )
        for head_id in unusable:
            with self.subTest(head_id=head_id):
                configure_library(self.tenant, fine_fee_head_id=head_id)
                response = self.post(fine)

                self.assert_refused(response, 422, "fine_fee_head_id")
                [detail] = response.json()["error"]["details"]
                self.assertIn("fee head for fines", detail["issue"])
                self.assertNotIn("fine_fee_head_id", detail["issue"])
        self.assert_unchanged(fine)

    def test_fees_module_off_returns_module_disabled(self) -> None:
        fine = self.fine()
        disable_feature(self.tenant, FEES)

        response = self.post(fine)

        self.assert_refused(response, 403)
        self.assertIn("module_disabled", response.content.decode())
        self.assert_unchanged(fine)

    def test_withdrawn_student_can_be_charged_and_a_deleted_one_cannot(self) -> None:
        withdrawn = make_member(
            self.tenant, student=make_student(self.tenant, status=StudentStatus.WITHDRAWN)
        )
        deleted = self.fine()
        with tenant_context(self.tenant.id):
            Student.objects.filter(pk=deleted.library_member.student_id).update(
                deleted_at=deleted.created_at
            )

        self.assert_refused(self.post(deleted), 422)
        self.assert_unchanged(deleted)
        self.assertEqual(self.post(self.fine(self.closed_loan(withdrawn))).status_code, 200)

    def test_settled_fine_of_a_deleted_student_returns_409(self) -> None:
        posted, waived = self.fine(), self.fine(status=LibraryFineStatus.WAIVED)
        self.assertEqual(self.post(posted).status_code, 200)
        with tenant_context(self.tenant.id):
            for fine in (posted, waived):
                Student.objects.filter(pk=fine.library_member.student_id).update(
                    deleted_at=fine.created_at
                )

        for name, fine in (("posted", posted), ("waived", waived)):
            with self.subTest(fine=name):
                self.assert_refused(self.post(fine), 409)
        self.assertEqual(len(self.finance_fines()), 1)

    def test_student_and_portal_guardian_are_told_once(self) -> None:
        pupil, parent = UserFactory(tenant=self.tenant), UserFactory(tenant=self.tenant)
        unlinked = UserFactory(tenant=self.tenant)
        student = make_student(self.tenant, user_id=pupil.pk)
        with tenant_context(self.tenant.id):
            for user, access in ((parent, True), (unlinked, False)):
                StudentGuardianFactory(
                    tenant=self.tenant,
                    student=student,
                    guardian=GuardianFactory(tenant=self.tenant, user_id=user.pk),
                    has_portal_access=access,
                )
        fine = self.fine(self.closed_loan(make_member(self.tenant, student=student)))

        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.post(fine, key="k1").status_code, 200)
            self.assertEqual(self.post(fine, key="k1").status_code, 200)

        with tenant_context(self.tenant.id):
            rows = list(Notification.objects.filter(source_id=fine.pk))
        self.assertCountEqual([row.user_id for row in rows], [pupil.pk, parent.pk])
        self.assertEqual({row.event_key for row in rows}, {FINE_POSTED})
        self.assertIn("50.00", rows[0].body)
        self.assertIn(self.title.title, rows[0].title)


class FineAccessTests(FineTestCase):
    def portal_user(self, role: str) -> tuple:
        """A guardian or student signed in, and the student they may see."""
        user = UserFactory(tenant=self.tenant)
        # `grant` gives the `all` scope, which must not widen a restricted principal.
        grant(user, *registry.keys_for_role(role), is_restricted_principal=True)
        if role == "student":
            return user, make_student(self.tenant, user_id=user.pk)
        child = make_student(self.tenant)
        with tenant_context(self.tenant.id):
            guardian = GuardianFactory(tenant=self.tenant, user_id=user.pk)
            StudentGuardianFactory(tenant=self.tenant, student=child, guardian=guardian)
        return user, child

    def waived_fine(self, student: Student) -> LibraryFine:
        return self.fine(
            self.closed_loan(make_member(self.tenant, student=student)),
            status=LibraryFineStatus.WAIVED,
            assessed_by=UserFactory(tenant=self.tenant),
            waived_by=UserFactory(tenant=self.tenant),
            waived_reason="Family hardship",
        )

    def test_every_route_needs_its_own_key(self) -> None:
        fine, loan = self.fine(), self.closed_loan()
        self.assertEqual(self.client.get(FINES).status_code, 403)
        self.allow(VIEW)

        self.assertEqual(self.client.get(FINES).status_code, 200)
        for response in (self.create(loan), self.edit(fine), self.waive(fine), self.post(fine)):
            self.assertEqual(response.status_code, 403)
        self.assert_unchanged(fine)

    def test_library_module_off_closes_the_routes(self) -> None:
        self.allow(VIEW)
        disable_feature(self.tenant, "module.library")

        self.assertEqual(self.client.get(FINES).status_code, 403)

    def test_guardian_with_all_scope_sees_only_own_children(self) -> None:
        for role in ("guardian", "student"):
            with self.subTest(role=role):
                user, child = self.portal_user(role)
                elsewhere = make_copy(self.title, campus=make_campus(self.tenant))
                loan = self.closed_loan(make_member(self.tenant, student=child), copy=elsewhere)
                own = self.fine(loan, status=LibraryFineStatus.WAIVED)
                other = self.fine(status=LibraryFineStatus.WAIVED)
                authenticate(self.client, user)

                self.assertEqual(self.fine_ids(), {str(own.pk)})
                self.assertEqual(self.client.get(f"{FINES}/{own.pk}").status_code, 200)
                self.assertEqual(self.client.get(f"{FINES}/{other.pk}").status_code, 404)

    def shown_fines(self, fine: LibraryFine) -> list[dict]:
        """The fine as the list and the detail return it."""
        [row] = self.client.get(FINES).json()["data"]
        return [row, self.client.get(f"{FINES}/{fine.pk}").json()["data"]]

    def test_portal_users_do_not_receive_who_set_or_waived_a_fine(self) -> None:
        for role in ("guardian", "student"):
            user, child = self.portal_user(role)
            fine = self.waived_fine(child)
            authenticate(self.client, user)
            for shown in self.shown_fines(fine):
                with self.subTest(role=role):
                    self.assertEqual(shown["id"], str(fine.pk))
                    self.assertEqual(STAFF_ONLY & shown.keys(), set())

    def test_staff_see_who_set_and_waived_a_fine(self) -> None:
        self.allow(VIEW)
        fine = self.waived_fine(make_student(self.tenant))

        for shown in self.shown_fines(fine):
            self.assertEqual(
                {name: shown[name] for name in STAFF_ONLY},
                {
                    "assessed_by_id": str(fine.assessed_by_id),
                    "waived_by_id": str(fine.waived_by_id),
                    "waived_reason": "Family hardship",
                },
            )

    def test_staff_see_the_loan_status_as_the_loan_shows_it(self) -> None:
        self.allow(VIEW)
        expected = {}
        for loan, status in (
            # Stored `issued`, so only the due date makes it overdue.
            (self.open_loan(due_on=self.days(-1)), "overdue"),
            (self.open_loan(due_on=self.today), "issued"),
            (self.closed_loan(due_on=self.days(-1)), "returned"),
            (self.closed_loan(status=LoanStatus.LOST), "lost"),
        ):
            expected[str(self.fine(loan, fine_type=LibraryFineType.OVERDUE).pk)] = status

        rows = self.client.get(FINES).json()["data"]

        self.assertEqual({row["id"]: row["loan_status"] for row in rows}, expected)

    def test_portal_hides_unconfirmed_drafts_but_shows_a_running_fine(self) -> None:
        user, child = self.portal_user("guardian")
        member = make_member(self.tenant, student=child)
        running = self.fine(self.open_loan(member), fine_type=LibraryFineType.OVERDUE)
        drafts = [
            self.fine(self.closed_loan(member)),
            self.fine(
                self.closed_loan(member, status=LoanStatus.LOST), fine_type=LibraryFineType.LOST
            ),
        ]
        authenticate(self.client, user)

        self.assertEqual(self.fine_ids(), {str(running.pk)})
        for draft in drafts:
            self.assertEqual(self.client.get(f"{FINES}/{draft.pk}").status_code, 404)

    def test_portal_users_cannot_write_even_with_the_keys(self) -> None:
        user, child = self.portal_user("guardian")
        grant(user, CREATE, UPDATE, WAIVE, is_restricted_principal=True)
        loan = self.open_loan(make_member(self.tenant, student=child))
        fine = self.fine(loan, fine_type=LibraryFineType.OVERDUE)
        authenticate(self.client, user)

        for response in (self.create(loan), self.edit(fine), self.waive(fine), self.post(fine)):
            self.assertEqual(response.status_code, 403)
        self.assert_unchanged(fine)

    def test_accountant_reads_fines_with_default_keys(self) -> None:
        fine = self.fine()
        self.client = self.client_as("accountant")

        self.assertEqual(self.fine_ids(), {str(fine.pk)})

    def test_campus_scope_limits_every_route(self) -> None:
        here, there = make_campus(self.tenant), make_campus(self.tenant)
        for key in (VIEW, CREATE, UPDATE, WAIVE):
            grant(self.user, key, scope=RecordScope.CAMPUS, scope_ref=here.pk)
        own, shared, far = (
            self.closed_loan(copy=make_copy(self.title, campus=campus))
            for campus in (here, None, there)
        )
        own_fine, shared_fine, far_fine = self.fine(own), self.fine(shared), self.fine(far)

        self.assertEqual(self.fine_ids(), {str(own_fine.pk), str(shared_fine.pk)})
        for response in (
            self.client.get(f"{FINES}/{far_fine.pk}"),
            self.edit(far_fine),
            self.waive(far_fine),
            self.post(far_fine),
        ):
            self.assertEqual(response.status_code, 404)
        self.assert_unchanged(far_fine)

        far_loan = self.closed_loan(copy=make_copy(self.title, campus=there))
        self.assert_refused(self.create(far_loan), 400, "book_issue_id")
        near_loan = self.closed_loan(copy=make_copy(self.title, campus=here))
        self.assertEqual(self.create(near_loan).status_code, 201)
        self.assertEqual(self.post(own_fine).status_code, 200)

    def test_create_is_limited_by_a_narrower_view_scope(self) -> None:
        here = make_campus(self.tenant)
        self.allow(CREATE)
        grant(self.user, VIEW, scope=RecordScope.CAMPUS, scope_ref=here.pk)
        near, far = (
            self.closed_loan(copy=make_copy(self.title, campus=campus))
            for campus in (here, make_campus(self.tenant))
        )

        self.assert_refused(self.create(far), 400, "book_issue_id")
        self.assertEqual(self.create(near).status_code, 201)

    def test_filters(self) -> None:
        self.allow(VIEW)
        damage = self.fine()
        lost = self.fine(
            self.closed_loan(status=LoanStatus.LOST),
            fine_type=LibraryFineType.LOST,
            status=LibraryFineStatus.WAIVED,
        )
        for query in (
            {"member_id": str(lost.library_member_id)},
            {"student_id": str(lost.library_member.student_id)},
            {"book_issue_id": str(lost.book_issue_id)},
            {"fine_type": "lost"},
            {"status": "waived"},
        ):
            with self.subTest(query=query):
                self.assertEqual(self.fine_ids(**query), {str(lost.pk)})
        self.assertEqual(self.fine_ids(), {str(damage.pk), str(lost.pk)})
        self.assertEqual(self.client.get(FINES, {"status": "unpaid"}).status_code, 400)

    def test_list_uses_the_same_queries_for_any_number_of_fines(self) -> None:
        self.allow(VIEW)

        def queries() -> int:
            with CaptureQueriesContext(connection) as captured:
                self.fine_ids()
            return len(captured)

        self.fine()
        queries()  # The first request may fill caches.
        one = queries()
        for _ in range(3):
            self.fine()

        self.assertEqual(queries(), one)

    def test_fines_created_together_page_apart(self) -> None:
        self.allow(VIEW)
        rows = [self.fine() for _ in range(3)]
        with tenant_context(self.tenant.id):
            LibraryFine.objects.update(created_at=rows[0].created_at)

        self.assert_ties_page_apart(FINES, LibraryFineViewSet, rows)
