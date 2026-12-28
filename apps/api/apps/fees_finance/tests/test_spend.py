"""Expenses and budgets — the spend side of §13.

The two rules worth reading twice are both about *when* money is recognised.
Approval posts to the ledger and payment does not, because §13's
income-vs-expense report should describe the period a school committed a cost
in rather than whenever the cheque cleared. And variance is computed from
posted entries rather than from expense rows, which is what makes a rejected or
reversed expense stop counting against a budget automatically.
"""

from __future__ import annotations

import datetime
from decimal import Decimal
from unittest import mock

from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.fees_finance import reports, services
from apps.fees_finance.models import (
    Expense,
    ExpenseStatus,
    LedgerEntry,
    LedgerReferenceType,
    PaymentMethod,
)
from apps.fees_finance.tests.base import FeesFinanceAPITestCase
from apps.fees_finance.tests.factories import (
    BudgetFactory,
    ExpenseCategoryFactory,
    ExpenseFactory,
    UserFactory,
    expense_account,
)
from apps.fees_finance.views import ExpenseViewSet
from core.api.exceptions import DomainRuleViolation
from core.audit.models import AuditLog
from core.tenancy.context import tenant_context


class SpendTestCase(FeesFinanceAPITestCase):
    def setUp(self) -> None:
        super().setUp()
        self.expense_account = expense_account(self.tenant, code="5100", name="Utilities")
        with tenant_context(self.tenant.id):
            self.category = ExpenseCategoryFactory(
                tenant=self.tenant, ledger_account=self.expense_account
            )
        self.approver = UserFactory(tenant=self.tenant)

    def _expense(self, **kwargs) -> Expense:
        with tenant_context(self.tenant.id):
            return ExpenseFactory(
                tenant=self.tenant,
                expense_category=self.category,
                created_by=kwargs.pop("created_by", self.user.pk),
                payment_method=kwargs.pop("payment_method", PaymentMethod.BANK_TRANSFER),
                **kwargs,
            )


class ExpenseCategoryTests(SpendTestCase):
    def test_a_category_must_map_to_an_expense_account(self) -> None:
        """The mirror of the fee-head rule: spend filed against an income
        account makes the income statement wrong in a way that still balances."""
        with self.assertRaises(DomainRuleViolation):
            services.assert_expense_category_account_is_expense(ledger_account=self.fee_income)

    def test_an_expense_account_is_accepted(self) -> None:
        services.assert_expense_category_account_is_expense(ledger_account=self.expense_account)

    def test_a_category_with_expenses_may_not_be_deleted(self) -> None:
        """Deleting frees `code` for reuse; an expense filed against the row
        must not silently lose its category to a new one wearing the same
        code."""
        self._expense()

        with (
            tenant_context(self.tenant.id),
            self.assertRaises(DomainRuleViolation) as caught,
        ):
            services.assert_expense_category_may_be_deleted(category=self.category)

        self.assertIn("cannot be deleted", str(caught.exception.detail))

    def test_a_category_with_a_budget_may_not_be_deleted(self) -> None:
        with tenant_context(self.tenant.id):
            BudgetFactory(tenant=self.tenant, expense_category=self.category)

        with (
            tenant_context(self.tenant.id),
            self.assertRaises(DomainRuleViolation) as caught,
        ):
            services.assert_expense_category_may_be_deleted(category=self.category)

        self.assertIn("cannot be deleted", str(caught.exception.detail))

    def test_an_unused_category_may_be_deleted(self) -> None:
        with tenant_context(self.tenant.id):
            services.assert_expense_category_may_be_deleted(category=self.category)


