"""Serializers for the fees-finance module.

Shape validation only. Every rule that needs more than the request body — a fee
head's account type, a structure's scope overlap, a posting's balance — is a
`services.assert_*` or `ledger.*` call, so the API, a management command and a
future import all apply the same checks.
"""

from __future__ import annotations

from decimal import Decimal

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.fees_finance import reports, services
from apps.fees_finance.models import (
    Budget,
    Discount,
    Expense,
    ExpenseCategory,
    ExpenseStatus,
    FeeFrequency,
    FeeHead,
    FeeInvoice,
    FeeInvoiceLine,
    FeeSchedule,
    FeeStructure,
    FeeVoucher,
    Fine,
    GatewayReconciliationIssue,
    GrantValueType,
    LedgerAccount,
    LedgerEntry,
    Payment,
    PaymentGatewayAccount,
    PaymentMethod,
    Receipt,
    Refund,
    Scholarship,
    ScholarshipStatus,
    StudentCharge,
    VoucherCollectionImport,
    VoucherProvider,
)
from apps.fees_finance.uploads import EXPENSE_RECEIPT
from core.files.models import File
from core.files.services import servable_file
from core.money import MONEY_MAX, quantize_money


class LedgerAccountSerializer(serializers.ModelSerializer):
    class Meta:
        model = LedgerAccount
        fields = [
            "id",
            "code",
            "name",
            "account_type",
            "parent",
            "is_system",
            "is_active",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "is_system", "created_at", "updated_at"]

    def validate(self, attrs: dict) -> dict:
        # `"parent" in attrs`, not `attrs.get("parent") or ...`: the `or` form
        # cannot tell "the client explicitly sent null to clear it" from "the
        # client didn't mention this field at all", and silently falls back to
        # the instance's stale value in the first case — which validates the
        # wrong intended parent and can raise a spurious type-mismatch error
        # against a client trying to clear it.
        parent = attrs["parent"] if "parent" in attrs else getattr(self.instance, "parent", None)
        account_type = (
            attrs["account_type"]
            if "account_type" in attrs
            else getattr(self.instance, "account_type", None)
        )
        if parent is not None and parent.account_type != account_type:
            raise serializers.ValidationError(
                {
                    "parent": (
                        f"A child account must have its parent's type. "
                        f"{parent.code} is {parent.get_account_type_display().lower()}."
                    )
                }
            )
        if parent is not None and self.instance is not None and parent.pk == self.instance.pk:
            raise serializers.ValidationError({"parent": "An account cannot be its own parent."})

        # Archiving a system account would break collection for the whole
        # tenant, since this module's own postings target them by code.
        if self.instance is not None and attrs.get("is_active") is False:
            services.assert_account_may_be_archived(account=self.instance)
        return attrs


class LedgerEntrySerializer(serializers.ModelSerializer):
    """Read-only. Postings are made by `ledger.post_transaction`, never by a POST.

    There is no create path on this serializer on purpose: a client that could
    insert a single line could insert an unbalanced posting, and the balance rule
    is about the set. `LedgerEntryViewSet` exposes list and retrieve only.
    """

    account_code = serializers.CharField(source="ledger_account.code", read_only=True)
    account_name = serializers.CharField(source="ledger_account.name", read_only=True)

    class Meta:
        model = LedgerEntry
        fields = [
            "id",
            "transaction_id",
            "entry_date",
            "ledger_account",
            "account_code",
            "account_name",
            "debit",
            "credit",
            "reference_type",
            "reference_id",
            "memo",
            "reversed_by_transaction_id",
            "created_at",
        ]
        read_only_fields = fields


class FeeHeadSerializer(serializers.ModelSerializer):
    class Meta:
        model = FeeHead
        fields = [
            "id",
            "name",
            "code",
            "category",
            "ledger_account",
            "is_refundable",
            "is_active",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]

    def validate_ledger_account(self, value: LedgerAccount) -> LedgerAccount:
        services.assert_fee_head_account_is_income(ledger_account=value)
        return value


