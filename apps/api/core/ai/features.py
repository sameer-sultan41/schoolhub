"""The gateway-wide kill switch.

On by default, platform-wide: a kill switch can only ever be forced *off* by a
tenant override or by ops (``core.tenancy.features.is_feature_enabled``), so a
default-off one could never be turned on. Each AI feature carries its own flag,
default off, which is the per-tenant opt-in (ai-governance.md §1.7, §7.5).
"""

import uuid

from core.tenancy.features import is_feature_enabled, registry

GATEWAY_FLAG = registry.register(
    "ai.gateway",
    "Every AI feature on the platform. Turn off to stop all AI calls for a school.",
    default_enabled=True,
    is_kill_switch=True,
).key


def ai_feature_enabled(flag_key: str, *, tenant_id: uuid.UUID) -> bool:
    """Whether an AI feature may run for a school: its own flag and the kill switch are both on.

    The one place this rule lives. The gateway asks it before every call. A view asks it before
    reading any data for a feature, and so does a detector that makes no model call: a school
    that turns AI off expects every AI feature off (ai-governance.md §1.7).
    """
    return is_feature_enabled(GATEWAY_FLAG, tenant_id=tenant_id) and is_feature_enabled(
        flag_key, tenant_id=tenant_id
    )