class ExpenseApprovalTests(SpendTestCase):
    def test_a_draft_expense_posts_nothing(self) -> None:
        self._expense()

        with tenant_context(self.tenant.id):
            self.assertEqual(
                LedgerEntry.objects.filter(reference_type=LedgerReferenceType.EXPENSE).count(),
                0,
            )

    def test_approval_posts_the_gross_amount_to_the_ledger(self) -> None:
        """Tax rides on the same expense account: §19 leaves the tenant tax
        regime unconfirmed, and inventing an input-tax account for a school
        whose jurisdiction may not have one is a guess an auditor has to
        unpick."""
        expense = self._expense(amount=Decimal("5000.00"), tax_amount=Decimal("250.00"))

        with tenant_context(self.tenant.id):
            services.submit_expense(expense=expense, actor_id=self.user.pk)
            services.decide_expense(expense=expense, approve=True, actor_id=self.approver.pk)
            lines = list(
                LedgerEntry.objects.filter(
                    reference_type=LedgerReferenceType.EXPENSE, reference_id=expense.pk
                )
            )

        debit = next(line for line in lines if line.debit)
        credit = next(line for line in lines if line.credit)
        self.assertEqual(debit.ledger_account_id, self.expense_account.pk)
        self.assertEqual(debit.debit, Decimal("5250.00"))
        self.assertEqual(credit.ledger_account_id, self.bank.pk)
        self.assertEqual(credit.credit, Decimal("5250.00"))

    def test_the_submitter_cannot_approve_their_own_expense(self) -> None:
        """§15 says so outright, and the check is in `services` for the reason
        the refund one is: the rule has to hold through any door."""
        expense = self._expense()

        with tenant_context(self.tenant.id):
            services.submit_expense(expense=expense, actor_id=self.user.pk)

            with self.assertRaises(DomainRuleViolation) as caught:
                services.decide_expense(expense=expense, approve=True, actor_id=self.user.pk)

        self.assertIn("cannot approve", str(caught.exception.detail))

    def test_whoever_submitted_another_persons_draft_cannot_approve_it(self) -> None:
        """B edits and submits A's draft: B made it ready, so B may not decide it.
        A third person still can."""
        expense = self._expense(created_by=self.approver.pk)
        submitter = self.user
        third = UserFactory(tenant=self.tenant)

        with tenant_context(self.tenant.id):
            submitted = services.submit_expense(expense=expense, actor_id=submitter.pk)
            self.assertEqual(submitted.submitted_by, submitter.pk)

            with self.assertRaises(DomainRuleViolation) as caught:
                services.decide_expense(expense=expense, approve=True, actor_id=submitter.pk)
            self.assertIn("created or submitted", str(caught.exception.detail))
            with self.assertRaises(DomainRuleViolation):
                services.decide_expense(expense=expense, approve=False, actor_id=submitter.pk)
            # The creator did not submit, but is still barred.
            with self.assertRaises(DomainRuleViolation):
                services.decide_expense(expense=expense, approve=True, actor_id=self.approver.pk)

            decision = services.decide_expense(expense=expense, approve=True, actor_id=third.pk)
        self.assertEqual(decision.expense.approved_by, third.pk)

    def test_a_submitter_who_is_not_the_creator_gets_422_through_the_api(self) -> None:
        expense = self._expense(created_by=self.approver.pk)
        self.assertEqual(self.client.post(f"/api/v1/expenses/{expense.pk}:submit").status_code, 200)

        response = self.client.post(f"/api/v1/expenses/{expense.pk}:approve")

        self.assertEqual(response.status_code, 422, response.content)
        self.assertIn("approved_by", str(response.json()))
        self.assertEqual(
            self.client.get(f"/api/v1/expenses/{expense.pk}").json()["data"]["submitted_by"],
            str(self.user.pk),
        )

    def test_a_draft_expense_cannot_be_approved_without_being_submitted(self) -> None:
        expense = self._expense()

        with (
            tenant_context(self.tenant.id),
            self.assertRaises(DomainRuleViolation),
        ):
            services.decide_expense(expense=expense, approve=True, actor_id=self.approver.pk)

    def test_a_rejected_expense_posts_nothing(self) -> None:
        expense = self._expense()

        with tenant_context(self.tenant.id):
            services.submit_expense(expense=expense, actor_id=self.user.pk)
            rejected = services.decide_expense(
                expense=expense, approve=False, actor_id=self.approver.pk
            ).expense
            postings = LedgerEntry.objects.filter(
                reference_type=LedgerReferenceType.EXPENSE, reference_id=expense.pk
            ).count()

        self.assertEqual(rejected.status, ExpenseStatus.REJECTED)
        self.assertEqual(postings, 0)

    def test_marking_paid_posts_nothing_further(self) -> None:
        """Approval already moved the money in the books; posting again would
        double-count it. The column exists so a school can tell committed from
        cleared."""
        expense = self._expense()

        with tenant_context(self.tenant.id):
            services.submit_expense(expense=expense, actor_id=self.user.pk)
            services.decide_expense(expense=expense, approve=True, actor_id=self.approver.pk)
            before = LedgerEntry.objects.count()
            paid = services.mark_expense_paid(expense=expense, actor_id=self.user.pk)
            after = LedgerEntry.objects.count()

        self.assertEqual(paid.status, ExpenseStatus.PAID)
        self.assertEqual(before, after)

    def test_only_an_approved_expense_can_be_paid(self) -> None:
        expense = self._expense()

        with (
            tenant_context(self.tenant.id),
            self.assertRaises(DomainRuleViolation),
        ):
            services.mark_expense_paid(expense=expense, actor_id=self.user.pk)

    def test_cash_credits_cash_and_a_transfer_credits_the_bank(self) -> None:
        cash_expense = self._expense(payment_method=PaymentMethod.CASH)

        with tenant_context(self.tenant.id):
            services.submit_expense(expense=cash_expense, actor_id=self.user.pk)
            services.decide_expense(expense=cash_expense, approve=True, actor_id=self.approver.pk)
            credit = LedgerEntry.objects.get(reference_id=cash_expense.pk, credit__gt=0)

        self.assertEqual(credit.ledger_account_id, self.cash.pk)