class FeeScheduleSerializer(serializers.ModelSerializer):
    class Meta:
        model = FeeSchedule
        fields = [
            "id",
            "fee_structure",
            "fee_head",
            "amount",
            "frequency",
            "term",
            "due_day",
            "due_date",
            "late_fee_policy",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]

    def validate_amount(self, value: Decimal) -> Decimal:
        if value > MONEY_MAX:
            raise serializers.ValidationError(
                f"An amount above {MONEY_MAX} does not fit a money column."
            )
        return value

    def validate(self, attrs: dict) -> dict:
        """Mirror the frequency/due-rule CHECKs so the client gets a field error.

        The database holds these too, and deliberately: the constraint is what
        survives a code path that skips this serializer. But an IntegrityError
        surfaces as a 409 naming a constraint, and a school administrator filling
        in a form deserves to be told which field is wrong.
        """
        frequency = attrs.get("frequency") or getattr(self.instance, "frequency", None)
        term = attrs.get("term", getattr(self.instance, "term", None))
        due_day = attrs.get("due_day", getattr(self.instance, "due_day", None))
        due_date = attrs.get("due_date", getattr(self.instance, "due_date", None))
        errors: dict[str, str] = {}

        if frequency == FeeFrequency.PER_TERM and term is None:
            errors["term"] = "A per-term schedule must name its term."
        if frequency != FeeFrequency.PER_TERM and term is not None:
            errors["term"] = (
                "Only a per-term schedule carries a term; otherwise the same charge "
                "would be billed in every term."
            )
        if frequency == FeeFrequency.MONTHLY and due_day is None:
            errors["due_day"] = "A monthly schedule needs a day-of-month due rule."
        if frequency != FeeFrequency.MONTHLY and due_day is not None:
            errors["due_day"] = "Only a monthly schedule uses a day-of-month due rule."
        if frequency in {FeeFrequency.ONE_TIME, FeeFrequency.ANNUAL} and due_date is None:
            errors["due_date"] = f"A {frequency} schedule needs a fixed due date."
        if frequency not in {FeeFrequency.ONE_TIME, FeeFrequency.ANNUAL} and due_date is not None:
            errors["due_date"] = f"A {frequency} schedule takes its due date from its rule."
        if errors:
            raise serializers.ValidationError(errors)

        structure = attrs.get("fee_structure") or getattr(self.instance, "fee_structure", None)
        if structure is not None:
            services.assert_structure_is_editable(structure=structure)
        # And the structure being left, if `fee_structure` is changing. Without
        # this, a PATCH moving a schedule out of an ACTIVE structure into a
        # draft one only validated the destination — silently re-pricing the
        # active structure invoices were already generated from, which is
        # exactly what this check exists to prevent.
        current_structure = getattr(self.instance, "fee_structure", None)
        if (
            current_structure is not None
            and "fee_structure" in attrs
            and attrs["fee_structure"] != current_structure
        ):
            services.assert_structure_is_editable(structure=current_structure)
        head = attrs.get("fee_head") or getattr(self.instance, "fee_head", None)
        if head is not None and not head.is_active:
            raise serializers.ValidationError(
                {"fee_head": f"{head.code} {head.name} is inactive and takes no new pricing."}
            )
        return attrs


class FeeStructureSerializer(serializers.ModelSerializer):
    schedules = FeeScheduleSerializer(many=True, read_only=True)

    class Meta:
        model = FeeStructure
        fields = [
            "id",
            "name",
            "academic_session",
            "school_class",
            "campus",
            "status",
            "schedules",
            "created_at",
            "updated_at",
        ]
        # `status` moves through :activate and :archive, which run the set-level
        # checks a PATCH would bypass.
        read_only_fields = ["id", "status", "schedules", "created_at", "updated_at"]

    def validate_academic_session(self, value):
        services.assert_session_is_writable(academic_session=value)
        return value


class LedgerLineSerializer(serializers.Serializer):
    """One line of a manual journal entry."""

    ledger_account = serializers.UUIDField()
    debit = serializers.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    credit = serializers.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    memo = serializers.CharField(max_length=255, required=False, allow_null=True)

    def validate(self, attrs: dict) -> dict:
        debit = attrs.get("debit") or Decimal("0.00")
        credit = attrs.get("credit") or Decimal("0.00")
        if debit < 0 or credit < 0:
            raise serializers.ValidationError(
                "A negative amount on one side is the other side; use the other field."
            )
        if bool(debit) == bool(credit):
            raise serializers.ValidationError(
                "Each line carries exactly one of debit or credit, and it must be positive."
            )
        return attrs


class ManualJournalSerializer(serializers.Serializer):
    """`POST /ledger-entries:post-journal` — §8's hand-written journal entry."""

    entry_date = serializers.DateField()
    memo = serializers.CharField(max_length=255)
    lines = LedgerLineSerializer(many=True)

    def validate_lines(self, value: list[dict]) -> list[dict]:
        if len(value) < 2:
            raise serializers.ValidationError(
                "A double-entry posting has at least two lines — one debit and one credit."
            )
        return value


class FeeInvoiceLineSerializer(serializers.ModelSerializer):
    fee_head_code = serializers.CharField(source="fee_head.code", read_only=True)
    net_amount = serializers.SerializerMethodField()

    class Meta:
        model = FeeInvoiceLine
        fields = [
            "id",
            "fee_head",
            "fee_head_code",
            "description",
            "amount",
            "discount_amount",
            "net_amount",
            "source_type",
            "source_id",
        ]
        read_only_fields = fields

    def get_net_amount(self, obj: FeeInvoiceLine) -> Decimal:
        """What this line actually costs, computed rather than stored.

        A stored net could drift from `amount - discount_amount`, and the header
        already carries the totals a client sums. One derived field is cheaper
        than a fourth column the CHECK constraints would have to police.
        """
        return quantize_money(obj.amount - obj.discount_amount)


