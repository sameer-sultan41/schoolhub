"""A discount or a scholarship reduces a bill only after a second person approves it (ADR-0080)."""

from __future__ import annotations

import datetime
import uuid
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from unittest import mock

from django.test import TransactionTestCase

from apps.fees_finance import reports, services
from apps.fees_finance.models import (
    Discount,
    DiscountStatus,
    FeeInvoice,
    Fine,
    Scholarship,
    ScholarshipStatus,
)
from apps.fees_finance.tests.base import SESSION_END, SESSION_START, FeesFinanceAPITestCase
from apps.fees_finance.tests.concurrency import call_in_thread
from apps.fees_finance.tests.factories import (
    AcademicSessionFactory,
    CampusFactory,
    DiscountFactory,
    ScholarshipFactory,
    StudentFactory,
    TenantFactory,
    UserFactory,
    authenticate,
    grant,
)
from apps.fees_finance.views import DiscountViewSet, ScholarshipViewSet
from apps.school_organization.tests.factories import grant_default_role
from core.api.exceptions import DomainRuleViolation
from core.audit.models import AuditLog
from core.rbac.registry import registry
from core.tenancy.context import tenant_atomic, tenant_context
from core.tenancy.tests.concurrency import LOCK_WAIT_SECONDS, LockWaitMixin

#: path -> (the undecided status, the approved one)
KINDS = {
    "discounts": (DiscountStatus.PENDING, DiscountStatus.ACTIVE),
    "scholarships": (ScholarshipStatus.APPLIED, ScholarshipStatus.APPROVED),
}
MODELS = {"discounts": Discount, "scholarships": Scholarship}


class GrantApprovalTestCase(FeesFinanceAPITestCase):
    """`self.user` adds grants; `self.approver` is the second person."""

    def setUp(self) -> None:
        super().setUp()
        self.approver = UserFactory(tenant=self.tenant)
        grant(self.approver, "fees.discount.view", "fees.discount.approve")

    def body(self, path: str, **overrides) -> dict:
        type_field = "discount_type" if path == "discounts" else "coverage_type"
        return {
            "student": str(self.student.pk),
            "academic_session": str(self.session.pk),
            "name": "Sibling reduction",
            type_field: "percent",
            "value": "20.00",
            ("reason" if path == "discounts" else "notes"): "Second child enrolled",
            **overrides,
        }

    def add(self, path: str, **overrides) -> dict:
        """One undecided grant, added through the API by `self.user`."""
        self.as_user(self.user)
        response = self.client.post(f"/api/v1/{path}", self.body(path, **overrides), format="json")
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["data"]

    def as_user(self, user) -> None:
        authenticate(self.client, user)

    def decide(self, path: str, row: dict, action: str = "approve", **body):
        return self.client.post(
            f"/api/v1/{path}/{row['id']}:{action}",
            {"updated_at": row["updated_at"], **body},
            format="json",
        )

    def approve(self, path: str, row: dict):
        self.as_user(self.approver)
        return self.decide(path, row)

    def patch(self, path: str, row: dict, **body):
        return self.client.patch(f"/api/v1/{path}/{row['id']}", body, format="json")

    def stored(self, path: str, row: dict):
        with tenant_context(self.tenant.id):
            return MODELS[path].objects.get(pk=row["id"])

    def assert_refused(self, response, field: str) -> None:
        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(response.json()["error"]["details"][0]["field"], field)


