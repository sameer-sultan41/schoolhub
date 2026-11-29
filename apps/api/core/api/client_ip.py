"""The caller's IP address, behind however many proxies the deployment has (`NUM_PROXIES`)."""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import logging
import re
import time

from django.conf import settings
from django.http import HttpRequest
from rest_framework.request import Request
from rest_framework.settings import api_settings

logger = logging.getLogger(__name__)

# The dashboard's auth proxy relays login/refresh/logout from its own address, so it forwards
# the browser's IP signed with DASHBOARD_CLIENT_IP_SECRETS (apps/dashboard/src/lib/auth-proxy.ts).
CLIENT_IP_HEADER = "HTTP_X_SCHOOLHUB_CLIENT_IP"
CLIENT_IP_SIGNATURE_HEADER = "HTTP_X_SCHOOLHUB_CLIENT_IP_SIG"
#: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<ip>">`; ASCII classes only (`\d` is Unicode).
_SIGNATURE_RE = re.compile(r"t=([0-9]{1,12}),v1=([0-9a-f]{64})")
#: How far a signature's timestamp may be from now, either way.
CLIENT_IP_SIGNATURE_MAX_AGE_SECONDS = 60


def signed_client_ip(request: HttpRequest | Request) -> str | None:
    """The IP the dashboard signed for this request, or `None` when anything is off.

    Never raises: a missing key list, a missing or malformed header, a stale timestamp, a bad
    signature or a non-IP value all return `None`, and the caller falls back.
    """
    # An empty key would accept a signature anyone can compute.
    keys = [key for key in settings.DASHBOARD_CLIENT_IP_SECRETS if key]
    ip = request.META.get(CLIENT_IP_HEADER)
    signature = request.META.get(CLIENT_IP_SIGNATURE_HEADER)
    if not keys or not ip or not signature:
        return None
    # Format first: non-ASCII or odd input never reaches compare_digest (which raises on it).
    match = _SIGNATURE_RE.fullmatch(signature)
    if match is None:
        _log_rejected("malformed")
        return None
    timestamp, digest = match.group(1), bytes.fromhex(match.group(2))
    if abs(time.time() - int(timestamp)) > CLIENT_IP_SIGNATURE_MAX_AGE_SECONDS:
        _log_rejected("stale")
        return None
    message = f"{timestamp}.{ip}".encode()
    if not any(
        hmac.compare_digest(hmac.new(key.encode(), message, hashlib.sha256).digest(), digest)
        for key in keys
    ):
        _log_rejected("mismatch")
        return None
    try:
        return str(ipaddress.ip_address(ip))
    except ValueError:
        _log_rejected("not an IP address")
        return None


def _log_rejected(reason: str) -> None:
    """Why a present signature was refused; no key or IP material, only the reason."""
    logger.warning("dashboard client IP signature rejected: %s", reason)


def client_ip(request: HttpRequest | Request) -> str | None:
    """The caller's IP address: a dashboard-signed one first, else `X-Forwarded-For` by depth.

    With `NUM_PROXIES` unset (`None`) or 0 the header is ignored, since anyone can send it;
    with N, the address the outermost of our N proxies saw is used, as DRF's throttles do.
    Returns `None` when there is no valid address (never a raw header value).
    """
    signed = signed_client_ip(request)
    if signed is not None:
        return signed
    remote = request.META.get("REMOTE_ADDR")
    num_proxies = api_settings.NUM_PROXIES
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR")
    candidate = remote
    if num_proxies and forwarded:
        addresses = [address.strip() for address in forwarded.split(",")]
        candidate = addresses[-min(num_proxies, len(addresses))]
    if not candidate:
        return None
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None
