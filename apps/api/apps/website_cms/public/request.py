"""Request plumbing shared by the anonymous public forms: the contact form and admissions.

Not a view module, so another app may import it (ADR-0013). The school is the one
`X-Tenant-Slug` names; when the browser sends `Origin`, that host must serve the same school
(a consistency check, not authentication). A missing `Origin` is allowed for mobile clients
(Invariant 7).
"""

from __future__ import annotations

import contextlib
import io
from collections.abc import Iterator

from rest_framework.exceptions import APIException, NotFound, ParseError, UnsupportedMediaType
from rest_framework.parsers import JSONParser
from rest_framework.request import Request

from apps.website_cms.constants import WebsiteStatus
from apps.website_cms.cors import origin_host
from apps.website_cms.features import FEATURE
from apps.website_cms.hosts import resolve_host, website_status
from core.tenancy.context import tenant_atomic
from core.tenancy.features import is_feature_enabled
from core.tenancy.models import Tenant

TENANT_SLUG_HEADER = "X-Tenant-Slug"
#: Hidden in every public form, so a human leaves it empty; a bot that fills it gets a fake 201.
HONEYPOT_FIELD = "company_website"


class PayloadTooLarge(APIException):
    status_code = 413
    default_detail = "The request body is too large."
    default_code = "payload_too_large"


def json_body(request: Request, *, max_bytes: int) -> dict:
    """The JSON object in the body, read at most ``max_bytes`` + 1 bytes.

    A declared `Content-Length` over the cap is refused without reading; an absent or invalid
    one is still bounded by the read, so `request.data` never buffers an unbounded body.
    """
    if not (request.content_type or "").startswith("application/json"):
        raise UnsupportedMediaType(request.content_type or "")
    declared = request.META.get("CONTENT_LENGTH", "")
    if declared.isdigit() and int(declared) > max_bytes:
        raise PayloadTooLarge
    raw = request.read(max_bytes + 1)
    if len(raw) > max_bytes:
        raise PayloadTooLarge
    data = JSONParser().parse(io.BytesIO(raw))
    if not isinstance(data, dict):
        raise ParseError("Expected a JSON object.")
    return data


def tenant_for_request(request: Request) -> Tenant:
    """The school `X-Tenant-Slug` names, 404 if unknown or if `Origin` is another school's."""
    slug = request.headers.get(TENANT_SLUG_HEADER, "").strip().lower()
    tenant = Tenant.objects.filter(slug=slug, deleted_at__isnull=True).first() if slug else None
    if tenant is None:
        raise NotFound
    origin = request.headers.get("Origin")
    if origin is not None:
        origin_tenant = resolve_host(origin_host(origin) or "")
        if origin_tenant is None or origin_tenant.pk != tenant.pk:
            raise NotFound
    return tenant


@contextlib.contextmanager
def bound_website_tenant(tenant: Tenant, *, require_live: bool = True) -> Iterator[Tenant]:
    """Yield `tenant` bound with `tenant_atomic`, or raise 404.

    404 unless the tenant is operational (`Tenant.is_operational`, the rule
    `operational_tenant` applies), `module.website` is on for it and, when `require_live`,
    its site is live. Each refusal is the same 404, so a caller learns nothing about why.
    """
    if not tenant.is_operational:
        raise NotFound
    with tenant_atomic(tenant.pk):
        if not is_feature_enabled(FEATURE, tenant_id=tenant.pk):
            raise NotFound
        if require_live and website_status(tenant) != WebsiteStatus.LIVE:
            raise NotFound
        yield tenant
