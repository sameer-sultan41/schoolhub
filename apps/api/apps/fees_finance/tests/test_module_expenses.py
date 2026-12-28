"""Expenses another module hands to finance (ADR-0046), and the receipt download route.

`record_module_expense` is driven directly, for the rules every calling module shares; the
calls inventory makes are tested in `inventory_assets/asset_maintenance`. The approval, edit
and receipt cases go through the API or `decide_expense`, as finance's users do.
"""

from __future__ import annotations

import datetime
import uuid
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.test import TransactionTestCase
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from apps.fees_finance import services
from apps.fees_finance.models import (
    Expense,
    ExpenseStatus,
    LedgerEntry,
    LedgerReferenceType,
    PaymentMethod,
)
from apps.fees_finance.tests.base import FEATURE
from apps.fees_finance.tests.concurrency import call_in_thread
from apps.fees_finance.tests.factories import (
    CampusFactory,
    ExpenseCategoryFactory,
    ExpenseFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    disable_feature,
    enable_feature,
    expense_account,
    grant,
)
from apps.fees_finance.tests.test_spend import SpendTestCase
from apps.fees_finance.uploads import EXPENSE_RECEIPT, RECEIPT_PURPOSES_BEFORE_GATING
from core.api.exceptions import DomainRuleViolation
from core.audit.models import AuditLog
from core.files.models import File, FileStatus
from core.files.purposes import registry as upload_purposes
from core.files.tests.factories import FileFactory
from core.rbac.impersonation import LiveGrant, bind_impersonation, unbind_impersonation
from core.rbac.models import RecordScope
from core.tenancy.context import tenant_atomic, tenant_context
from core.tenancy.tests.concurrency import LOCK_WAIT_SECONDS, LockWaitMixin

SOURCE_MODULE = "inventory_assets"
# A medical note, which only attendance's own route may sign.
GATED_PURPOSE = "attendance.leave-attachment"


def expense_values(**overrides) -> dict:
    """What a caller passes, without the tenant, category, actor and source."""
    return {
        "campus_id": None,
        "vendor_name": "Paper Co",
        "description": "Invoice INV-7",
        "amount": Decimal("900.00"),
        "tax_amount": Decimal("100.00"),
        "expense_date": datetime.date(2026, 9, 15),
        "payment_method": PaymentMethod.CASH,
        "receipt_file": None,
        **overrides,
    }


