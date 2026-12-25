from __future__ import annotations

import uuid

from core.ai.features import GATEWAY_FLAG
from core.tenancy.features import is_feature_enabled, registry

registry.register(
    "module.inventory",
    "Inventory and assets (stock, assets, suppliers, purchase orders).",
    default_enabled=False,
)

# Calculated in the database, with no model call.
REORDER_INSIGHT = registry.register(
    "ai.inventory-reorder",
    "Inventory reorder suggestions from past use (AI-INV-01, calculated, advisory).",
    default_enabled=False,
).key
MAINTENANCE_INSIGHT = registry.register(
    "ai.inventory-maintenance",
    "Assets with unusual repair counts or costs (AI-INV-03, calculated, advisory).",
    default_enabled=False,
).key


def detector_enabled(key: str, *, tenant_id: uuid.UUID) -> bool:
    """Whether the detector's own flag and the AI gateway are both on (ai-governance.md §1.7)."""
    return is_feature_enabled(GATEWAY_FLAG, tenant_id=tenant_id) and is_feature_enabled(
        key, tenant_id=tenant_id
    )
