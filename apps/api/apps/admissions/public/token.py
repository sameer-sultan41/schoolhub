"""The applicant's session token on the public routes (D5, ADR-0043).

The browser sends it in `X-Application-Token`, never the path, so it stays out of access
logs and `Referer`. Only its sha256 is stored; `applications.services.application_for_token`
looks the digest up and compares it with `hmac.compare_digest`. Every failure is the same
bare `NotFound`, so a missing token, a wrong one, another school's, a deleted application's
and a module that is off all read alike.
"""

from __future__ import annotations

from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response

from apps.admissions.applications import services as application_services
from apps.admissions.models import Application
from core.api.throttling import PublicApplicationTokenThrottle
from core.tenancy.models import Tenant

TOKEN_HEADER = PublicApplicationTokenThrottle.header


def application_for_token(*, tenant: Tenant, raw_token: str | None) -> Application:
    """The live application of ``tenant`` that ``raw_token`` opens; 404 otherwise.

    Call it inside the tenant's binding, so the lookup is that school's rows alone.
    """
    application = application_services.application_for_token(
        tenant=tenant, raw_token=raw_token or ""
    )
    if application is None:
        raise NotFound
    return application


def application_from_request(request: Request, tenant: Tenant) -> Application:
    return application_for_token(tenant=tenant, raw_token=request.headers.get(TOKEN_HEADER))


def with_token(response: Response, token: str) -> Response:
    """A copy of ``response`` carrying ``token``, never cached (RFC 6749 §5.1).

    A new response, so the one `replay_or_execute` stored stays without the token (D5).
    """
    issued = Response({**response.data, "token": token}, status=response.status_code)
    issued["Cache-Control"] = "no-store"
    return issued