class ModuleExpenseTestCase(SpendTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.source = uuid.uuid4()

    def record(self, **overrides) -> Expense:
        values = {
            "tenant_id": self.tenant.id,
            "source_module": SOURCE_MODULE,
            "source_reference": self.source,
            "expense_category_id": self.category.pk,
            "actor_id": self.user.pk,
            **expense_values(),
            **overrides,
        }
        with tenant_context(self.tenant.id):
            return services.record_module_expense(**values)

    def body(self, **extra) -> dict:
        """A `POST /expenses` body."""
        return {
            "expense_category": str(self.category.pk),
            "description": "Chalk",
            "amount": "100.00",
            "expense_date": "2026-09-15",
            **extra,
        }

    def refused(self, **overrides) -> dict:
        """The detail of the refusal."""
        with self.assertRaises(DomainRuleViolation) as caught:
            self.record(**overrides)
        return caught.exception.detail

    def decide(self, expense: Expense, *, approve: bool, actor_id: uuid.UUID) -> Expense:
        with tenant_context(self.tenant.id):
            return services.decide_expense(
                expense=expense, approve=approve, actor_id=actor_id
            ).expense

    def postings(self, expense: Expense) -> list[LedgerEntry]:
        with tenant_context(self.tenant.id):
            return list(
                LedgerEntry.objects.filter(
                    reference_type=LedgerReferenceType.EXPENSE, reference_id=expense.pk
                )
            )


class RecordModuleExpenseTests(ModuleExpenseTestCase):
    def test_module_expense_is_submitted_not_approved(self) -> None:
        expense = self.record()

        self.assertEqual(expense.status, ExpenseStatus.SUBMITTED)
        self.assertEqual(expense.submitted_by, self.user.pk)
        self.assertEqual(self.postings(expense), [])
        # The control: the same query finds the lines once finance approves.
        self.decide(expense, approve=True, actor_id=self.approver.pk)
        self.assertEqual(sum(line.debit for line in self.postings(expense)), Decimal("1000.00"))

    def test_repeat_call_returns_the_same_expense(self) -> None:
        first = self.record()

        second = self.record()

        self.assertEqual(second.pk, first.pk)

    def test_a_repeat_call_may_pass_the_category_id_as_text(self) -> None:
        first = self.record()

        second = self.record(expense_category_id=str(self.category.pk))

        self.assertEqual(second.pk, first.pk)

    def test_a_repeat_call_still_succeeds_after_the_category_is_deactivated(self) -> None:
        first = self.record()
        with tenant_context(self.tenant.id):
            self.category.is_active = False
            self.category.save(update_fields=["is_active"])

        self.assertEqual(self.record().pk, first.pk)

    def test_repeat_call_with_a_different_amount_is_refused(self) -> None:
        self.record()

        self.assertIn("source_reference", self.refused(amount=Decimal("901.00")))

    def test_repeat_call_with_another_category_tax_or_payment_method_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            other_category = ExpenseCategoryFactory(
                tenant=self.tenant, ledger_account=self.expense_account
            )
        self.record()

        for change in (
            {"expense_category_id": other_category.pk},
            {"tax_amount": Decimal("99.00")},
            {"payment_method": PaymentMethod.BANK_TRANSFER},
        ):
            with self.subTest(change=change):
                self.assertIn("source_reference", self.refused(**change))

    def test_a_repeat_call_without_a_method_matches_any_recorded_one(self) -> None:
        """Whether it was sent, chosen by the approver, or is still missing."""
        sent = self.record(payment_method=PaymentMethod.CASH)
        self.assertEqual(self.record(payment_method=None).pk, sent.pk)

        self.source = uuid.uuid4()
        unpaid = self.record(payment_method=None)
        self.assertEqual(self.record(payment_method=None).pk, unpaid.pk)

        with tenant_context(self.tenant.id):
            services.decide_expense(
                expense=unpaid,
                approve=True,
                actor_id=self.approver.pk,
                payment_method=PaymentMethod.CASH,
            )
        self.assertEqual(self.record(payment_method=None).pk, unpaid.pk)

    def test_a_repeat_call_that_adds_a_method_is_refused(self) -> None:
        self.record(payment_method=None)

        self.assertIn("source_reference", self.refused(payment_method=PaymentMethod.CASH))

    def test_cash_expense_credits_cash_on_approval(self) -> None:
        expense = self.record(payment_method=PaymentMethod.CASH)

        self.decide(expense, approve=True, actor_id=self.approver.pk)

        (credit,) = [line for line in self.postings(expense) if line.credit > 0]
        self.assertEqual(credit.ledger_account_id, self.cash.pk)

    def test_a_rejected_expense_can_be_replaced_and_a_live_one_cannot(self) -> None:
        first = self.record()
        with (
            tenant_context(self.tenant.id),
            self.assertRaises(IntegrityError) as caught,
            transaction.atomic(),
        ):
            ExpenseFactory(
                tenant=self.tenant,
                expense_category=self.category,
                source_module=SOURCE_MODULE,
                source_reference=self.source,
            )
        self.assertIn("expenses_source_unique", str(caught.exception))

        self.decide(first, approve=False, actor_id=self.approver.pk)
        replacement = self.record(amount=Decimal("950.00"))

        self.assertNotEqual(replacement.pk, first.pk)
        self.assertEqual(replacement.amount, Decimal("950.00"))

    def test_a_reversed_expense_can_be_replaced(self) -> None:
        first = self.decide(self.record(), approve=True, actor_id=self.approver.pk)
        with tenant_context(self.tenant.id):
            services.reverse_expense(
                expense=first, reason="Wrong amount", actor_id=self.approver.pk
            )

        self.assertNotEqual(self.record(amount=Decimal("950.00")).pk, first.pk)

    def test_the_recording_user_cannot_approve_it(self) -> None:
        expense = self.record()

        with self.assertRaises(DomainRuleViolation) as caught:
            self.decide(expense, approve=True, actor_id=self.user.pk)

        self.assertIn("approved_by", caught.exception.detail)

    def test_category_from_another_tenant_is_refused(self) -> None:
        other = TenantFactory()
        account = expense_account(other, code="5100")
        with tenant_context(other.id):
            foreign = ExpenseCategoryFactory(tenant=other, ledger_account=account)

        self.assertIn("expense_category", self.refused(expense_category_id=foreign.pk))

    def test_campus_and_receipt_from_another_tenant_are_refused(self) -> None:
        other = TenantFactory()
        with tenant_context(other.id):
            campus = CampusFactory(tenant=other)
            file = FileFactory(tenant=other)

        self.assertIn("campus", self.refused(campus_id=campus.pk))
        self.assertIn("receipt_file", self.refused(receipt_file=file))

    def test_an_unfinished_upload_is_refused_as_a_receipt(self) -> None:
        with tenant_context(self.tenant.id):
            file = FileFactory(tenant=self.tenant, status=FileStatus.PENDING)

        self.assertIn("receipt_file", self.refused(receipt_file=file))

    def test_values_the_expense_form_refuses_are_refused_here_too(self) -> None:
        for field, value in (
            ("amount", Decimal("0.00")),
            ("tax_amount", Decimal("-1.00")),
            ("payment_method", PaymentMethod.ONLINE_GATEWAY),
            ("payment_method", "barter"),
            ("description", "  "),
            ("vendor_name", "x" * 161),
        ):
            with self.subTest(field=field, value=value):
                self.assertEqual(list(self.refused(**{field: value})), [field])

    def test_refused_when_finance_is_off(self) -> None:
        disable_feature(self.tenant, FEATURE)

        with self.assertRaises(services.FinanceDisabled) as caught:
            self.record()

        self.assertEqual(caught.exception.status_code, 422)

    def test_the_audit_row_names_the_recording_user(self) -> None:
        expense = self.record()

        with tenant_context(self.tenant.id):
            row = AuditLog.objects.get(resource_id=expense.pk, action="create")

        self.assertEqual(row.actor_id, self.user.pk)
        self.assertIsNone(row.impersonated_by)
        self.assertEqual(row.after["source_reference"], str(self.source))

    def test_the_audit_row_shows_whether_the_module_sent_a_method(self) -> None:
        for method in (PaymentMethod.CASH, None):
            with self.subTest(method=method):
                expense = self.record(payment_method=method, source_reference=uuid.uuid4())

                with tenant_context(self.tenant.id):
                    row = AuditLog.objects.get(resource_id=expense.pk, action="create")
                self.assertEqual(row.after["payment_method"], method)

    def test_the_audit_row_names_the_operator_impersonating_the_user(self) -> None:
        live = LiveGrant(
            grant_id=uuid.uuid4(),
            operator_id=uuid.uuid4(),
            operator_name="",
            expires_at=timezone.now() + datetime.timedelta(minutes=5),
        )
        token = bind_impersonation(live)
        try:
            expense = self.record()
        finally:
            unbind_impersonation(token)

        with tenant_context(self.tenant.id):
            row = AuditLog.objects.get(resource_id=expense.pk, action="create")

        self.assertEqual(row.actor_id, self.user.pk)
        self.assertEqual(row.impersonated_by, live.operator_id)


class ExpenseSourceTests(ModuleExpenseTestCase):
    def test_two_manual_expenses_without_a_source_do_not_collide(self) -> None:
        for _ in range(2):
            response = self.client.post("/api/v1/expenses", self.body(), format="json")

            self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.content)

    def test_a_source_sent_by_a_client_is_ignored(self) -> None:
        response = self.client.post(
            "/api/v1/expenses",
            self.body(source_module=SOURCE_MODULE, source_reference=str(self.source)),
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.content)
        self.assertIsNone(response.json()["data"]["source_module"])
        self.assertIsNone(response.json()["data"]["source_reference"])

    def test_the_database_refuses_half_a_source(self) -> None:
        expense = self._expense()

        for half in ({"source_module": SOURCE_MODULE}, {"source_reference": self.source}):
            with (
                self.subTest(half=half),
                tenant_context(self.tenant.id),
                self.assertRaises(IntegrityError) as caught,
                transaction.atomic(),
            ):
                Expense.objects.filter(pk=expense.pk).update(**half)
            self.assertIn("expenses_source_is_complete", str(caught.exception))

    def test_a_module_expense_cannot_be_edited_through_the_api(self) -> None:
        expense = self.record()

        response = self.client.patch(
            f"/api/v1/expenses/{expense.pk}", {"amount": "1.00"}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.content)