class FeeInvoiceSerializer(serializers.ModelSerializer):
    lines = FeeInvoiceLineSerializer(many=True, read_only=True)
    student_name = serializers.SerializerMethodField()

    class Meta:
        model = FeeInvoice
        fields = [
            "id",
            "invoice_no",
            "student",
            "student_name",
            "student_enrollment",
            "academic_session",
            "fee_structure",
            "period_label",
            "issue_date",
            "due_date",
            "status",
            "subtotal",
            "discount_total",
            "fine_total",
            "paid_total",
            "balance_due",
            "canceled_reason",
            "lines",
            "created_at",
            "updated_at",
        ]
        # Every money column and the number are service-owned. A PATCH that
        # could move `paid_total` would let a client mark a bill paid without a
        # payment, and one that could move `balance_due` alone would violate the
        # derived-total CHECK — the serializer refuses before the database has to.
        read_only_fields = [
            "id",
            "invoice_no",
            "status",
            "subtotal",
            "discount_total",
            "fine_total",
            "paid_total",
            "balance_due",
            "canceled_reason",
            "lines",
            "created_at",
            "updated_at",
        ]

    def get_student_name(self, obj: FeeInvoice) -> str:
        student = obj.student
        return f"{student.first_name} {student.last_name}".strip()


ONE_OFF_INVOICE_MAX_LINES = 20


class OneOffInvoiceLineSerializer(serializers.Serializer):
    fee_head = serializers.UUIDField()
    description = serializers.CharField(
        max_length=FeeInvoiceLine._meta.get_field("description").max_length
    )
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0.01"))


class CreateFeeInvoiceSerializer(serializers.Serializer):
    """`POST /fee-invoices`: bill one student for something outside the fee structures."""

    student = serializers.UUIDField()
    academic_session = serializers.UUIDField()
    title = serializers.CharField(
        max_length=FeeInvoice._meta.get_field("period_label").max_length,
        help_text="What the bill is for. One live invoice per student and title.",
    )
    due_date = serializers.DateField()
    lines = OneOffInvoiceLineSerializer(
        many=True, min_length=1, max_length=ONE_OFF_INVOICE_MAX_LINES
    )


class GenerateInvoicesSerializer(serializers.Serializer):
    """`POST /fee-invoices:generate` — one structure, one period.

    Exactly one of `period_start` (a calendar month) or `term` names the period.
    A per-term run takes its whole window from the term, so accepting both would
    leave `period_start` silently ignored — and a caller who passed the wrong
    month would get correct-looking invoices for a period they did not ask for.
    """

    fee_structure = serializers.UUIDField()
    period_start = serializers.DateField(required=False, allow_null=True)
    term = serializers.UUIDField(required=False, allow_null=True)

    def validate(self, attrs: dict) -> dict:
        period_start = attrs.get("period_start")
        term = attrs.get("term")
        if bool(period_start) == bool(term):
            raise serializers.ValidationError(
                "Name exactly one of `period_start` (to bill a calendar month) or "
                "`term` (to bill a whole term)."
            )
        return attrs


class CancelInvoiceSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=2000)


# `student_name` for a serializer over a model with a `student` FK. Read-only, so a register
# can name who a grant or fine concerns without the client fetching every student (or needing
# a student-read key). The viewsets `select_related("student")`, so it costs no extra query.
class StudentNameMixin:
    def get_student_name(self, obj) -> str:
        student = obj.student
        return f"{student.first_name} {student.last_name}".strip()


class DiscountSerializer(StudentNameMixin, serializers.ModelSerializer):
    """A student-level reduction; `status` moves through `:approve`, `:reject` and `:revoke`."""

    student_name = serializers.SerializerMethodField()
    # Who added it: the one person who may not approve it.
    requested_by = serializers.UUIDField(source="created_by", read_only=True, allow_null=True)

    class Meta:
        model = Discount
        fields = [
            "id",
            "student",
            "student_name",
            "academic_session",
            "name",
            "discount_type",
            "value",
            "fee_head",
            "valid_from",
            "valid_to",
            "status",
            "reason",
            "requested_by",
            "approved_by",
            "decision_note",
            "created_at",
            "updated_at",
        ]
        # `status` moves through the colon-actions, which audit.
        # `approved_by` is stamped from the request, never supplied — a grant
        # whose approver a client could name is a grant nobody authorised.
        read_only_fields = [
            "id",
            "status",
            "approved_by",
            "decision_note",
            "created_at",
            "updated_at",
        ]

    def validate(self, attrs: dict) -> dict:
        return _validate_grant_value(
            attrs,
            instance=self.instance,
            type_field="discount_type",
        )


