"""The approval chain of a leave policy (hr-leave.md §7, decision 2).

The chain's shape and validator are `core.approvals.chain`'s, shared by the policy serializer and
the `/hr-settings` default chain. This is the fallback order that says which chain a policy runs.
"""

from __future__ import annotations

from apps.hr_leave.settings import services as settings_services
from core.approvals.chain import (
    MAX_CHAIN_STEPS,
    MIN_CHAIN_STEPS,
    assignable_roles,
    validate_chain,
)

__all__ = ["assignable_roles", "effective_chain", "validate_chain"]


def effective_chain(policy) -> list[dict]:
    """The chain a request under ``policy`` runs: its own, else the school default.

    The school default is `tenant_settings.hr.default_leave_approval_chain`, and when that is
    unset too, a single `any` step (decision 2). A stored chain that no longer validates
    structurally is treated as absent rather than failing a request.
    """
    own = policy.approval_chain
    if isinstance(own, list) and MIN_CHAIN_STEPS <= len(own) <= MAX_CHAIN_STEPS:
        return [dict(step) for step in own]
    return [dict(step) for step in settings_services.hr_settings().default_chain]