class ExpenseReceiptTests(ModuleExpenseTestCase):
    def setUp(self) -> None:
        super().setUp()
        with tenant_context(self.tenant.id):
            self.file = FileFactory(tenant=self.tenant)
        self.viewer = UserFactory(tenant=self.tenant)
        self.viewer_client = APIClient()
        authenticate(self.viewer_client, self.viewer)

    def open_receipt(self, expense: Expense):
        return self.viewer_client.get(f"/api/v1/expenses/{expense.pk}/receipt")

    def test_receipt_file_opens_with_the_expense_view_key_only(self) -> None:
        expense = self.record(receipt_file=self.file)
        with tenant_context(self.tenant.id):
            grant(self.viewer, "fees.expense.create", "fees.expense.approve", "fees.ledger.view")
        self.assertEqual(self.open_receipt(expense).status_code, status.HTTP_403_FORBIDDEN)

        with tenant_context(self.tenant.id):
            grant(self.viewer, "fees.expense.view")
        response = self.open_receipt(expense)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        self.assertTrue(response.json()["data"]["download_url"])

    def test_an_expense_without_a_receipt_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            grant(self.viewer, "fees.expense.view")

        self.assertEqual(self.open_receipt(self.record()).status_code, status.HTTP_404_NOT_FOUND)

    def test_a_receipt_of_a_campus_outside_the_viewers_scope_is_404(self) -> None:
        with tenant_context(self.tenant.id):
            other_campus = CampusFactory(tenant=self.tenant)
            grant(
                self.viewer,
                "fees.expense.view",
                scope=RecordScope.CAMPUS,
                scope_ref=self.campus.pk,
            )
        own = self.record(campus_id=self.campus.pk, receipt_file=self.file)
        outside = self.record(
            campus_id=other_campus.pk, receipt_file=self.file, source_reference=uuid.uuid4()
        )

        self.assertEqual(self.open_receipt(own).status_code, status.HTTP_200_OK)
        self.assertEqual(self.open_receipt(outside).status_code, status.HTTP_404_NOT_FOUND)

    def test_a_module_gated_receipt_opens_only_on_a_module_expense(self) -> None:
        with tenant_context(self.tenant.id):
            grant(self.viewer, "fees.expense.view")
            gated = FileFactory(tenant=self.tenant, purpose=GATED_PURPOSE)
        from_module = self.record(receipt_file=gated)
        # Written directly: a row saved before the form checked the file.
        by_hand = self._expense(receipt_file=gated)

        self.assertEqual(self.open_receipt(from_module).status_code, status.HTTP_200_OK)
        self.assertEqual(self.open_receipt(by_hand).status_code, status.HTTP_404_NOT_FOUND)

    def test_a_receipt_attached_before_its_purpose_was_gated_still_opens(self) -> None:
        """Stored rows only: `ExpenseReceiptFormTests` shows the form refusing a new one."""
        self.assertLessEqual(RECEIPT_PURPOSES_BEFORE_GATING, upload_purposes.module_gated_keys())
        with tenant_context(self.tenant.id):
            grant(self.viewer, "fees.expense.view")
            stored = [
                FileFactory(tenant=self.tenant, purpose=purpose)
                for purpose in ("student.document", "fees.receipt")
            ]

        for file in stored:
            with self.subTest(purpose=file.purpose):
                response = self.open_receipt(self._expense(receipt_file=file))

                self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)

    def test_an_ordinary_receipt_opens_on_a_manual_expense(self) -> None:
        with tenant_context(self.tenant.id):
            grant(self.viewer, "fees.expense.view")

        response = self.open_receipt(self._expense(receipt_file=self.file))

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)