class ApprovalPaymentMethodTests(SpendTestCase):
    """An expense with no method gets one from its approver, and no other way (ADR-0076)."""

    def submitted(self, **kwargs) -> Expense:
        """Created and submitted by someone else, so ``self.client`` may approve it."""
        expense = self._expense(created_by=self.approver.pk, **kwargs)
        with tenant_context(self.tenant.id):
            return services.submit_expense(expense=expense, actor_id=self.approver.pk)

    def decide(self, expense: Expense, action: str = "approve", **body):
        return self.client.post(f"/api/v1/expenses/{expense.pk}:{action}", body, format="json")

    def credited_account(self, expense: Expense):
        with tenant_context(self.tenant.id):
            entry = LedgerEntry.objects.get(reference_id=expense.pk, credit__gt=0)
        return entry.ledger_account_id

    def audited_methods(self, expense: Expense) -> tuple[str | None, str | None]:
        """The method before and after, from the one approval entry."""
        with tenant_context(self.tenant.id):
            entry = AuditLog.objects.get(resource_id=expense.pk, action="approve")
        return entry.before["payment_method"], entry.after["payment_method"]

    def assert_refused(self, response, expense: Expense, *, status: int = 422) -> None:
        """Refused on ``payment_method``, with nothing saved or posted."""
        self.assertEqual(response.status_code, status, response.content)
        fields = [detail["field"] for detail in response.json()["error"]["details"]]
        self.assertEqual(fields, ["payment_method"])
        with tenant_context(self.tenant.id):
            method = expense.payment_method
            expense.refresh_from_db()
            self.assertEqual(
                (expense.status, expense.payment_method), (ExpenseStatus.SUBMITTED, method)
            )
            self.assertFalse(LedgerEntry.objects.filter(reference_id=expense.pk).exists())

    def test_approving_without_any_method_is_refused(self) -> None:
        expense = self.submitted(payment_method=None)

        self.assert_refused(self.decide(expense), expense)

    def test_the_method_the_approver_chooses_is_saved_and_decides_the_account(self) -> None:
        for method, account in (
            (PaymentMethod.CASH, self.cash),
            (PaymentMethod.CHEQUE, self.bank),
        ):
            with self.subTest(method=method):
                expense = self.submitted(payment_method=None)

                response = self.decide(expense, payment_method=method.value)

                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(response.json()["data"]["payment_method"], method.value)
                self.assertEqual(self.credited_account(expense), account.pk)
                self.assertEqual(self.audited_methods(expense), (None, method.value))

    def test_a_recorded_method_cannot_be_changed_at_approval(self) -> None:
        expense = self.submitted(payment_method=PaymentMethod.CASH)

        self.assert_refused(self.decide(expense, payment_method="bank_transfer"), expense)

        self.assertEqual(self.decide(expense, payment_method="cash").status_code, 200)
        self.assertEqual(self.credited_account(expense), self.cash.pk)
        self.assertEqual(self.audited_methods(expense), ("cash", "cash"))

    def test_the_audit_reads_the_recorded_method_under_the_lock(self) -> None:
        """Recorded after the view fetched the row, so it was not the approver's choice."""
        expense = self.submitted(payment_method=None)
        found = ExpenseViewSet.get_object

        def then_recorded(view):
            row = found(view)
            Expense.objects.filter(pk=row.pk).update(payment_method=PaymentMethod.CASH)
            return row

        with mock.patch.object(ExpenseViewSet, "get_object", then_recorded):
            response = self.decide(expense)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.audited_methods(expense), ("cash", "cash"))

    def test_the_fee_gateway_and_an_unknown_method_are_refused(self) -> None:
        expense = self.submitted(payment_method=None)

        self.assert_refused(self.decide(expense, payment_method="online_gateway"), expense)
        self.assert_refused(self.decide(expense, payment_method="barter"), expense, status=400)

    def test_the_creator_is_told_they_cannot_approve_before_being_asked_for_a_method(self) -> None:
        expense = self._expense(payment_method=None)
        with tenant_context(self.tenant.id):
            services.submit_expense(expense=expense, actor_id=self.user.pk)

        response = self.decide(expense)

        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(
            [detail["field"] for detail in response.json()["error"]["details"]], ["approved_by"]
        )

    def test_rejecting_needs_no_method(self) -> None:
        expense = self.submitted(payment_method=None)

        response = self.decide(expense, "reject")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["data"]["status"], "rejected")


