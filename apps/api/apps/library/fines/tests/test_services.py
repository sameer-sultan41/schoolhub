"""How overdue fines are calculated and kept, and what counts as unpaid."""

from __future__ import annotations

import datetime
from decimal import Decimal

from apps.fees_finance import services as finance
from apps.fees_finance.models import Fine
from apps.fees_finance.tests.test_module_fines import ModuleFineTestCase
from apps.library.circulation.services import issue_blockers, mark_lost, return_copy
from apps.library.circulation.tests.test_endpoints import CirculationTestCase
from apps.library.clearance import student_clearance
from apps.library.fines.services import (
    overdue_amount,
    post_fine,
    sync_overdue_fine,
    waive_fine,
)
from apps.library.models import (
    BookIssue,
    LibraryFine,
    LibraryFineStatus,
    LibraryFineType,
    LoanStatus,
)
from apps.library.settings.services import MAX_MONEY, library_settings
from apps.library.tests.factories import (
    configure_library,
    enable_feature,
    grant,
    make_copy,
    make_fine,
    make_loan,
    make_member,
    make_staff,
    make_title,
)
from core.api.exceptions import Conflict
from core.tenancy.context import tenant_context

FINES = "/api/v1/library-fines"


class OverdueFineTests(CirculationTestCase):
    def setUp(self) -> None:
        super().setUp()
        configure_library(
            self.tenant, overdue_rate_per_day="10.00", grace_days=2, overdue_fine_cap="45.00"
        )

    def sync(self, loan: BookIssue, as_of: datetime.date | None = None) -> LibraryFine | None:
        with tenant_context(self.tenant.id):
            return sync_overdue_fine(issue=loan, as_of=as_of or self.today)

    def rows(self) -> list[LibraryFine]:
        with tenant_context(self.tenant.id):
            return list(LibraryFine.objects.alive())

    def late_loan(self, days: int = 5, **fields) -> BookIssue:
        return self.open_loan(issued_on=self.days(-30), due_on=self.days(-days), **fields)

    def test_grace_and_cap_applied(self) -> None:
        due_on = datetime.date(2026, 5, 1)
        with tenant_context(self.tenant.id):
            settings = library_settings()
        cases = ((0, "0"), (2, "0"), (3, "10"), (6, "40"), (7, "45"), (90, "45"))
        for days_late, expected in cases:
            with self.subTest(days_late=days_late):
                as_of = due_on + datetime.timedelta(days=days_late)
                amount = overdue_amount(due_on=due_on, as_of=as_of, settings=settings)
                self.assertEqual(amount, Decimal(expected))

    def test_amount_without_a_cap_still_fits_the_column(self) -> None:
        configure_library(
            self.tenant, overdue_rate_per_day=str(MAX_MONEY), grace_days=0, overdue_fine_cap=None
        )

        self.assertEqual(self.sync(self.late_loan(days=3)).amount, MAX_MONEY)

    def test_pending_fine_follows_the_date_in_one_row(self) -> None:
        loan = self.late_loan(days=3)

        first = self.sync(loan)
        second = self.sync(loan, self.days(2))

        self.assertEqual((first.amount, second.amount), (Decimal("10"), Decimal("30")))
        self.assertEqual([row.pk for row in self.rows()], [first.pk])
        self.assertIsNone(self.rows()[0].assessed_by_id)

    def test_zero_rate_creates_no_fine(self) -> None:
        configure_library(self.tenant, overdue_rate_per_day="0")

        self.assertIsNone(self.sync(self.late_loan(days=20)))
        self.assertEqual(self.rows(), [])

    def test_rate_lowered_to_zero_removes_the_pending_fine(self) -> None:
        loan = self.late_loan()
        self.assertIsNotNone(self.sync(loan))
        configure_library(self.tenant, overdue_rate_per_day="0")

        self.assertIsNone(self.sync(loan))
        self.assertEqual(self.rows(), [])

        # The removed row must not stop a later one.
        configure_library(self.tenant, overdue_rate_per_day="10.00")
        self.assertIsNotNone(self.sync(loan))

    def test_staff_loan_creates_no_fine(self) -> None:
        staff = make_member(self.tenant, user_id=make_staff(self.tenant).user_id)
        damaged, lost = self.late_loan(member=staff), self.late_loan(member=staff)

        self.assertIsNone(self.sync(damaged))
        with tenant_context(self.tenant.id):
            return_copy(issue_id=damaged.pk, condition="damaged", actor_id=self.user.pk)
            mark_lost(issue_id=lost.pk, actor_id=self.user.pk)

        self.assertEqual(self.rows(), [])

    def test_waived_or_posted_fine_is_neither_changed_nor_raised_again(self) -> None:
        for status in (LibraryFineStatus.WAIVED, LibraryFineStatus.POSTED):
            with self.subTest(status=status):
                loan = self.late_loan(days=4, status=LoanStatus.RETURNED, returned_on=self.today)
                fine = make_fine(
                    loan,
                    fine_type=LibraryFineType.OVERDUE,
                    amount=Decimal("5.00"),
                    status=status,
                )

                self.assertIsNone(self.sync(loan))

                with tenant_context(self.tenant.id):
                    kept = LibraryFine.objects.get(book_issue=loan)
                self.assertEqual(
                    (kept.pk, kept.status, kept.amount), (fine.pk, status, Decimal("5.00"))
                )

    def test_return_and_loss_fix_the_overdue_fine_at_today(self) -> None:
        returned, lost = self.late_loan(days=5), self.late_loan(days=6)

        with tenant_context(self.tenant.id):
            return_copy(issue_id=returned.pk, condition="good", actor_id=self.user.pk)
            mark_lost(issue_id=lost.pk, actor_id=self.user.pk)
            amounts = {
                fine.book_issue_id: fine.amount
                for fine in LibraryFine.objects.filter(fine_type=LibraryFineType.OVERDUE)
            }

        self.assertEqual(amounts, {returned.pk: Decimal("30"), lost.pk: Decimal("40")})

    def test_damaged_return_creates_draft_not_posting(self) -> None:
        enable_feature(self.tenant, "module.fees_finance")
        loan = self.open_loan()

        with tenant_context(self.tenant.id):
            return_copy(issue_id=loan.pk, condition="damaged", actor_id=self.user.pk)
            self.assertFalse(Fine.objects.exists())

        [fine] = self.rows()
        self.assertEqual(fine.fine_type, LibraryFineType.DAMAGE)
        self.assertEqual((fine.status, fine.amount), (LibraryFineStatus.PENDING, Decimal("0")))
        self.assertIsNone(fine.assessed_by_id)

    def test_good_return_creates_no_damage_draft(self) -> None:
        loan = self.open_loan()

        with tenant_context(self.tenant.id):
            return_copy(issue_id=loan.pk, condition="good", actor_id=self.user.pk)

        self.assertEqual(self.rows(), [])

    def test_lost_draft_takes_the_purchase_price(self) -> None:
        for price, expected in ((Decimal("320.00"), Decimal("320.00")), (None, Decimal("0"))):
            with self.subTest(price=price):
                copy = make_copy(self.title, status="issued", purchase_price=price)
                loan = self.open_loan(copy=copy)

                with tenant_context(self.tenant.id):
                    mark_lost(issue_id=loan.pk, actor_id=self.user.pk)
                    fine = LibraryFine.objects.get(book_issue=loan)

                self.assertEqual((fine.fine_type, fine.amount), (LibraryFineType.LOST, expected))
                self.assertIsNone(fine.assessed_by_id)