class ExpenseReceiptFormTests(ModuleExpenseTestCase):
    """Which files `POST` and `PATCH /expenses` accept as `receipt_file` (L29)."""

    def setUp(self) -> None:
        super().setUp()
        self.receipt = self.upload()
        self.gated = self.upload(purpose=GATED_PURPOSE)
        self.unfinished = self.upload(status=FileStatus.PENDING)

    def upload(self, **fields) -> File:
        values = {"purpose": EXPENSE_RECEIPT.key, "created_by": self.user.pk, **fields}
        with tenant_context(self.tenant.id):
            return FileFactory(tenant=self.tenant, **values)

    def create(self, file_id: uuid.UUID | str):
        return self.client.post(
            "/api/v1/expenses", self.body(receipt_file=str(file_id)), format="json"
        )

    def change(self, expense: Expense, file_id: uuid.UUID):
        return self.client.patch(
            f"/api/v1/expenses/{expense.pk}", {"receipt_file": str(file_id)}, format="json"
        )

    def assert_receipt_refused(self, response) -> None:
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.content)
        fields = [entry["field"] for entry in response.json()["error"]["details"]]
        self.assertEqual(fields, ["receipt_file"])

    def test_the_callers_own_receipt_is_accepted_on_create_and_on_change(self) -> None:
        created = self.create(self.receipt.pk)
        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.content)
        self.assertEqual(created.json()["data"]["receipt_file"], str(self.receipt.pk))

        changed = self.change(self._expense(), self.receipt.pk)
        self.assertEqual(changed.status_code, status.HTTP_200_OK, changed.content)
        self.assertEqual(changed.json()["data"]["receipt_file"], str(self.receipt.pk))

    def test_a_receipt_can_be_removed(self) -> None:
        expense = self._expense(receipt_file=self.receipt)

        response = self.client.patch(
            f"/api/v1/expenses/{expense.pk}", {"receipt_file": None}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        self.assertIsNone(response.json()["data"]["receipt_file"])

    def test_an_uploaded_receipt_opens_from_its_expense_and_not_from_files(self) -> None:
        created = self.create(self.receipt.pk)
        with tenant_context(self.tenant.id):
            grant(self.user, "fees.expense.view", "platform.file.view")

        opened = self.client.get(f"/api/v1/expenses/{created.json()['data']['id']}/receipt")
        generic = self.client.post(f"/api/v1/files/{self.receipt.pk}:download")

        self.assertEqual(opened.status_code, status.HTTP_200_OK, opened.content)
        self.assertTrue(opened.json()["data"]["download_url"])
        self.assertEqual(generic.status_code, status.HTTP_404_NOT_FOUND)

    def test_a_colleagues_receipt_is_refused(self) -> None:
        with tenant_context(self.tenant.id):
            colleague = UserFactory(tenant=self.tenant)
        theirs = self.upload(created_by=colleague.pk)

        self.assert_receipt_refused(self.create(theirs.pk))
        self.assert_receipt_refused(self.change(self._expense(), theirs.pk))

    def test_the_receipt_an_expense_already_has_can_be_sent_back(self) -> None:
        """An older row's file has another purpose, and may be a colleague's."""
        with tenant_context(self.tenant.id):
            stored = FileFactory(tenant=self.tenant)

        response = self.change(self._expense(receipt_file=stored), stored.pk)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)

    def test_a_file_of_another_kind_is_refused_on_create(self) -> None:
        for purpose in (GATED_PURPOSE, "student.document", "fees.report-export", "school.logo"):
            with self.subTest(purpose=purpose):
                self.assert_receipt_refused(self.create(self.upload(purpose=purpose).pk))

    def test_a_module_gated_file_is_refused_on_change(self) -> None:
        expense = self._expense(receipt_file=self.receipt)

        self.assert_receipt_refused(self.change(expense, self.gated.pk))

        with tenant_context(self.tenant.id):
            expense.refresh_from_db()
        self.assertEqual(expense.receipt_file_id, self.receipt.pk)

    def test_an_unfinished_upload_is_refused_on_create_and_on_change(self) -> None:
        self.assert_receipt_refused(self.create(self.unfinished.pk))
        self.assert_receipt_refused(self.change(self._expense(), self.unfinished.pk))

    def test_a_gated_file_is_refused_in_the_words_used_for_an_unknown_one(self) -> None:
        unknown = uuid.uuid4()

        def issue(sent_id: str) -> str:
            (detail,) = self.create(sent_id).json()["error"]["details"]
            return detail["issue"].replace(sent_id, "<id>")

        self.assertEqual(issue(str(self.gated.pk)), issue(str(unknown)))
        # Without hyphens: a normalised id in the reply would show that the file exists.
        self.assertEqual(issue(self.gated.pk.hex), issue(unknown.hex))