class ExpenseCreatedByTests(SpendTestCase):
    def test_an_expense_exposes_who_created_it(self) -> None:
        expense = self._expense()

        response = self.client.get(f"/api/v1/expenses/{expense.pk}")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["data"]["created_by"], str(self.user.pk))

    def test_created_by_is_stamped_on_create_and_ignores_the_body(self) -> None:
        response = self.client.post(
            "/api/v1/expenses",
            {
                "expense_category": str(self.category.pk),
                "description": "Chalk",
                "amount": "100.00",
                "expense_date": "2026-09-15",
                "created_by": str(self.approver.pk),
            },
            format="json",
        )

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["data"]["created_by"], str(self.user.pk))


class ExpenseReversalTests(SpendTestCase):
    def _approved(self, **kwargs) -> Expense:
        expense = self._expense(**kwargs)
        with tenant_context(self.tenant.id):
            services.submit_expense(expense=expense, actor_id=self.user.pk)
            return services.decide_expense(
                expense=expense, approve=True, actor_id=self.approver.pk
            ).expense

    def test_reversing_posts_the_opposite_entries(self) -> None:
        """A reversal, never an edit: the original posting stays exactly as
        made and a new transaction moves the same amounts back."""
        expense = self._approved(amount=Decimal("500.00"))

        with tenant_context(self.tenant.id):
            services.reverse_expense(
                expense=expense, reason="Wrong category", actor_id=self.approver.pk
            )
            original_lines = list(
                LedgerEntry.objects.filter(
                    reference_type=LedgerReferenceType.EXPENSE, reference_id=expense.pk
                )
            )
            reversal_id = original_lines[0].reversed_by_transaction_id
            reversal_lines = list(LedgerEntry.objects.filter(transaction_id=reversal_id))

        self.assertTrue(
            all(line.reversed_by_transaction_id == reversal_id for line in original_lines)
        )
        self.assertEqual(
            sum(line.debit for line in reversal_lines), sum(line.credit for line in original_lines)
        )
        self.assertEqual(
            sum(line.credit for line in reversal_lines), sum(line.debit for line in original_lines)
        )

    def test_reversing_moves_the_expense_to_reversed(self) -> None:
        expense = self._approved()

        with tenant_context(self.tenant.id):
            reversed_expense = services.reverse_expense(
                expense=expense, reason="Duplicate submission", actor_id=self.approver.pk
            )

        self.assertEqual(reversed_expense.status, ExpenseStatus.REVERSED)

    def test_a_paid_expense_may_also_be_reversed(self) -> None:
        expense = self._approved()
        with tenant_context(self.tenant.id):
            services.mark_expense_paid(expense=expense, actor_id=self.approver.pk)

            reversed_expense = services.reverse_expense(
                expense=expense, reason="Refunded by the vendor", actor_id=self.approver.pk
            )

        self.assertEqual(reversed_expense.status, ExpenseStatus.REVERSED)

    def test_a_draft_expense_cannot_be_reversed(self) -> None:
        """Nothing has posted yet — there is nothing to reverse."""
        expense = self._expense()

        with (
            tenant_context(self.tenant.id),
            self.assertRaises(DomainRuleViolation) as caught,
        ):
            services.reverse_expense(
                expense=expense, reason="Changed my mind", actor_id=self.user.pk
            )

        self.assertIn("can be reversed", str(caught.exception.detail))

    def test_reversing_requires_a_reason(self) -> None:
        expense = self._approved()

        with (
            tenant_context(self.tenant.id),
            self.assertRaises(DomainRuleViolation),
        ):
            services.reverse_expense(expense=expense, reason="   ", actor_id=self.approver.pk)

    def test_reversing_twice_finds_nothing_new_to_reverse(self) -> None:
        """The second reversal's own status check refuses before it ever looks
        for a posting to undo."""
        expense = self._approved()
        with tenant_context(self.tenant.id):
            services.reverse_expense(
                expense=expense, reason="First reversal", actor_id=self.approver.pk
            )

        with (
            tenant_context(self.tenant.id),
            self.assertRaises(DomainRuleViolation) as caught,
        ):
            services.reverse_expense(
                expense=expense, reason="Second attempt", actor_id=self.approver.pk
            )

        self.assertIn("can be reversed", str(caught.exception.detail))