class ScholarshipSerializer(StudentNameMixin, serializers.ModelSerializer):
    """An award: added as applied, decided by `:approve` or `:reject`, then moved by PATCH."""

    student_name = serializers.SerializerMethodField()
    requested_by = serializers.UUIDField(source="created_by", read_only=True, allow_null=True)

    class Meta:
        model = Scholarship
        fields = [
            "id",
            "student",
            "student_name",
            "academic_session",
            "name",
            "scholarship_type",
            "coverage_type",
            "value",
            "sponsor",
            "status",
            "requested_by",
            "approved_by",
            "notes",
            "decision_note",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "approved_by", "decision_note", "created_at", "updated_at"]

    def validate(self, attrs: dict) -> dict:
        attrs = _validate_grant_value(
            attrs,
            instance=self.instance,
            type_field="coverage_type",
        )
        new_status = attrs.get("status")
        if self.instance is None and new_status not in (None, ScholarshipStatus.APPLIED):
            raise serializers.ValidationError(
                {"status": "A new award starts as applied. Someone else approves it."}
            )
        if self.instance is not None and new_status is not None:
            services.assert_scholarship_transition(scholarship=self.instance, new_status=new_status)
        # Ending or revoking an award is a decision with no colon-action of its
        # own — §5.3's lifecycle moves through a plain PATCH — but it must not
        # move through one with no explanation. `notes` is optional everywhere
        # else on this serializer; it stops being optional the moment `status`
        # is heading to a terminal state, which is the same requirement
        # Discount.revoke and Fine.waive both enforce on their own colon-action.
        terminal = {ScholarshipStatus.ENDED, ScholarshipStatus.REVOKED}
        if new_status in terminal and not (attrs.get("notes") or "").strip():
            raise serializers.ValidationError(
                {
                    "notes": (
                        f"Say why the award is being {new_status} — an unexplained "
                        "termination of a grant is what an audit flags."
                    )
                }
            )
        return attrs


class FineSerializer(StudentNameMixin, serializers.ModelSerializer):
    """A penalty on a fine-category fee head; `status` moves only through `:waive`."""

    student_name = serializers.SerializerMethodField()

    class Meta:
        model = Fine
        fields = [
            "id",
            "student",
            "student_name",
            "fee_head",
            "fine_type",
            "amount",
            "reason",
            "source_module",
            "source_reference",
            "status",
            "waived_by",
            "waived_reason",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            # Set only by `services.raise_fine`, for a charge from another module.
            "source_module",
            "source_reference",
            "status",
            "waived_by",
            "waived_reason",
            "created_at",
            "updated_at",
        ]

    def validate_amount(self, value: Decimal) -> Decimal:
        if problem := services.fine_amount_problem(value):
            raise serializers.ValidationError(problem)
        return value

    def validate_fee_head(self, value: FeeHead) -> FeeHead:
        if problem := services.fine_head_problem(value):
            raise serializers.ValidationError(problem)
        return value


