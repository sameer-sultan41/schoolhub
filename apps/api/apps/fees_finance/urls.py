"""Routes for the fees-finance module — fees-finance.md §16.

Explicit `path()` entries come before `*router.urls` so a colon-action is not
swallowed by the router's detail pattern (`fee-structures/<pk>` matches
`<uuid>:activate` quite happily otherwise), matching every other module.

`:post-journal` is a *collection* colon-action rather than a detail one, because
the thing being created is a whole balanced posting rather than a change to one
entry. `LedgerEntryViewSet` has no create route for the same reason.
"""

from django.db import transaction
from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.fees_finance.views import (
    BudgetViewSet,
    DiscountViewSet,
    ExpenseCategoryViewSet,
    ExpenseViewSet,
    FeeHeadViewSet,
    FeeInvoiceViewSet,
    FeeScheduleViewSet,
    FeeStructureViewSet,
    FeeVoucherViewSet,
    FinanceReportDownloadViewSet,
    FinanceReportSummaryView,
    FinanceReportView,
    FineViewSet,
    GatewayReconciliationIssueViewSet,
    LedgerAccountViewSet,
    LedgerEntryViewSet,
    PaymentCallbackView,
    PaymentGatewayAccountViewSet,
    PaymentViewSet,
    ReceiptViewSet,
    RefundViewSet,
    ScholarshipViewSet,
    StudentChargeInvoiceViewSet,
    StudentChargeViewSet,
    StudentLedgerView,
    VoucherCollectionImportViewSet,
)

router = SimpleRouter(trailing_slash=False)
router.register("ledger-accounts", LedgerAccountViewSet, basename="ledger-accounts")
router.register("ledger-entries", LedgerEntryViewSet, basename="ledger-entries")
router.register("fee-heads", FeeHeadViewSet, basename="fee-heads")
router.register("fee-structures", FeeStructureViewSet, basename="fee-structures")
router.register("fee-schedules", FeeScheduleViewSet, basename="fee-schedules")
router.register("fee-invoices", FeeInvoiceViewSet, basename="fee-invoices")
router.register("discounts", DiscountViewSet, basename="discounts")
router.register("scholarships", ScholarshipViewSet, basename="scholarships")
router.register("fines", FineViewSet, basename="fines")
router.register("student-charges", StudentChargeViewSet, basename="student-charges")
router.register("payments", PaymentViewSet, basename="payments")
router.register("receipts", ReceiptViewSet, basename="receipts")
router.register("refunds", RefundViewSet, basename="refunds")
router.register("vouchers", FeeVoucherViewSet, basename="vouchers")
router.register(
    "voucher-collection-imports",
    VoucherCollectionImportViewSet,
    basename="voucher-collection-imports",
)
router.register("expense-categories", ExpenseCategoryViewSet, basename="expense-categories")
router.register("expenses", ExpenseViewSet, basename="expenses")
router.register("budgets", BudgetViewSet, basename="budgets")
router.register(
    "gateway-reconciliation-issues",
    GatewayReconciliationIssueViewSet,
    basename="gateway-reconciliation-issues",
)

