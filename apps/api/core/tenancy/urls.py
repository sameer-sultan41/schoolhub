"""Absolute links into the dashboard: a school's own host, or the platform's.

The dashboard serves each school on `<slug>.app.<PLATFORM_DOMAIN>` (apps/dashboard's
`lib/host.ts` explains the `app.` label). Links are built from settings, never from the
request's Host header, so a forged Host cannot point a link at another site.
"""

from __future__ import annotations

from django.conf import settings

from core.tenancy.models import Tenant


def tenant_app_url(tenant: Tenant, path: str) -> str:
    """``<scheme>://<slug>.app.<PLATFORM_DOMAIN>[:port]<path>``; ``path`` starts with ``/``."""
    return _dashboard_url(f"{tenant.slug}.app.{settings.PLATFORM_DOMAIN}", path)


def platform_app_url(path: str) -> str:
    """``<scheme>://app.<PLATFORM_DOMAIN>[:port]<path>``: the dashboard with no school's host."""
    return _dashboard_url(f"app.{settings.PLATFORM_DOMAIN}", path)


def _dashboard_url(host: str, path: str) -> str:
    if not path.startswith("/"):
        raise ValueError("path must start with '/'")
    port = settings.DASHBOARD_URL_PORT
    netloc = f"{host}:{port}" if port else host
    return f"{settings.DASHBOARD_URL_SCHEME}://{netloc}{path}"