class StudentChargeSerializer(StudentNameMixin, serializers.ModelSerializer):
    """A month's charge another module raised; it changes only through `:waive` and invoicing."""

    student_name = serializers.SerializerMethodField()
    fee_head_code = serializers.CharField(source="fee_head.code", read_only=True)

    class Meta:
        model = StudentCharge
        fields = [
            "id",
            "student",
            "student_name",
            "academic_session",
            "fee_head",
            "fee_head_code",
            "description",
            "unit_amount",
            "amount",
            "period_start",
            "period_end",
            "source_module",
            "source_reference",
            "status",
            "waived_by",
            "waived_reason",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields


class InvoiceStudentChargesSerializer(serializers.Serializer):
    """`POST /students/{id}:invoice-charges`."""

    academic_session = serializers.UUIDField()
    through = serializers.DateField(help_text="Any day in the last month to bill.")


class WaiveSerializer(serializers.Serializer):
    """Shared by `:waive` and `:revoke`. A reason is not optional.

    §4 gates both behind `fees.*.waive`, and the models' `is_attributable`
    CHECKs refuse a waived row with no reason — so asking for it here turns a
    409 naming a constraint into a field error naming the field.
    """

    reason = serializers.CharField(max_length=2000)


class GrantApprovalSerializer(serializers.Serializer):
    """`:approve` a discount or an award: the version of it the approver read."""

    updated_at = serializers.DateTimeField()


class GrantRejectionSerializer(GrantApprovalSerializer):
    """`:reject`: the same, and why."""

    reason = serializers.CharField(max_length=2000)


def _validate_grant_value(attrs: dict, *, instance, type_field: str) -> dict:
    """Percent grants are 0-100; fixed grants fit a money column.

    Mirrors the CHECK constraints on both tables. The database is what survives
    a code path that skips this serializer; this is what gives the person filling
    in the form the field name.
    """
    value_type = attrs.get(type_field) or getattr(instance, type_field, None)
    value = attrs.get("value", getattr(instance, "value", None))
    if value is None:
        return attrs

    if value <= 0:
        raise serializers.ValidationError({"value": "A grant must have a positive value."})
    if value_type == GrantValueType.PERCENT and value > 100:
        raise serializers.ValidationError({"value": "A percent grant cannot exceed 100."})
    if value_type == GrantValueType.FIXED and value > MONEY_MAX:
        raise serializers.ValidationError(
            {"value": f"An amount above {MONEY_MAX} does not fit a money column."}
        )

    valid_from = attrs.get("valid_from", getattr(instance, "valid_from", None))
    valid_to = attrs.get("valid_to", getattr(instance, "valid_to", None))
    if valid_from and valid_to and valid_to < valid_from:
        raise serializers.ValidationError({"valid_to": "A grant cannot end before it starts."})
    return attrs


class PaymentSerializer(StudentNameMixin, serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    invoice_no = serializers.CharField(source="fee_invoice.invoice_no", read_only=True)
    receipt_no = serializers.CharField(source="receipt.receipt_no", read_only=True)
    # The receipt's id, so a counter downloads it without a second lookup.
    receipt = serializers.UUIDField(source="receipt.id", read_only=True, allow_null=True)

    class Meta:
        model = Payment
        fields = [
            "id",
            "fee_invoice",
            "invoice_no",
            "student",
            "student_name",
            "amount",
            "method",
            "reference_no",
            "gateway_provider",
            "status",
            "paid_at",
            "received_by",
            "receipt",
            "receipt_no",
            "created_at",
        ]
        # `gateway_payload` is deliberately absent from the field list: it holds
        # a provider's confirmation snapshot, and echoing it back to a client is
        # how a sanitized blob stops being sanitized.
        read_only_fields = [
            "id",
            "student",
            "status",
            "paid_at",
            "received_by",
            "receipt",
            "receipt_no",
            "created_at",
        ]


class RecordPaymentSerializer(serializers.Serializer):
    """⚿ `POST /payments` — money in, at a counter or by bank transfer."""

    fee_invoice = serializers.UUIDField()
    amount = serializers.DecimalField(max_digits=12, decimal_places=2)
    method = serializers.ChoiceField(choices=PaymentMethod.choices)
    reference_no = serializers.CharField(max_length=80, required=False, allow_null=True)

    def validate_amount(self, value: Decimal) -> Decimal:
        if value <= 0:
            raise serializers.ValidationError("A payment must be for a positive amount.")
        if value > MONEY_MAX:
            raise serializers.ValidationError(
                f"An amount above {MONEY_MAX} does not fit a money column."
            )
        return value

    def validate(self, attrs: dict) -> dict:
        """A cheque or transfer without a reference cannot be reconciled.

        Cash needs none — the receipt is the reference — but a bank line with no
        reference is a line an accountant cannot match to a statement, which is
        the whole job the collection report exists to make possible.
        """
        needs_reference = {PaymentMethod.CHEQUE, PaymentMethod.BANK_TRANSFER}
        if attrs["method"] in needs_reference and not attrs.get("reference_no"):
            raise serializers.ValidationError(
                {
                    "reference_no": (
                        f"A {attrs['method'].replace('_', ' ')} payment needs its "
                        "reference number to be reconcilable against a statement."
                    )
                }
            )
        if attrs["method"] == PaymentMethod.ONLINE_GATEWAY:
            raise serializers.ValidationError(
                {
                    "method": (
                        "Gateway payments are not accepted through this endpoint. "
                        "The integrations layer they need does not exist yet — see "
                        "§20."
                    )
                }
            )
        return attrs


# --- Online payments -------------------------------------------------------- #


class PaymentGatewayAccountSerializer(serializers.ModelSerializer):
    """The school's gateway account as staff see it: never the credentials.

    `callback_url` is what the school pastes into its provider dashboard; it is
    built by the view from the account's callback token.
    """

    callback_url = serializers.SerializerMethodField()

    class Meta:
        model = PaymentGatewayAccount
        fields = ["id", "provider", "is_active", "merchant_id_masked", "callback_url", "updated_at"]
        read_only_fields = fields

    def get_callback_url(self, obj: PaymentGatewayAccount) -> str:
        build = self.context["callback_url"]
        return build(obj)


class SavePaymentGatewayAccountSerializer(serializers.Serializer):
    """`PUT /payment-gateway-accounts/current`. Credentials are write-only.

    Omit `credentials` to change only `is_active` on the same provider; a new
    provider needs them.
    """

    provider = serializers.CharField(max_length=40)
    credentials = serializers.DictField(
        child=serializers.CharField(max_length=500), required=False, write_only=True
    )
    is_active = serializers.BooleanField(default=True)


class InitiatePaymentSerializer(serializers.Serializer):
    """`POST /fee-invoices/{id}:initiate-payment`. The amount is the available balance."""

    return_path = serializers.CharField(max_length=500)

    def validate_return_path(self, value: str) -> str:
        # A path in the portal only: an absolute URL or `//host` would be an open redirect.
        if not value.startswith("/portal/") or "//" in value or "\\" in value:
            raise serializers.ValidationError("Must be a path starting with /portal/.")
        return value


class InitiatePaymentResultSerializer(serializers.Serializer):
    payment_id = serializers.UUIDField()
    redirect_url = serializers.URLField()


class GatewayReconciliationIssueSerializer(serializers.ModelSerializer):
    class Meta:
        model = GatewayReconciliationIssue
        fields = [
            "id",
            "kind",
            "payment",
            "gateway_provider",
            "order_id",
            "provider_txn_id",
            "expected_amount",
            "gateway_amount",
            "detected_at",
            "resolution",
            "resolved_at",
            "resolved_by",
            "note",
        ]
        read_only_fields = fields


class ResolveGatewayIssueSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=["book_at_gateway_amount", "dismiss"])
    note = serializers.CharField(required=False, allow_blank=True, allow_null=True)

    def validate(self, attrs: dict) -> dict:
        if attrs["action"] == "dismiss" and not (attrs.get("note") or "").strip():
            raise serializers.ValidationError(
                {"note": "Say what was done instead, e.g. 'refunded at provider'."}
            )
        return attrs


class ReceiptSerializer(serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    invoice_no = serializers.CharField(source="payment.fee_invoice.invoice_no", read_only=True)

    class Meta:
        model = Receipt
        fields = [
            "id",
            "receipt_no",
            "payment",
            "invoice_no",
            "student_name",
            "amount",
            "issued_at",
            "pdf_file",
        ]
        read_only_fields = fields

    def get_student_name(self, obj: Receipt) -> str:
        student = obj.payment.student
        return f"{student.first_name} {student.last_name}".strip()


class RefundSerializer(StudentNameMixin, serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    invoice_no = serializers.CharField(source="payment.fee_invoice.invoice_no", read_only=True)
    # Read-only and declared explicitly: `method` is set by `:process`, so a
    # requested refund has none and a client never supplies one. (The schema
    # shape of nullable enums is handled globally by
    # `ENUM_ADD_EXPLICIT_BLANK_NULL_CHOICE` in settings — see the comment
    # there — so this declaration is about the write contract, not the schema.)
    method = serializers.CharField(read_only=True, allow_null=True)

    class Meta:
        model = Refund
        fields = [
            "id",
            "payment",
            "invoice_no",
            "student",
            "student_name",
            "amount",
            "reason",
            "status",
            "requested_by",
            "approved_by",
            "decision_note",
            "method",
            "reference_no",
            "processed_at",
            "created_at",
        ]
        # Every state transition goes through a colon-action, so none of the
        # lifecycle columns is writable here: a PATCH that could set `status` to
        # `processed` would pay out money with no approval behind it.
        read_only_fields = [
            "id",
            "student",
            "status",
            "requested_by",
            "approved_by",
            "decision_note",
            "method",
            "reference_no",
            "processed_at",
            "created_at",
        ]


class RequestRefundSerializer(serializers.Serializer):
    """⚿ `POST /refunds` — §7.3 step one."""

    payment = serializers.UUIDField()
    amount = serializers.DecimalField(max_digits=12, decimal_places=2)
    reason = serializers.CharField(max_length=2000)

    def validate_amount(self, value: Decimal) -> Decimal:
        if value <= 0:
            raise serializers.ValidationError("A refund must be for a positive amount.")
        return value


class RefundDecisionSerializer(serializers.Serializer):
    """`:approve` / `:reject` — the note is optional on approval, not on refusal."""

    note = serializers.CharField(max_length=2000, required=False, allow_blank=True)


class ProcessRefundSerializer(serializers.Serializer):
    """⚿ `:process` — how the money actually went back."""

    method = serializers.ChoiceField(choices=PaymentMethod.choices)
    reference_no = serializers.CharField(max_length=80, required=False, allow_null=True)


class FeeVoucherSerializer(serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    invoice_no = serializers.CharField(source="fee_invoice.invoice_no", read_only=True)

    class Meta:
        model = FeeVoucher
        fields = [
            "id",
            "fee_invoice",
            "invoice_no",
            "student",
            "student_name",
            "provider",
            "consumer_number",
            "amount",
            "due_date",
            "status",
            "payment",
            "voided_reason",
            "issued_by",
            "created_at",
        ]
        # Everything but the provider is derived at issuance: the consumer
        # number is generated, the amount is a snapshot of the balance, and the
        # due date comes from tenant settings. A client that could set the
        # amount could print a voucher for a figure the invoice does not owe.
        read_only_fields = fields

    def get_student_name(self, obj: FeeVoucher) -> str:
        return f"{obj.student.first_name} {obj.student.last_name}".strip()


class IssueVoucherSerializer(serializers.Serializer):
    provider = serializers.ChoiceField(choices=VoucherProvider.choices)
    validity_days = serializers.IntegerField(required=False, min_value=1, max_value=365)


@extend_schema_field(OpenApiTypes.BINARY)
class _UploadedFileField(serializers.FileField):
    """A multipart file, documented as `format: binary` (not the `uri` a response FileField is).

    Narrower than `COMPONENT_SPLIT_REQUEST`, which would split every component in the schema.
    """


class SettlementImportRequestSerializer(serializers.Serializer):
    """`POST /voucher-collection-imports` — the multipart body, for the contract.

    Documentation only: the view validates by hand so a missing file or unknown
    provider keeps its 422 `DomainRuleViolation` shape.
    """

    file = _UploadedFileField()
    provider = serializers.ChoiceField(choices=VoucherProvider.choices)


class VoucherCollectionImportSerializer(serializers.ModelSerializer):
    class Meta:
        model = VoucherCollectionImport
        fields = [
            "id",
            "provider",
            "file",
            "imported_by",
            "status",
            "row_count",
            "matched_count",
            "exceptions",
            "completed_at",
            "created_at",
        ]
        read_only_fields = fields


class ExpenseCategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = ExpenseCategory
        fields = [
            "id",
            "name",
            "code",
            "ledger_account",
            "parent",
            "is_active",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]

    def validate_ledger_account(self, value: LedgerAccount) -> LedgerAccount:
        services.assert_expense_category_account_is_expense(ledger_account=value)
        return value


class ExpenseSerializer(serializers.ModelSerializer):
    gross_amount = serializers.DecimalField(max_digits=13, decimal_places=2, read_only=True)
    category_name = serializers.CharField(source="expense_category.name", read_only=True)

    class Meta:
        model = Expense
        fields = [
            "id",
            "expense_no",
            "expense_category",
            "category_name",
            "campus",
            "vendor_name",
            "description",
            "amount",
            "tax_amount",
            "gross_amount",
            "expense_date",
            "payment_method",
            "status",
            "approved_by",
            "created_by",
            "submitted_by",
            "receipt_file",
            "source_module",
            "source_reference",
            "created_at",
            "updated_at",
        ]
        # `status` and `approved_by` move through the colon-actions, which run
        # the segregation-of-duties check and the ledger posting a PATCH would
        # bypass. `expense_no` is allocated at creation. `created_by` and `submitted_by` are shown
        # so a client can hide Approve from both; the service still enforces it. The source is set
        # only by `services.record_module_expense`.
        read_only_fields = [
            "id",
            "expense_no",
            "status",
            "approved_by",
            "created_by",
            "submitted_by",
            "gross_amount",
            "source_module",
            "source_reference",
            "created_at",
            "updated_at",
        ]

    def validate_amount(self, value: Decimal) -> Decimal:
        if problems := services.expense_problems(amount=value):
            raise serializers.ValidationError(problems["amount"])
        return value

    def validate_payment_method(self, value: str | None) -> str | None:
        """§15 excludes `online_gateway` by name — a school does not pay a
        supplier through its own fee gateway. The CHECK holds it too; this is
        what gives the person filling in the form the field."""
        if problems := services.expense_problems(payment_method=value):
            raise serializers.ValidationError(problems["payment_method"])
        return value

    def validate_receipt_file(self, value: File | None) -> File | None:
        """`GET /expenses/{id}/receipt` signs this file, so it must be the caller's own upload."""
        if value is None or value.pk == getattr(self.instance, "receipt_file_id", None):
            return value
        usable = (
            servable_file(value) is not None
            and value.purpose == EXPENSE_RECEIPT.key
            and value.created_by == self.context["request"].user.pk
        )
        if not usable:
            # The unknown-id error, echoing the id as sent, so the file's existence is not revealed.
            sent_id = self.initial_data.get("receipt_file")
            self.fields["receipt_file"].fail("does_not_exist", pk_value=sent_id)
        return value

    def validate(self, attrs: dict) -> dict:
        category = attrs.get("expense_category") or getattr(self.instance, "expense_category", None)
        if problems := services.expense_problems(category=category):
            raise serializers.ValidationError(problems)
        if self.instance is not None and self.instance.status != ExpenseStatus.DRAFT:
            raise serializers.ValidationError(
                {
                    "status": (
                        f"This expense is {self.instance.get_status_display().lower()} "
                        "and its figures are fixed. Reject it and record a new one."
                    )
                }
            )
        return attrs


class BudgetSerializer(serializers.ModelSerializer):
    class Meta:
        model = Budget
        fields = [
            "id",
            "name",
            "ledger_account",
            "expense_category",
            "campus",
            "period_start",
            "period_end",
            "amount",
            "status",
            "approved_by",
            "notes",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "status", "approved_by", "created_at", "updated_at"]

    def validate(self, attrs: dict) -> dict:
        """Exactly one target, and a period that runs forwards.

        Both are CHECKs as well. A budget against both an account and a
        category would be double-counted by the variance report, and one
        against neither describes nothing — so the field error names which.
        """
        account = attrs.get("ledger_account", getattr(self.instance, "ledger_account", None))
        category = attrs.get("expense_category", getattr(self.instance, "expense_category", None))
        if bool(account) == bool(category):
            raise serializers.ValidationError(
                "Name exactly one of `ledger_account` or `expense_category` — a budget "
                "against both is counted twice by the variance report."
            )

        start = attrs.get("period_start", getattr(self.instance, "period_start", None))
        end = attrs.get("period_end", getattr(self.instance, "period_end", None))
        if start and end and end < start:
            raise serializers.ValidationError(
                {"period_end": "A budget period cannot end before it starts."}
            )

        amount = attrs.get("amount", getattr(self.instance, "amount", None))
        if amount is not None and amount <= 0:
            raise serializers.ValidationError({"amount": "A budget must be for a positive amount."})
        return attrs


class FinanceReportQuerySerializer(serializers.Serializer):
    """`GET/POST /reports/finance-summary` — §13's parameterised entry point.

    The campus, session and class filters are plain UUIDs rather than model
    choice fields, so an id from another tenant is an empty report and not a
    different status from an unknown one (AGENTS.md invariant 2).
    """

    kind = serializers.ChoiceField(choices=[(key, key) for key in reports.REPORT_KINDS])
    date_from = serializers.DateField()
    date_to = serializers.DateField()
    student = serializers.UUIDField(required=False, allow_null=True)
    campus_id = serializers.UUIDField(
        required=False,
        allow_null=True,
        help_text="The student's campus (an expense's, for `expense-register`).",
    )
    academic_session_id = serializers.UUIDField(
        required=False,
        allow_null=True,
        help_text="The invoice's session (the grant's, or the student's enrollment, for grants).",
    )
    class_id = serializers.UUIDField(
        required=False,
        allow_null=True,
        help_text="The class the invoice was billed to (the student's enrollment, for grants).",
    )
    group_by = serializers.ChoiceField(
        choices=["day", "method", "cashier"], required=False, default="day"
    )
    format = serializers.ChoiceField(choices=["csv", "xlsx", "pdf"], required=False, default="csv")

    @staticmethod
    def check_period_order(attrs: dict) -> None:
        """Shared with the summary request, which keeps this rule and drops the rest."""
        if attrs["date_to"] < attrs["date_from"]:
            raise serializers.ValidationError(
                {"date_to": "The end of the period cannot precede its start."}
            )

    def validate(self, attrs: dict) -> dict:
        self.check_period_order(attrs)
        if attrs["kind"] == "student-ledger" and not attrs.get("student"):
            raise serializers.ValidationError(
                {"student": "A student ledger needs the student it is for."}
            )
        allowed = reports.REPORT_FILTERS_BY_KIND[attrs["kind"]]
        refused = {
            name: "This report cannot be filtered this way."
            for name in ("campus_id", "academic_session_id", "class_id")
            if attrs.get(name) is not None and name not in allowed
        }
        if refused:
            raise serializers.ValidationError(refused)
        return attrs

    def report_filters(self) -> reports.ReportFilters:
        """The validated campus/session/class filters, as the report engine takes them."""
        data = self.validated_data
        return reports.ReportFilters(
            campus_id=data.get("campus_id"),
            academic_session_id=data.get("academic_session_id"),
            class_id=data.get("class_id"),
        )


class FinanceReportSummaryRequestSerializer(FinanceReportQuerySerializer):
    """`POST /reports/finance-summary:summarize`: which report, over which period.

    The report's own parameters minus `student`, `format` and the campus, session
    and class filters: a student ledger is never summarised
    (`services.report_summary_facts` answers 422 on `kind`), a summary is not an
    export, and the summary's facts cover the whole school's period, so a filter it
    would silently ignore is not accepted.
    """

    student = None
    format = None
    campus_id = None
    academic_session_id = None
    class_id = None

    def validate(self, attrs: dict) -> dict:
        self.check_period_order(attrs)
        return attrs


class FinanceReportSummarySerializer(serializers.Serializer):
    """An AI-generated summary (AI-FEE-02). `ai_generated` is always true: the client
    labels the text "AI-generated" wherever it shows it (ai-governance.md §8)."""

    summary = serializers.CharField(allow_blank=True)
    facts = serializers.DictField(child=serializers.CharField())
    model = serializers.CharField(allow_blank=True)
    prompt_version = serializers.CharField()
    ai_request_id = serializers.UUIDField()
    ai_generated = serializers.BooleanField()


class FinanceReportSummaryMetaSerializer(serializers.Serializer):
    budget_warning = serializers.BooleanField()


class FinanceReportSummaryResponseSerializer(serializers.Serializer):
    data = FinanceReportSummarySerializer()
    meta = FinanceReportSummaryMetaSerializer()
