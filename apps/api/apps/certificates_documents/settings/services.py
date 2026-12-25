"""The `tenant_settings.certificates` keys: one place that reads them and one that writes them.

Every key has a named default (ADR-0014) and is read defensively: a malformed value falls back
to its default rather than failing the request that needed it.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from apps.school_organization.tenant_settings import lock_settings_row
from core.approvals.chain import DEFAULT_CHAIN, stored_chain
from core.tenancy.models import TenantSettings

CHAIN_KEY = "default_approval_chain"
TC_DUES_KEY = "tc_requires_clear_dues"

DEFAULT_TC_REQUIRES_CLEAR_DUES = True


@dataclass(frozen=True)
class CertificateSettings:
    default_approval_chain: tuple[dict, ...] = DEFAULT_CHAIN
    tc_requires_clear_dues: bool = DEFAULT_TC_REQUIRES_CLEAR_DUES


def certificate_settings_from(certificates: object) -> CertificateSettings:
    """The effective settings of a stored `certificates` value, defaults applied."""
    stored = certificates if isinstance(certificates, dict) else {}
    # The default chain also covers students, who have no manager to approve for them.
    chain = stored_chain(stored.get(CHAIN_KEY), allow_reports_to=False)
    clear_dues = stored.get(TC_DUES_KEY)
    return CertificateSettings(
        default_approval_chain=DEFAULT_CHAIN if chain is None else chain,
        tc_requires_clear_dues=(
            clear_dues if isinstance(clear_dues, bool) else DEFAULT_TC_REQUIRES_CLEAR_DUES
        ),
    )


def certificate_settings() -> CertificateSettings:
    """The bound tenant's effective settings."""
    row = TenantSettings.objects.first()
    return certificate_settings_from(row.certificates if row else {})


def settings_state(settings: CertificateSettings) -> dict:
    """The settings as JSON, for the response body and the audit row."""
    return {
        CHAIN_KEY: list(settings.default_approval_chain),
        TC_DUES_KEY: settings.tc_requires_clear_dues,
    }


def update_certificate_settings(
    *, tenant_id: uuid.UUID, changes: dict, actor_id: uuid.UUID
) -> tuple[TenantSettings, CertificateSettings, CertificateSettings]:
    """Merge ``changes`` into the stored keys; returns the row and the settings before and after.

    A null chain drops the key, so the school returns to the default. Call inside a transaction.
    """
    locked = lock_settings_row(tenant_id=tenant_id, actor_id=actor_id)
    before = certificate_settings_from(locked.certificates)
    merged = dict(locked.certificates) if isinstance(locked.certificates, dict) else {}
    merged.update(changes)
    if merged.get(CHAIN_KEY) is None:
        merged.pop(CHAIN_KEY, None)
    locked.certificates = merged
    locked.updated_by = actor_id
    locked.save(update_fields=["certificates", "updated_by", "updated_at"])
    return locked, before, certificate_settings_from(merged)