urlpatterns = [
    path(
        "ledger-entries:post-journal",
        LedgerEntryViewSet.as_view({"post": "post_journal"}),
        name="ledger-entries-post-journal",
    ),
    path(
        "fee-structures/<uuid:pk>:activate",
        FeeStructureViewSet.as_view({"post": "activate"}),
        name="fee-structures-activate",
    ),
    path(
        "fee-structures/<uuid:pk>:archive",
        FeeStructureViewSet.as_view({"post": "archive"}),
        name="fee-structures-archive",
    ),
    path(
        "fee-invoices:generate",
        FeeInvoiceViewSet.as_view({"post": "generate"}),
        name="fee-invoices-generate",
    ),
    path(
        "fee-invoices/<uuid:pk>:cancel",
        FeeInvoiceViewSet.as_view({"post": "cancel"}),
        name="fee-invoices-cancel",
    ),
    path(
        "discounts/<uuid:pk>:approve",
        DiscountViewSet.as_view({"post": "approve"}),
        name="discounts-approve",
    ),
    path(
        "discounts/<uuid:pk>:reject",
        DiscountViewSet.as_view({"post": "reject"}),
        name="discounts-reject",
    ),
    path(
        "scholarships/<uuid:pk>:approve",
        ScholarshipViewSet.as_view({"post": "approve"}),
        name="scholarships-approve",
    ),
    path(
        "scholarships/<uuid:pk>:reject",
        ScholarshipViewSet.as_view({"post": "reject"}),
        name="scholarships-reject",
    ),
    path(
        "discounts/<uuid:pk>:revoke",
        DiscountViewSet.as_view({"post": "revoke"}),
        name="discounts-revoke",
    ),
    path(
        "fines/<uuid:pk>:waive",
        FineViewSet.as_view({"post": "waive"}),
        name="fines-waive",
    ),
    path(
        "student-charges/<uuid:pk>:waive",
        StudentChargeViewSet.as_view({"post": "waive"}),
        name="student-charges-waive",
    ),
    path(
        "students/<uuid:pk>:invoice-charges",
        StudentChargeInvoiceViewSet.as_view({"post": "invoice_charges"}),
        name="students-invoice-charges",
    ),
    # Online payments (ADR-0034). The two `non_atomic_requests` routes call the
    # provider, which must hold no transaction: each opens its own steps.
    path(
        "fee-invoices/<uuid:pk>:initiate-payment",
        transaction.non_atomic_requests(FeeInvoiceViewSet.as_view({"post": "initiate_payment"})),
        name="fee-invoices-initiate-payment",
    ),
    path(
        "public/payment-callbacks/<slug:tenant_slug>/<str:callback_token>",
        transaction.non_atomic_requests(PaymentCallbackView.as_view()),
        name="payment-callbacks",
    ),
    path(
        "payment-gateway-accounts/current",
        PaymentGatewayAccountViewSet.as_view({"get": "current", "put": "save_current"}),
        name="payment-gateway-accounts-current",
    ),
    path(
        "gateway-reconciliation-issues/<uuid:pk>:resolve",
        GatewayReconciliationIssueViewSet.as_view({"post": "resolve"}),
        name="gateway-reconciliation-issues-resolve",
    ),
    path(
        "payments:record",
        PaymentViewSet.as_view({"post": "record"}),
        name="payments-record",
    ),
    path(
        "receipts/<uuid:pk>/download",
        ReceiptViewSet.as_view({"get": "download"}),
        name="receipts-download",
    ),
    # `/refunds` as a collection colon-action rather than a plain POST: the
    # request carries a rule about the *payment* (its refundable remainder),
    # which is not a field on the refund being created.
    path(
        "refunds:create",
        RefundViewSet.as_view({"post": "request_refund"}),
        name="refunds-create",
    ),
    path(
        "refunds/<uuid:pk>:approve",
        RefundViewSet.as_view({"post": "approve"}),
        name="refunds-approve",
    ),
    path(
        "refunds/<uuid:pk>:reject",
        RefundViewSet.as_view({"post": "reject"}),
        name="refunds-reject",
    ),
    path(
        "refunds/<uuid:pk>:process",
        RefundViewSet.as_view({"post": "process"}),
        name="refunds-process",
    ),
    # Nested under the invoice, as §16 declares: a voucher is meaningless apart
    # from the invoice it collects, and its amount is that invoice's balance.
    path(
        "fee-invoices/<uuid:pk>/vouchers",
        FeeVoucherViewSet.as_view({"post": "issue"}),
        name="fee-invoices-vouchers",
    ),
    path(
        "vouchers/<uuid:pk>/download",
        FeeVoucherViewSet.as_view({"get": "download"}),
        name="vouchers-download",
    ),
    path(
        "vouchers/<uuid:pk>:void",
        FeeVoucherViewSet.as_view({"post": "void"}),
        name="vouchers-void",
    ),
    path(
        "expenses/<uuid:pk>/receipt",
        ExpenseViewSet.as_view({"get": "receipt"}),
        name="expenses-receipt",
    ),
    path(
        "expenses/<uuid:pk>:submit",
        ExpenseViewSet.as_view({"post": "submit"}),
        name="expenses-submit",
    ),
    path(
        "expenses/<uuid:pk>:approve",
        ExpenseViewSet.as_view({"post": "approve"}),
        name="expenses-approve",
    ),
    path(
        "expenses/<uuid:pk>:reject",
        ExpenseViewSet.as_view({"post": "reject"}),
        name="expenses-reject",
    ),
    path(
        "expenses/<uuid:pk>:mark-paid",
        ExpenseViewSet.as_view({"post": "mark_paid"}),
        name="expenses-mark-paid",
    ),
    path(
        "expenses/<uuid:pk>:reverse",
        ExpenseViewSet.as_view({"post": "reverse"}),
        name="expenses-reverse",
    ),
    path(
        "budgets/<uuid:pk>:approve",
        BudgetViewSet.as_view({"post": "approve"}),
        name="budgets-approve",
    ),
    # An APIView rather than a viewset action: `GET` serves inline and `POST`
    # asks for an export, and neither is a CRUD operation on a resource.
    path(
        "reports/finance-summary",
        FinanceReportView.as_view(),
        name="reports-finance-summary",
    ),
    path(
        "finance-report-exports/<uuid:pk>:download",
        FinanceReportDownloadViewSet.as_view({"post": "download"}),
        name="finance-report-exports-download",
    ),
    # AI-FEE-02. `non_atomic_requests`: the gateway calls the provider with no
    # transaction open and commits its audit row in its own (ADR-0035).
    path(
        "reports/finance-summary:summarize",
        transaction.non_atomic_requests(FinanceReportSummaryView.as_view()),
        name="reports-finance-summary-summarize",
    ),
    # §16 declares this path under the student rather than under /reports,
    # because it is the one financial report a family reads.
    path(
        "students/<uuid:pk>/ledger",
        StudentLedgerView.as_view(),
        name="students-ledger",
    ),
    *router.urls,
]