class DecisionTests(GrantApprovalTestCase):
    def test_a_new_grant_waits_and_names_no_approver(self) -> None:
        for path, (waiting, _) in KINDS.items():
            with self.subTest(path=path):
                row = self.add(path, approved_by=str(self.user.pk))
                self.assertEqual(row["status"], waiting)
                self.assertIsNone(row["approved_by"])
                self.assertEqual(row["requested_by"], str(self.user.pk))

    def test_a_discount_cannot_be_added_as_active(self) -> None:
        row = self.add("discounts", status=DiscountStatus.ACTIVE)

        self.assertEqual(row["status"], DiscountStatus.PENDING)

    def test_an_award_cannot_be_added_as_approved(self) -> None:
        for state in (ScholarshipStatus.APPROVED, ScholarshipStatus.ACTIVE):
            with self.subTest(status=state):
                response = self.client.post(
                    "/api/v1/scholarships", self.body("scholarships", status=state), format="json"
                )
                self.assertEqual(response.status_code, 400, response.content)

    def test_a_second_person_approves(self) -> None:
        for path, (_, approved) in KINDS.items():
            with self.subTest(path=path):
                row = self.add(path)
                response = self.approve(path, row)

                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(response.json()["data"]["status"], approved)
                self.assertEqual(response.json()["data"]["approved_by"], str(self.approver.pk))
                audit = AuditLog.objects.get(resource_id=row["id"], action="approve")
                self.assertEqual(audit.actor_id, self.approver.pk)
                self.assertEqual(audit.after["status"], approved)
                self.assertEqual(audit.after["value"], "20.00")

    def test_the_person_who_added_it_cannot_decide_it(self) -> None:
        for path, (waiting, _) in KINDS.items():
            row = self.add(path)
            for action in ("approve", "reject"):
                with self.subTest(path=path, action=action):
                    response = self.decide(path, row, action, reason="Mine")
                    self.assert_refused(response, "approved_by")
                    self.assertEqual(self.stored(path, row).status, waiting)

    def test_an_owner_who_added_it_cannot_approve_it(self) -> None:
        owner = UserFactory(tenant=self.tenant)
        grant_default_role(owner, "school_owner")
        grant(owner, "fees.discount.create", "fees.scholarship.create")
        for path in KINDS:
            with self.subTest(path=path):
                self.as_user(owner)
                response = self.client.post(f"/api/v1/{path}", self.body(path), format="json")
                self.assertEqual(response.status_code, 201, response.content)
                self.assert_refused(self.decide(path, response.json()["data"]), "approved_by")

    def test_a_decided_grant_cannot_be_decided_again(self) -> None:
        for path, (_, approved) in KINDS.items():
            row = self.add(path)
            decided = self.approve(path, row).json()["data"]
            for action in ("approve", "reject"):
                with self.subTest(path=path, action=action):
                    response = self.decide(path, decided, action, reason="Again")
                    self.assert_refused(response, "status")
                    self.assertEqual(self.stored(path, row).status, approved)

    def test_a_grant_changed_since_it_was_read_is_a_409(self) -> None:
        """The value rose after the approver opened it, so they would approve a figure unseen."""
        for path, (waiting, _) in KINDS.items():
            with self.subTest(path=path):
                seen = self.add(path)
                self.assertEqual(self.patch(path, seen, value="90.00").status_code, 200)

                response = self.approve(path, seen)

                self.assertEqual(response.status_code, 409, response.content)
                self.assertEqual(self.stored(path, seen).status, waiting)

    def test_rejecting_needs_a_reason_and_keeps_why_it_was_asked_for(self) -> None:
        for path, asked_in in (("discounts", "reason"), ("scholarships", "notes")):
            with self.subTest(path=path):
                row = self.add(path)
                self.as_user(self.approver)
                self.assertEqual(self.decide(path, row, "reject").status_code, 400)

                response = self.decide(path, row, "reject", reason="Not eligible")

                self.assertEqual(response.status_code, 200, response.content)
                stored = self.stored(path, row)
                self.assertEqual(stored.status, "rejected")
                self.assertEqual(stored.decision_note, "Not eligible")
                self.assertIsNone(stored.approved_by)
                self.assertEqual(getattr(stored, asked_in), "Second child enrolled")

    def test_deciding_needs_the_approve_key(self) -> None:
        outsider = UserFactory(tenant=self.tenant)
        grant(
            outsider,
            "fees.discount.view",
            "fees.discount.create",
            "fees.discount.waive",
            "fees.scholarship.create",
        )
        for path in KINDS:
            row = self.add(path)
            self.as_user(outsider)
            for action in ("approve", "reject"):
                with self.subTest(path=path, action=action):
                    response = self.decide(path, row, action, reason="No")
                    self.assertEqual(response.status_code, 403)

    def test_the_accountant_and_the_owner_approve_by_default(self) -> None:
        roles = {spec.key: set(spec.default_roles) for spec in registry.for_module("fees")}

        self.assertEqual(roles["fees.discount.approve"], {"accountant", "school_owner"})