class FinanceStateTests(ModuleFineTestCase):
    """A posted fine followed through real invoices, payments, refunds and waivers."""

    def setUp(self) -> None:
        super().setUp()
        enable_feature(self.tenant, "module.library")
        grant(self.user, "library.fine.view", "library.fine.waive")
        configure_library(
            self.tenant, fine_fee_head_id=str(self.head.pk), blocking_threshold="100.00"
        )
        self.member = make_member(self.tenant, student=self.student)
        self.structure, _, _ = self.active_structure()
        self.fine = self.posted(Decimal("120.00"))

    def posted(self, amount: Decimal) -> LibraryFine:
        copy = make_copy(make_title(self.tenant))
        loan = make_loan(self.member, copy, status=LoanStatus.RETURNED)
        fine = make_fine(loan, amount=amount)
        with tenant_context(self.tenant.id):
            return post_fine(fine_id=fine.pk, actor_id=self.user.pk)

    def assert_shown(self, status: str) -> None:
        """The detail, and the list under every status filter, agree."""
        detail = self.client.get(f"{FINES}/{self.fine.pk}")
        self.assertEqual(detail.json()["data"]["status"], status)
        for wanted in ("pending", "posted", "paid", "waived"):
            rows = self.client.get(FINES, {"status": wanted}).json()["data"]
            expected = [str(self.fine.pk)] if wanted == status else []
            self.assertEqual([row["id"] for row in rows], expected, wanted)

    def blockers(self) -> list[str]:
        with tenant_context(self.tenant.id):
            return issue_blockers(self.member)

    def clearance(self) -> list[str]:
        with tenant_context(self.tenant.id):
            return student_clearance(self.student)

    def waive_error(self) -> str:
        with tenant_context(self.tenant.id), self.assertRaises(Conflict) as refusal:
            waive_fine(fine_id=self.fine.pk, reason="Goodwill", actor_id=self.guardian_user.pk)
        return str(refusal.exception.detail)

    def test_shown_status_and_filter_follow_payment_and_refund(self) -> None:
        self.assert_shown("posted")
        invoice = self.bill(self.structure)
        self.assert_shown("posted")

        paid = invoice.balance_due
        payment = self.pay(invoice, paid)
        self.assert_shown("paid")
        self.assertEqual(self.blockers(), [])

        self.refund(payment, paid)
        self.assert_shown("posted")
        self.assertIn("Unpaid library fines of 120.00", self.blockers()[0])

    def test_fine_waived_in_finance_is_shown_and_counted_as_waived(self) -> None:
        with tenant_context(self.tenant.id):
            finance.waive_fine(
                fine=Fine.objects.get(pk=self.fine.posted_fine_id),
                reason="Goodwill",
                actor_id=self.user.pk,
            )

        self.assert_shown("waived")
        self.assertEqual(self.blockers(), [])
        self.assertEqual(self.clearance(), [])
        self.assertIn("already waived in Fees", self.waive_error())

    def test_threshold_counts_pending_and_posted_fines(self) -> None:
        copy = make_copy(make_title(self.tenant))
        loan = make_loan(self.member, copy, status=LoanStatus.RETURNED)
        make_fine(loan, amount=Decimal("30.00"))
        make_fine(
            loan,
            fine_type=LibraryFineType.LOST,
            amount=Decimal("7.00"),
            status=LibraryFineStatus.WAIVED,
        )

        self.assertIn("Unpaid library fines of 150.00", self.blockers()[0])

    def test_threshold_blocks_issue_until_paid(self) -> None:
        [blocker] = self.blockers()
        self.assertEqual(
            blocker, "Unpaid library fines of 120.00 have reached this school's limit of 100.00."
        )

        invoice = self.bill(self.structure)
        self.pay(invoice, Decimal("100.00"))
        invoice.refresh_from_db()
        self.assertIn(
            f"Fines on invoice {invoice.invoice_no} (balance {invoice.balance_due}) stay unpaid "
            "until the whole invoice is paid.",
            self.blockers()[0],
        )
        self.assertIn(f"(balance {invoice.balance_due})", self.clearance()[0])

        self.pay(invoice, invoice.balance_due)
        self.assertEqual(self.blockers(), [])
        self.assertEqual(self.clearance(), [])

    def test_threshold_is_reached_at_the_exact_total(self) -> None:
        for threshold, blocked in (("120.00", True), ("120.01", False), (None, False)):
            with self.subTest(threshold=threshold):
                configure_library(self.tenant, blocking_threshold=threshold)
                self.assertEqual(bool(self.blockers()), blocked)

    def test_waive_posted_fine_returns_409(self) -> None:
        response = self.client.post(
            f"{FINES}/{self.fine.pk}:waive", {"reason": "Goodwill"}, format="json"
        )
        self.assertEqual(response.status_code, 409)
        self.assertIn("Waive it in Fees instead", response.content.decode())

        invoice = self.bill(self.structure)
        self.assertIn("Cancel the invoice or add an adjustment", self.waive_error())
        self.pay(invoice, invoice.balance_due)
        self.assertIn("already paid", self.waive_error())