class BudgetTests(SpendTestCase):
    def test_a_budget_needs_exactly_one_target(self) -> None:
        """A budget against both an account and a category is double-counted by
        the variance report; one against neither describes nothing."""
        from django.db import IntegrityError, transaction

        with (
            tenant_context(self.tenant.id),
            transaction.atomic(),
            self.assertRaises(IntegrityError),
        ):
            BudgetFactory(
                tenant=self.tenant,
                ledger_account=self.expense_account,
                expense_category=self.category,
            )

    def test_a_draft_budget_is_absent_from_the_variance_report(self) -> None:
        """A draft is a proposal. Reporting against one would show a school
        measuring itself against a figure nobody signed off."""
        with tenant_context(self.tenant.id):
            BudgetFactory(tenant=self.tenant, ledger_account=self.expense_account)
            from apps.fees_finance.models import Budget

            rows = reports.budget_variance(Budget.objects.alive())

        self.assertEqual(rows, [])

    def test_an_approved_budget_reports_its_variance_from_posted_entries(self) -> None:
        """The reason the ledger is the source of truth: a reversed or rejected
        expense stops counting automatically, where summing expense rows would
        need every report to know each document's lifecycle."""
        expense = self._expense(amount=Decimal("25000.00"))

        with tenant_context(self.tenant.id):
            services.submit_expense(expense=expense, actor_id=self.user.pk)
            services.decide_expense(expense=expense, approve=True, actor_id=self.approver.pk)
            budget = BudgetFactory(
                tenant=self.tenant,
                ledger_account=self.expense_account,
                amount=Decimal("100000.00"),
            )
            services.approve_budget(budget=budget, actor_id=self.approver.pk)

            from apps.fees_finance.models import Budget

            rows = reports.budget_variance(Budget.objects.alive(), as_of=datetime.date(2027, 3, 31))

        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["budgeted"], Decimal("100000.00"))
        self.assertEqual(rows[0]["actual"], Decimal("25000.00"))
        self.assertEqual(rows[0]["variance"], Decimal("75000.00"))
        self.assertEqual(rows[0]["utilisation_percent"], Decimal("25.00"))

    def test_a_rejected_expense_does_not_count_against_a_budget(self) -> None:
        expense = self._expense(amount=Decimal("25000.00"))

        with tenant_context(self.tenant.id):
            services.submit_expense(expense=expense, actor_id=self.user.pk)
            services.decide_expense(expense=expense, approve=False, actor_id=self.approver.pk)
            budget = BudgetFactory(tenant=self.tenant, ledger_account=self.expense_account)
            services.approve_budget(budget=budget, actor_id=self.approver.pk)

            from apps.fees_finance.models import Budget

            rows = reports.budget_variance(Budget.objects.alive(), as_of=datetime.date(2027, 3, 31))

        self.assertEqual(rows[0]["actual"], Decimal("0.00"))

    def test_a_category_budget_resolves_through_its_account(self) -> None:
        """§15 allows either target, and both have to reach the same postings."""
        expense = self._expense(amount=Decimal("10000.00"))

        with tenant_context(self.tenant.id):
            services.submit_expense(expense=expense, actor_id=self.user.pk)
            services.decide_expense(expense=expense, approve=True, actor_id=self.approver.pk)
            budget = BudgetFactory(
                tenant=self.tenant,
                expense_category=self.category,
                amount=Decimal("50000.00"),
            )
            services.approve_budget(budget=budget, actor_id=self.approver.pk)

            from apps.fees_finance.models import Budget

            rows = reports.budget_variance(Budget.objects.alive(), as_of=datetime.date(2027, 3, 31))

        self.assertEqual(rows[0]["actual"], Decimal("10000.00"))

    def test_two_budgets_on_one_account_in_different_periods_keep_their_own_actual(self) -> None:
        """The bug a fix keyed `budget_variance` on `(account, period)` to
        close: two budgets can legitimately share an account with different
        periods — the unique constraint only requires the *pair* to be
        unique — and pooling every account's spend into one date range would
        hand a first-half budget the same actual as a second-half one on the
        same account.
        """
        first_half = self._expense(
            amount=Decimal("10000.00"), expense_date=datetime.date(2026, 6, 1)
        )
        second_half = self._expense(
            amount=Decimal("15000.00"), expense_date=datetime.date(2026, 11, 1)
        )

        with tenant_context(self.tenant.id):
            services.submit_expense(expense=first_half, actor_id=self.user.pk)
            services.decide_expense(expense=first_half, approve=True, actor_id=self.approver.pk)
            services.submit_expense(expense=second_half, actor_id=self.user.pk)
            services.decide_expense(expense=second_half, approve=True, actor_id=self.approver.pk)

            first_budget = BudgetFactory(
                tenant=self.tenant,
                ledger_account=self.expense_account,
                amount=Decimal("50000.00"),
                period_start=datetime.date(2026, 4, 1),
                period_end=datetime.date(2026, 9, 30),
            )
            second_budget = BudgetFactory(
                tenant=self.tenant,
                ledger_account=self.expense_account,
                amount=Decimal("50000.00"),
                period_start=datetime.date(2026, 10, 1),
                period_end=datetime.date(2027, 3, 31),
            )
            services.approve_budget(budget=first_budget, actor_id=self.approver.pk)
            services.approve_budget(budget=second_budget, actor_id=self.approver.pk)

            from apps.fees_finance.models import Budget

            rows = {
                row["budget_id"]: row
                for row in reports.budget_variance(
                    Budget.objects.alive(), as_of=datetime.date(2027, 3, 31)
                )
            }

        self.assertEqual(rows[str(first_budget.pk)]["actual"], Decimal("10000.00"))
        self.assertEqual(rows[str(second_budget.pk)]["actual"], Decimal("15000.00"))

    def test_two_campus_budgets_on_one_account_and_period_keep_their_own_actual(self) -> None:
        """`ledger_entries` carries no campus column, but every expense-origin
        posting names the `Expense` it came from, and `Expense.campus`
        already does. Two campus-scoped budgets on the same account and
        period (the unique constraint allows exactly that, differentiated by
        `campus_id`) each see only the spend from expenses filed against
        their own campus, not the account's tenant-wide total.
        """
        from apps.fees_finance.tests.factories import CampusFactory

        main_expense = self._expense(
            amount=Decimal("10000.00"), expense_date=datetime.date(2026, 6, 1), campus=self.campus
        )
        other_campus = CampusFactory(tenant=self.tenant)
        other_expense = self._expense(
            amount=Decimal("4000.00"), expense_date=datetime.date(2026, 7, 1), campus=other_campus
        )

        with tenant_context(self.tenant.id):
            services.submit_expense(expense=main_expense, actor_id=self.user.pk)
            services.decide_expense(expense=main_expense, approve=True, actor_id=self.approver.pk)
            services.submit_expense(expense=other_expense, actor_id=self.user.pk)
            services.decide_expense(expense=other_expense, approve=True, actor_id=self.approver.pk)

            main_budget = BudgetFactory(
                tenant=self.tenant,
                ledger_account=self.expense_account,
                campus=self.campus,
                amount=Decimal("50000.00"),
            )
            other_budget = BudgetFactory(
                tenant=self.tenant,
                ledger_account=self.expense_account,
                campus=other_campus,
                amount=Decimal("50000.00"),
            )
            services.approve_budget(budget=main_budget, actor_id=self.approver.pk)
            services.approve_budget(budget=other_budget, actor_id=self.approver.pk)

            from apps.fees_finance.models import Budget

            rows = {
                row["budget_id"]: row
                for row in reports.budget_variance(
                    Budget.objects.alive(), as_of=datetime.date(2027, 3, 31)
                )
            }

        self.assertEqual(rows[str(main_budget.pk)]["actual"], Decimal("10000.00"))
        self.assertEqual(rows[str(other_budget.pk)]["actual"], Decimal("4000.00"))

    def test_a_reversed_campus_expense_stops_counting_against_its_campus_budget(self) -> None:
        """The same guarantee the tenant-wide figure has — a reversed expense
        stops counting — must hold per campus too. A reversal posts under its
        own new `transaction_id` and only points back at the original through
        `reference_id`, so this is the case that would silently break if that
        correlation were missed.
        """
        expense = self._expense(
            amount=Decimal("10000.00"), expense_date=datetime.date(2026, 6, 1), campus=self.campus
        )

        with tenant_context(self.tenant.id):
            services.submit_expense(expense=expense, actor_id=self.user.pk)
            services.decide_expense(expense=expense, approve=True, actor_id=self.approver.pk)
            services.reverse_expense(
                expense=expense, reason="Wrong category", actor_id=self.approver.pk
            )

            budget = BudgetFactory(
                tenant=self.tenant,
                ledger_account=self.expense_account,
                campus=self.campus,
                amount=Decimal("50000.00"),
            )
            services.approve_budget(budget=budget, actor_id=self.approver.pk)

            from apps.fees_finance.models import Budget

            rows = reports.budget_variance(Budget.objects.alive(), as_of=datetime.date(2027, 3, 31))

        self.assertEqual(rows[0]["actual"], Decimal("0.00"))

    def test_two_budgets_for_one_target_and_period_collide(self) -> None:
        """NULLS NOT DISTINCT: a tenant-wide budget has `campus_id IS NULL`, and
        two of those for one account is the double-count this exists to stop."""
        from django.db import IntegrityError, transaction

        with tenant_context(self.tenant.id):
            BudgetFactory(tenant=self.tenant, ledger_account=self.expense_account)

        with (
            tenant_context(self.tenant.id),
            transaction.atomic(),
            self.assertRaises(IntegrityError),
        ):
            BudgetFactory(tenant=self.tenant, ledger_account=self.expense_account)

    def test_a_variance_report_is_a_bounded_number_of_queries(self) -> None:
        """Two queries — the budgets, then one aggregate over every account
        they name. One query per budget is the shape that makes a year-end
        review time out."""
        from apps.fees_finance.models import Budget

        with tenant_context(self.tenant.id):
            for index in range(6):
                account = expense_account(self.tenant, code=f"52{index:02d}")
                budget = BudgetFactory(tenant=self.tenant, ledger_account=account, name=f"B{index}")
                services.approve_budget(budget=budget, actor_id=self.approver.pk)

        with tenant_context(self.tenant.id), self.assertNumQueries(2):
            reports.budget_variance(Budget.objects.alive(), as_of=datetime.date(2027, 3, 31))

    def test_campus_attribution_is_also_a_bounded_number_of_queries(self) -> None:
        """`_campus_expense_spend` fetches every relevant entry once and does
        the campus correlation in Python — asserted here the same way the
        tenant-wide path is above: the query count must not grow with the
        number of expenses, or a school with a year of campus-scoped spend
        turns a budget review into a timeout the same way one query per
        budget would.
        """
        from apps.fees_finance.models import Budget

        with tenant_context(self.tenant.id):
            budget = BudgetFactory(
                tenant=self.tenant,
                ledger_account=self.expense_account,
                campus=self.campus,
                name="Campus budget",
            )
            services.approve_budget(budget=budget, actor_id=self.approver.pk)
            expense = self._expense(amount=Decimal("100.00"), campus=self.campus)
            services.submit_expense(expense=expense, actor_id=self.user.pk)
            services.decide_expense(expense=expense, approve=True, actor_id=self.approver.pk)

        with tenant_context(self.tenant.id), CaptureQueriesContext(connection) as few:
            reports.budget_variance(Budget.objects.alive(), as_of=datetime.date(2027, 3, 31))

        with tenant_context(self.tenant.id):
            for _ in range(5):
                expense = self._expense(amount=Decimal("100.00"), campus=self.campus)
                services.submit_expense(expense=expense, actor_id=self.user.pk)
                services.decide_expense(expense=expense, approve=True, actor_id=self.approver.pk)

        with tenant_context(self.tenant.id), CaptureQueriesContext(connection) as many:
            reports.budget_variance(Budget.objects.alive(), as_of=datetime.date(2027, 3, 31))

        self.assertEqual(len(many.captured_queries), len(few.captured_queries))