class EditTests(GrantApprovalTestCase):
    def test_only_who_added_it_can_edit_it_while_it_waits(self) -> None:
        """Otherwise someone writes a figure into another person's grant and approves it."""
        editor = UserFactory(tenant=self.tenant)
        grant(
            editor,
            "fees.discount.view",
            "fees.discount.create",
            "fees.discount.approve",
            "fees.scholarship.create",
        )
        for path in KINDS:
            with self.subTest(path=path):
                row = self.add(path)
                self.as_user(editor)
                self.assert_refused(self.patch(path, row, value="90.00"), "requested_by")
                self.assertEqual(self.stored(path, row).value, Decimal("20.00"))

                self.as_user(self.user)
                self.assertEqual(self.patch(path, row, value="25.00").status_code, 200)

    def test_a_decided_discount_cannot_be_edited(self) -> None:
        row = self.add("discounts")
        self.approve("discounts", row)
        self.as_user(self.user)

        response = self.patch("discounts", row, value="90.00")

        self.assertEqual(response.status_code, 409, response.content)
        self.assertEqual(self.stored("discounts", row).value, Decimal("20.00"))

    def test_an_approved_award_keeps_its_terms(self) -> None:
        row = self.add("scholarships")
        self.approve("scholarships", row)
        self.as_user(self.user)
        with tenant_context(self.tenant.id):
            next_session = AcademicSessionFactory(
                tenant=self.tenant,
                start_date=SESSION_END + datetime.timedelta(days=1),
                end_date=SESSION_END + datetime.timedelta(days=300),
            )
        changes = {
            "academic_session": str(next_session.pk),
            "value": "90.00",
            "coverage_type": "fixed",
            "student": str(self.students[1].pk),
        }
        for field, value in changes.items():
            with self.subTest(field=field):
                self.assert_refused(self.patch("scholarships", row, **{field: value}), field)

        allowed = self.patch("scholarships", row, sponsor="Alumni fund", value="20.00")
        self.assertEqual(allowed.status_code, 200, allowed.content)
        self.assertEqual(self.stored("scholarships", row).sponsor, "Alumni fund")

    def test_a_patch_cannot_decide_an_award(self) -> None:
        row = self.add("scholarships")
        for state in (ScholarshipStatus.APPROVED, ScholarshipStatus.REJECTED):
            with self.subTest(status=state):
                self.assert_refused(self.patch("scholarships", row, status=state), "status")
        self.assertEqual(self.stored("scholarships", row).status, ScholarshipStatus.APPLIED)

    def test_an_edit_that_lost_to_an_approval_changes_nothing(self) -> None:
        """The edit loaded the row while it waited; the approval landed before the save."""
        cases = (
            ("discounts", DiscountViewSet, 409, DiscountStatus.ACTIVE),
            ("scholarships", ScholarshipViewSet, 422, ScholarshipStatus.APPROVED),
        )
        for path, viewset, refusal, approved in cases:
            with self.subTest(path=path):
                row = self.add(path)
                stale = self.stored(path, row)
                self.assertEqual(self.approve(path, row).status_code, 200)
                self.as_user(self.user)

                with mock.patch.object(viewset, "get_object", return_value=stale):
                    response = self.patch(path, row, value="90.00")

                self.assertEqual(response.status_code, refusal, response.content)
                stored = self.stored(path, row)
                self.assertEqual((stored.status, stored.value), (approved, Decimal("20.00")))

    def test_only_an_active_discount_can_be_revoked(self) -> None:
        pending = self.add("discounts")
        rejected = self.add("discounts", name="Another")
        self.as_user(self.approver)
        self.decide("discounts", rejected, "reject", reason="Not eligible")
        self.as_user(self.user)
        for row in (pending, rejected):
            response = self.client.post(
                f"/api/v1/discounts/{row['id']}:revoke", {"reason": "Left"}, format="json"
            )
            self.assert_refused(response, "status")