class SimultaneousModuleExpenseTests(LockWaitMixin, TransactionTestCase):
    """Two first calls for one source, each on its own connection (L30).

    `TransactionTestCase`, as in `website_cms/pages/tests/test_concurrency.py`: the second
    call has to run while the first is uncommitted.
    """

    def setUp(self) -> None:
        super().setUp()
        self.tenant = TenantFactory()
        self.source = uuid.uuid4()
        with tenant_atomic(self.tenant.id):
            enable_feature(self.tenant, FEATURE)
            self.user = UserFactory(tenant=self.tenant)
            self.category = ExpenseCategoryFactory(
                tenant=self.tenant, ledger_account=expense_account(self.tenant, code="5100")
            )

    def record(self, source: uuid.UUID) -> Expense:
        return services.record_module_expense(
            tenant_id=self.tenant.id,
            source_module=SOURCE_MODULE,
            source_reference=source,
            expense_category_id=self.category.pk,
            actor_id=self.user.pk,
            **expense_values(),
        )

    def test_simultaneous_first_calls_create_one_expense_and_no_number_gap(self) -> None:
        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(self.tenant.id):
                first = self.record(self.source)
                contending = pool.submit(
                    call_in_thread, self.tenant.id, lambda: self.record(self.source)
                )
                self.wait_until_blocked(contending)
            second = contending.result(timeout=LOCK_WAIT_SECONDS)

        self.assertEqual(second.pk, first.pk)
        with tenant_atomic(self.tenant.id):
            following = self.record(uuid.uuid4())
        self.assertEqual(
            int(following.expense_no.rsplit("-", 1)[1]), int(first.expense_no.rsplit("-", 1)[1]) + 1
        )
