"""`:dispose` and `:recover`: transitions, recorded details, audit, scope and access."""

from __future__ import annotations

from apps.inventory_assets.models import AssetStatus
from apps.inventory_assets.tests.base import ASSET_MAINTENANCE_URL, AssetTestCase
from apps.inventory_assets.tests.factories import (
    UserFactory,
    asset,
    assignment,
    authenticate,
    campus,
    disposed_asset,
    finished_repair,
    grant,
    grant_default_role,
    maintenance,
)
from core.rbac.models import RecordScope

VIEW, DISPOSE = "inventory.asset.view", "inventory.asset.dispose"


class DisposalTests(AssetTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(VIEW, DISPOSE)

    def dispose(self, row, outcome: str = "disposed", reason: str = "Beyond repair"):
        return self.act(row, "dispose", outcome=outcome, reason=reason)

    def test_both_outcomes_record_who_when_and_why(self) -> None:
        for outcome in ("disposed", "lost"):
            with self.subTest(outcome):
                row = asset(self.tenant)

                response = self.dispose(row, outcome)

                self.assertEqual(response.status_code, 200, response.content)
                stored = self.stored(row)
                self.assertEqual(
                    (stored.status, stored.disposed_on, stored.disposed_by, stored.disposal_reason),
                    (outcome, self.tenant.local_date(), self.user.pk, "Beyond repair"),
                )
                self.assertEqual(response.json()["data"]["status"], outcome)
                entry = self.audit_entry("dispose", row)
                self.assertEqual(entry.before["status"], "in_store")
                self.assertEqual(entry.after["status"], outcome)

    def test_a_lost_asset_can_be_disposed(self) -> None:
        row = asset(self.tenant, status=AssetStatus.LOST)

        self.assertEqual(self.dispose(row).status_code, 200)
        self.assertEqual(self.stored(row).status, AssetStatus.DISPOSED)

    def test_dispose_refused_while_assigned_or_with_an_open_repair(self) -> None:
        held = assignment(self.tenant).asset
        in_repair = asset(self.tenant, status=AssetStatus.UNDER_MAINTENANCE)
        for row in (held, in_repair):
            for outcome in ("disposed", "lost"):
                with self.subTest(row.status, outcome=outcome):
                    self.assert_refused(self.dispose(row, outcome), "status")
                    self.assertEqual(self.stored(row).status, row.status)

    def test_an_asset_that_left_the_register_does_not_leave_again(self) -> None:
        disposed, lost = disposed_asset(self.tenant), asset(self.tenant, status=AssetStatus.LOST)
        for row, outcome in ((disposed, "disposed"), (disposed, "lost"), (lost, "lost")):
            with self.subTest(row.status, outcome=outcome):
                self.assert_refused(self.dispose(row, outcome), "status")

    def test_an_outcome_and_a_reason_are_required(self) -> None:
        row = asset(self.tenant)
        for body in ({"outcome": "disposed"}, {"outcome": "disposed", "reason": " "}):
            with self.subTest(body):
                response = self.act(row, "dispose", **body)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {"reason"})
        for body in ({"reason": "Sold"}, {"reason": "Sold", "outcome": "in_store"}):
            with self.subTest(body):
                response = self.act(row, "dispose", **body)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(self.field_errors(response), {"outcome"})
        self.assertEqual(self.stored(row).status, AssetStatus.IN_STORE)

    def test_only_a_lost_asset_can_be_recovered(self) -> None:
        refused = [
            asset(self.tenant),
            assignment(self.tenant).asset,
            asset(self.tenant, status=AssetStatus.UNDER_MAINTENANCE),
            disposed_asset(self.tenant),
        ]
        for row in refused:
            with self.subTest(row.status):
                self.assert_refused(self.act(row, "recover", reason="Found"), "status")
                self.assertEqual(self.stored(row).status, row.status)

    def test_recovery_clears_the_loss_and_the_audit_keeps_the_reason(self) -> None:
        row = asset(self.tenant)
        self.assertEqual(self.dispose(row, "lost", reason="Not in the lab").status_code, 200)

        response = self.act(row, "recover", reason="Found in the bus")

        self.assertEqual(response.status_code, 200, response.content)
        stored = self.stored(row)
        self.assertEqual(
            (stored.status, stored.disposed_on, stored.disposed_by, stored.disposal_reason),
            ("in_store", None, None, ""),
        )
        entry = self.audit_entry("recover", row)
        self.assertEqual(entry.before["disposal_reason"], "Not in the lab")
        self.assertEqual(entry.after["recovery_reason"], "Found in the bus")

    def test_a_recovery_needs_a_reason(self) -> None:
        row = asset(self.tenant, status=AssetStatus.LOST)

        response = self.act(row, "recover")

        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(self.field_errors(response), {"reason"})
        self.assertEqual(self.stored(row).status, AssetStatus.LOST)


class DisposalWithOpenRepairTests(AssetTestCase):
    def test_dispose_refused_with_a_scheduled_record(self) -> None:
        self.allow(VIEW, DISPOSE, "inventory.maintenance.view", "inventory.maintenance.update")
        for outcome in ("disposed", "lost"):
            with self.subTest(outcome):
                row = asset(self.tenant)
                planned = maintenance(self.tenant, asset=row)
                finished_repair(self.tenant, asset=row)

                refused = self.act(row, "dispose", outcome=outcome, reason="Broken")
                self.assert_refused(refused, "status")
                self.assertEqual(self.stored(row).status, AssetStatus.IN_STORE)

                self.client.post(f"{ASSET_MAINTENANCE_URL}/{planned.pk}:cancel")
                accepted = self.act(row, "dispose", outcome=outcome, reason="Broken")
                self.assertEqual(accepted.status_code, 200, accepted.content)


class DisposalAccessTests(AssetTestCase):
    def dispose_then_recover(self, row) -> list[int]:
        return [
            self.act(row, "dispose", outcome="lost", reason="Missing").status_code,
            self.act(row, "recover", reason="Found").status_code,
        ]

    def test_both_actions_need_the_dispose_key(self) -> None:
        row = asset(self.tenant)
        self.allow(VIEW, "inventory.asset.assign", "inventory.asset.update")
        self.assertEqual(self.dispose_then_recover(row), [403, 403])

        self.allow(DISPOSE)
        self.assertEqual(self.dispose_then_recover(row), [200, 200])

    def test_store_keeper_cannot_dispose(self) -> None:
        for slug, expected in (("store_keeper", 403), ("it_admin", 403), ("school_admin", 200)):
            with self.subTest(slug):
                user = UserFactory(tenant=self.tenant)
                grant_default_role(user, slug)
                authenticate(self.client, user)

                self.assertEqual(self.dispose_then_recover(asset(self.tenant)), [expected] * 2)

    def test_an_asset_on_a_campus_out_of_scope_is_404(self) -> None:
        grant(self.user, VIEW, DISPOSE, scope=RecordScope.CAMPUS, scope_ref=self.campus.pk)
        own = asset(self.tenant, campus=self.campus)
        elsewhere = asset(self.tenant, campus=campus(self.tenant))

        self.assertEqual(self.dispose_then_recover(own), [200, 200])
        self.assertEqual(self.dispose_then_recover(elsewhere), [404, 404])
        self.assertEqual(self.stored(elsewhere).status, AssetStatus.IN_STORE)