class EffectTests(GrantApprovalTestCase):
    def bill(self, structure, month: int) -> Decimal:
        """Run September's or October's bills; returns the student's discount total."""
        period = datetime.date(2026, month, 1)
        with tenant_context(self.tenant.id):
            services.generate_invoices(
                structure=structure,
                period_start=period,
                actor_id=self.user.pk,
                tenant_id=self.tenant.pk,
            )
            return FeeInvoice.objects.get(
                student=self.student, period_label=period.strftime("%Y-%m")
            ).discount_total

    def assert_bills_only_once_approved(self, path: str) -> None:
        structure, _, _ = self.active_structure(amount=Decimal("1000.00"))
        row = self.add(path)
        before = self.bill(structure, 9)
        self.approve(path, row)
        after = self.bill(structure, 10)

        self.assertEqual((before, after), (Decimal("0.00"), Decimal("200.00")))

    def test_a_bill_ignores_a_waiting_discount_and_applies_an_approved_one(self) -> None:
        self.assert_bills_only_once_approved("discounts")

    def test_a_bill_ignores_an_applied_award_and_applies_an_approved_one(self) -> None:
        self.assert_bills_only_once_approved("scholarships")

    def test_a_family_sees_no_undecided_or_rejected_discount_and_no_rejected_award(self) -> None:
        grant(self.guardian_user, "fees.discount.view", scope="own", is_restricted_principal=True)
        hidden = {
            "discounts": (DiscountStatus.PENDING, DiscountStatus.REJECTED),
            "scholarships": (ScholarshipStatus.REJECTED,),
        }
        shown = {"discounts": DiscountStatus.ACTIVE, "scholarships": ScholarshipStatus.APPLIED}
        factories = {"discounts": DiscountFactory, "scholarships": ScholarshipFactory}
        self.as_user(self.guardian_user)
        for path, states in hidden.items():
            with self.subTest(path=path):
                common = {
                    "tenant": self.tenant,
                    "student": self.student,
                    "academic_session": self.session,
                }
                with tenant_context(self.tenant.id):
                    rows = [factories[path](**common, status=s, approved_by=None) for s in states]
                    visible = factories[path](**common, status=shown[path])

                listed = self.client.get(f"/api/v1/{path}").json()["data"]
                self.assertEqual([row["id"] for row in listed], [str(visible.pk)])
                for row in rows:
                    detail = self.client.get(f"/api/v1/{path}/{row.pk}")
                    self.assertEqual(detail.status_code, 404)

    def test_the_grants_register_lists_only_granted_reductions(self) -> None:
        for path in KINDS:
            self.add(path)
            rejected = self.add(path, name="Turned down")
            granted = self.add(path, name=f"Granted {path}")
            self.as_user(self.approver)
            self.decide(path, rejected, "reject", reason="Not eligible")
            self.decide(path, granted)

        with tenant_context(self.tenant.id):
            sources = {
                "discounts": Discount.objects.alive(),
                "scholarships": Scholarship.objects.alive(),
                "fines": Fine.objects.alive(),
            }
            rows = reports.grant_and_waiver_register(**sources)
            counts = reports.grant_register_counts(**sources)["rows"]

        self.assertEqual(
            {row["name"] for row in rows}, {"Granted discounts", "Granted scholarships"}
        )
        self.assertTrue(all(row["approved_by"] == self.approver.pk for row in rows))
        self.assertEqual(
            counts,
            [
                {"kind": "discount", "status": DiscountStatus.ACTIVE, "count": 1},
                {"kind": "scholarship", "status": ScholarshipStatus.APPROVED, "count": 1},
            ],
        )


class SimultaneousDecisionTests(LockWaitMixin, TransactionTestCase):
    """Two approvers at once, each on its own connection (L30)."""

    def test_the_second_decision_waits_and_is_refused(self) -> None:
        tenant = TenantFactory()
        with tenant_atomic(tenant.id):
            discount = DiscountFactory(
                tenant=tenant,
                student=StudentFactory(tenant=tenant, campus=CampusFactory(tenant=tenant)),
                academic_session=AcademicSessionFactory(
                    tenant=tenant, start_date=SESSION_START, end_date=SESSION_END
                ),
                status=DiscountStatus.PENDING,
                approved_by=None,
            )
        seen_at = discount.updated_at
        first_approver, second_approver = uuid.uuid4(), uuid.uuid4()

        def decide(actor_id: uuid.UUID, *, approve: bool) -> Discount:
            return services.decide_discount(
                discount=discount, approve=approve, note="No", seen_at=seen_at, actor_id=actor_id
            )

        with ThreadPoolExecutor(max_workers=1) as pool:
            with tenant_atomic(tenant.id):
                decide(first_approver, approve=True)
                contending = pool.submit(
                    call_in_thread, tenant.id, lambda: decide(second_approver, approve=False)
                )
                self.wait_until_blocked(contending)
            with self.assertRaises(DomainRuleViolation):
                contending.result(timeout=LOCK_WAIT_SECONDS)

        with tenant_atomic(tenant.id):
            discount.refresh_from_db()
        self.assertEqual(
            (discount.status, discount.approved_by), (DiscountStatus.ACTIVE, first_approver)
        )
