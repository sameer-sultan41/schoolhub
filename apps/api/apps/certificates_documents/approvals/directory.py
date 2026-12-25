"""The school's possible approvers, each looked up at most once in a request."""

from __future__ import annotations

import uuid
from functools import cached_property

from django.db.models import QuerySet

from apps.certificates_documents.approvals.eligibility import APPROVE_KEY, approver_for
from core.approvals.approvers import Approver, approvers_for
from core.rbac.models import User
from core.rbac.permissions import holders_of_permission, live_restricted_role_assignments


def approve_key_holders(tenant_id: uuid.UUID | None) -> QuerySet[User]:
    """Users the approve routes let in; they refuse every student and guardian."""
    return (
        holders_of_permission(APPROVE_KEY, tenant_id=tenant_id)
        .exclude(pk__in=live_restricted_role_assignments().values("user_id"))
        .order_by("first_name", "last_name", "pk")
    )


class ApproverDirectory:
    """One school's approve-key holders with their roles and scopes, read when first needed.

    Make one per request or task and never keep it longer: permissions must be fresh each time.
    """

    def __init__(self, tenant_id: uuid.UUID | None) -> None:
        self._tenant_id = tenant_id
        self._others: dict[uuid.UUID, Approver] = {}

    @cached_property
    def holders(self) -> dict[uuid.UUID, User]:
        return {user.pk: user for user in approve_key_holders(self._tenant_id)}

    @cached_property
    def _holding(self) -> dict[uuid.UUID, Approver]:
        return approvers_for(self.holders, permission=APPROVE_KEY)

    def approver(self, user_id: uuid.UUID) -> Approver:
        if user_id in self.holders:
            return self._holding[user_id]
        if user_id not in self._others:
            self._others[user_id] = approver_for(user_id)
        return self._others[user_id]
