"""The permission-key registry.

Permission keys are code, not data: each module app declares its keys here (or in
its own ``permissions.py`` which registers into this registry at app-ready time).
A migration seeds the database ``permissions`` table from the registry, so the two
can never drift — tests/test_permission_registry.py asserts equality.

Key format: ``module.resource.action`` — see docs/02-architecture/auth-and-rbac.md §2.1.

Every key has a scope (ADR-0036): ``tenant`` keys are held by a school's roles, ``platform``
keys by the platform roles only. The console's keys share the ``platform`` module name with
tenant-side infrastructure keys (``platform.file.view``), so the scope, not the name, decides
who may hold a key; `register` refuses a default role of the other scope.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

from django.db import models

from core.rbac.roles import PLATFORM_ROLES


class PermissionScope(models.TextChoices):
    """Who may hold a key: a school's roles, or the platform roles (ADR-0036)."""

    TENANT = "tenant", "Tenant"
    PLATFORM = "platform", "Platform"


# Standard action vocabulary. Module-specific verbs must be declared in the module's
# own doc §4 and added to EXTRA_ACTIONS so the format check stays meaningful.
STANDARD_ACTIONS = frozenset(
    {"view", "create", "update", "delete", "export", "import", "approve", "publish"}
)

EXTRA_ACTIONS = frozenset(
    {
        "mark",
        "issue",
        "lock",
        "collect",
        "refund",
        "waive",
        "send",
        "broadcast",
        "acknowledge",
        "return",
        "renew",
        "assign",
        "reassign",
        "receive",
        "adjust",
        "dispose",
        "generate",
        "verify",
        "enroll",
        "withdraw",
        "activate",
        "close",
        "execute",
        "convert",
        "run",
        "query",
        "provision",
        "suspend",
        "reinstate",
        "impersonate",
        "request",
        "revoke",
        "oversee",
        # Ask the AI gateway for a summary (fees.report.summarize, AI-FEE-02).
        "summarize",
        # fees-finance §4: a family pays an invoice online; staff manage the school's gateway.
        "pay-online",
        "manage",
        # `students.portal-account.invite`: emails a guardian or student their account link
        # (ADR-0033).
        "invite",
        # `inventory.custody.report-fault`: staff report a fault on an item they hold.
        "report-fault",
        # `inventory.stock-request.fulfil`: the store hands over what a staff request asked for.
        "fulfil",
    }
)

ALL_ACTIONS = STANDARD_ACTIONS | EXTRA_ACTIONS


@dataclass(frozen=True)
class PermissionSpec:
    key: str
    description: str = ""
    default_roles: tuple[str, ...] = field(default_factory=tuple)
    scope: str = PermissionScope.TENANT

    @property
    def module(self) -> str:
        return self.key.split(".")[0]

    @property
    def resource(self) -> str:
        return self.key.split(".")[1]

    @property
    def action(self) -> str:
        return self.key.split(".")[2]


class PermissionRegistry:
    def __init__(self) -> None:
        self._specs: dict[str, PermissionSpec] = {}

    def register(
        self,
        key: str,
        description: str = "",
        default_roles=(),
        *,
        scope: Literal["tenant", "platform"] = "tenant",
    ) -> PermissionSpec:
        parts = key.split(".")
        if len(parts) != 3:
            raise ValueError(f"Permission key must be module.resource.action, got {key!r}")
        module, resource, action = parts
        if action not in ALL_ACTIONS:
            raise ValueError(
                f"Unknown action {action!r} in {key!r}. Add it to EXTRA_ACTIONS and to the "
                f"module doc §4 if it is genuinely a new verb."
            )
        if key in self._specs:
            raise ValueError(f"Duplicate permission key {key!r}")
        if scope not in PermissionScope.values:
            raise ValueError(f"Unknown scope {scope!r} for {key!r}: tenant or platform.")
        crossing = [
            role for role in default_roles if (role in PLATFORM_ROLES) != (scope == "platform")
        ]
        if crossing:
            raise ValueError(
                f"{key!r} is a {scope}-scope key, so it cannot default to {crossing}: "
                "platform keys belong to platform roles only, tenant keys to tenant roles only."
            )
        spec = PermissionSpec(
            key=key,
            description=description,
            default_roles=tuple(default_roles),
            scope=PermissionScope(scope),
        )
        self._specs[key] = spec
        return spec

    def register_crud(
        self,
        module: str,
        resource: str,
        *,
        default_roles=(),
        actions=None,
        scope: Literal["tenant", "platform"] = "tenant",
    ):
        """Convenience for the common view/create/update/delete set."""
        for action in actions or ("view", "create", "update", "delete"):
            self.register(f"{module}.{resource}.{action}", default_roles=default_roles, scope=scope)

    def all(self) -> list[PermissionSpec]:
        return sorted(self._specs.values(), key=lambda s: s.key)

    def keys(self) -> set[str]:
        return set(self._specs)

    def get(self, key: str) -> PermissionSpec:
        return self._specs[key]

    def keys_for_role(self, slug: str) -> list[str]:
        """Every key whose `default_roles` names `slug` — what a real role of that slug gets."""
        return [s.key for s in self.all() if slug in s.default_roles]

    def for_module(self, module: str) -> list[PermissionSpec]:
        return [s for s in self.all() if s.module == module]

    def __contains__(self, key: str) -> bool:
        return key in self._specs


registry = PermissionRegistry()


def load_module_permissions() -> None:
    """Import every installed app's ``permissions`` module so it self-registers."""
    from django.apps import apps
    from django.utils.module_loading import module_has_submodule

    for config in apps.get_app_configs():
        if module_has_submodule(config.module, "permissions"):
            __import__(f"{config.name}.permissions")
