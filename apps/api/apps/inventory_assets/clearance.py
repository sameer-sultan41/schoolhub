"""What inventory reports when a staff member leaves.

`InventoryAssetsConfig.ready()` registers it.
"""

from __future__ import annotations

from apps.inventory_assets.models import AssetAssignment, AssignmentStatus
from apps.inventory_assets.views import FEATURE
from apps.staff_management.models import Staff
from core.tenancy.features import is_feature_enabled

#: Assets named in the blocker; the rest are only counted.
MAX_ASSETS_NAMED = 5


def staff_clearance(staff: Staff) -> list[str]:
    if not is_feature_enabled(FEATURE, tenant_id=staff.tenant_id):
        return []
    held = list(
        AssetAssignment.objects.alive()
        .filter(staff_id=staff.pk, status=AssignmentStatus.ACTIVE)
        .order_by("asset__asset_tag")
        .values_list("asset__name", "asset__asset_tag")
    )
    if not held:
        return []
    named = ", ".join(f"{name} ({tag})" for name, tag in held[:MAX_ASSETS_NAMED])
    hidden = len(held) - MAX_ASSETS_NAMED
    more = f" and {hidden} more" if hidden > 0 else ""
    noun = "asset" if len(held) == 1 else "assets"
    return [f"{len(held)} school {noun} not returned: {named}{more}. Each must be returned first."]
