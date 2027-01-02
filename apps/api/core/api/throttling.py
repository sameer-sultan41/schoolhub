"""Rate limiting.

Two independent buckets so one noisy user cannot exhaust a school's budget and one
busy school cannot degrade the platform. Defaults come from
docs/02-architecture/api-architecture.md §2.5; auth endpoints tighten them further.
Every rate is read from `REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]` by scope.
"""

import hashlib
import re

from rest_framework.throttling import SimpleRateThrottle

from core.api.client_ip import client_ip

_SLUG_RE = re.compile(r"[a-z0-9_-]{1,63}")


class TenantRateThrottle(SimpleRateThrottle):
    """Per-tenant bucket. Unauthenticated and platform traffic is not throttled here."""

    scope = "tenant"

    def get_cache_key(self, request, view):
        tenant = getattr(request, "tenant", None)
        if tenant is None:
            return None
        return self.cache_format % {"scope": self.scope, "ident": str(tenant.pk)}


class UserRateThrottle(SimpleRateThrottle):
    """Per-authenticated-user bucket, falling back to client IP for anonymous traffic."""

    scope = "user"

    def get_cache_key(self, request, view):
        if request.user and request.user.is_authenticated:
            ident = str(request.user.pk)
        else:
            ident = self.get_ident(request)
        return self.cache_format % {"scope": self.scope, "ident": ident}


class AuthEndpointThrottle(SimpleRateThrottle):
    """Strict bucket for credential endpoints (login, refresh, password reset).

    Keyed on IP so credential stuffing across many accounts is caught. The per-account limits are
    apart: ``core.rbac.password_lockout`` at sign-in, ``PasswordCheckThrottle`` for a signed-in
    person's current password, ``core.rbac.mfa`` for the second factor. `client_ip`, not
    `get_ident`: calls the dashboard relays carry the browser's signed IP, not the dashboard task's
    own.
    """

    scope = "auth"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": client_ip(request) or "unknown"}


class PasswordCheckThrottle(UserRateThrottle):
    """Per-user bucket for endpoints that ask a signed-in person for their current password.

    Beside ``AuthEndpointThrottle``, so a stolen token cannot guess it from many addresses. Apart
    from the sign-in lockout: a stranger's guesses must not stop the holder changing it (ADR-0084).
    """

    scope = "password_check"


class PublicFormThrottle(SimpleRateThrottle):
    """For unauthenticated public endpoints (contact, admission enquiry).

    Keyed on `client_ip`, not DRF's `get_ident`: with `NUM_PROXIES` unset `get_ident` keys on
    the whole `X-Forwarded-For` value, so rotating that header would reset the bucket.
    """

    scope = "public_form"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": client_ip(request) or "unknown"}


class CertificateVerifyThrottle(SimpleRateThrottle):
    """The public certificate check, per `client_ip`, apart from the other anonymous limits."""

    scope = "certificate_verify"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": client_ip(request) or "unknown"}


class PublicReadThrottle(PublicFormThrottle):
    """Anonymous public reads a browser makes (the open admission campaigns), per client IP.

    The `anon` rate, not `public_form`: a visitor browsing the admissions page must not spend
    the 5/min write bucket the form they then submit needs.
    """

    scope = "anon"


class PublicFormTenantThrottle(SimpleRateThrottle):
    """The public contact form, per school (the `X-Tenant-Slug` it names).

    Not a `throttle_classes` entry: DRF would count every request, including ones the IP
    bucket refused and 404s and 422s, letting one address burn a school's budget. The view
    calls `allow_request` itself, once the request is valid and would store a message.
    """

    scope = "public_form_tenant"

    def get_cache_key(self, request, view):
        slug = request.headers.get("X-Tenant-Slug", "").strip().lower()
        # Only a slug-shaped value is a key part; anything else shares one sentinel bucket.
        ident = slug if _SLUG_RE.fullmatch(slug) else "invalid"
        return self.cache_format % {"scope": self.scope, "ident": ident}


class PublicAdmissionsTenantThrottle(PublicFormTenantThrottle):
    """The admissions public writes, per school, in a bucket of their own.

    Same rule and rate as the contact form's, but a separate scope, so contact-form spam at
    a school cannot use up the budget its admissions forms need, nor the reverse.
    """

    scope = "public_admissions_tenant"


class PublicApplicationTokenThrottle(SimpleRateThrottle):
    """The applicant's token routes, per session token (admissions D5).

    Keyed on the token's sha256, never the raw value, so the cache holds nothing that opens
    an application. A request without a token has no bucket here; the per-IP throttle beside
    it still applies, and the view answers it 404.
    """

    scope = "public_application_token"
    header = "X-Application-Token"

    def get_cache_key(self, request, view):
        raw = request.headers.get(self.header, "")
        if not raw:
            return None
        ident = hashlib.sha256(raw.encode()).hexdigest()
        return self.cache_format % {"scope": self.scope, "ident": ident}


class PublicApplicationUploadThrottle(SimpleRateThrottle):
    """The applicant's upload requests, per application (admissions D6).

    A presign carries no CAPTCHA, so it gets a bucket of its own: one applicant's uploads
    cannot spend the school's create bucket or another application's. Like the per-school
    bucket, the view calls `allow_request` itself, once a slot is reserved.
    """

    scope = "public_application_upload"

    def __init__(self, application_id) -> None:
        super().__init__()
        self.application_id = application_id

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": str(self.application_id)}


class AIRequestThrottle(UserRateThrottle):
    """Per-user bucket for endpoints that call the AI provider (scope ``ai``).

    Stacked on the default throttles by the AI endpoints, never a replacement for
    them. It bounds how far concurrent calls can overshoot the token budget,
    which the gateway checks before a call and meters after it.
    """

    scope = "ai"


class CertificateRequestThrottle(UserRateThrottle):
    """Per-user bucket for asking for a certificate (scope ``certificate_request``).

    Stacked on the default throttles. Each request can notify the whole school office, and one
    that is cancelled can be made again.
    """

    scope = "certificate_request"


class PublicFileThrottle(SimpleRateThrottle):
    """The anonymous public file redirect, per (client IP, file).

    Not per IP alone: an image optimiser fetches many distinct files from one address, which
    one bucket would starve. Per file, a hot-linker hammering one image is still slowed.
    """

    scope = "public_file"

    def get_cache_key(self, request, view):
        kwargs = getattr(view, "kwargs", None) or {}
        ident = f"{client_ip(request) or 'unknown'}:{kwargs.get('file_id', '')}"
        return self.cache_format % {"scope": self.scope, "ident": ident}


class PaymentCallbackThrottle(SimpleRateThrottle):
    """The public payment callback, per (school slug, callback token).

    Not per IP: a provider sends every school's callbacks from a handful of addresses, so an
    IP bucket would let one busy school starve the others. The token is hashed so it never
    lands in a cache key.
    """

    scope = "payment_callback"

    def get_cache_key(self, request, view):
        kwargs = getattr(view, "kwargs", None) or {}
        token = str(kwargs.get("callback_token", ""))
        digest = hashlib.sha256(token.encode()).hexdigest()[:32]
        ident = f"{kwargs.get('tenant_slug', '')}:{digest}"
        return self.cache_format % {"scope": self.scope, "ident": ident}


class PaymentCallbackFailureThrottle(SimpleRateThrottle):
    """Failed callback signatures, per client IP.

    Counts failures only, so a genuine provider is never slowed by its own traffic: the
    view asks ``is_blocked`` before verifying and calls ``record_failure`` after a bad
    signature. Not a ``throttle_classes`` entry, because those count every request.
    """

    scope = "payment_callback_failure"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}

    def _recent_failures(self, request) -> tuple[str, float, list[float]]:
        key = self.get_cache_key(request, None)
        now = self.timer()
        window = self.duration or 0
        return key, now, [t for t in self.cache.get(key, []) if t > now - window]

    def is_blocked(self, request) -> bool:
        _, _, history = self._recent_failures(request)
        return self.num_requests is not None and len(history) >= self.num_requests

    def record_failure(self, request) -> None:
        key, now, history = self._recent_failures(request)
        self.cache.set(key, [now, *history], self.duration)

    def retry_after(self, request) -> float:
        """Seconds until the oldest counted failure leaves the window."""
        _, now, history = self._recent_failures(request)
        if not history:
            return 0.0
        return max((self.duration or 0) - (now - history[-1]), 0.0)


class BillingEventThrottle(SimpleRateThrottle):
    """Verified billing-webhook events, per provider (`/platform/billing-events/{provider}`).

    One provider sends every school's events from a handful of addresses, so the bucket is
    the provider. Its key is public, unlike `PaymentCallbackThrottle`'s token, so the view
    counts an event only after its signature is verified (`allow_request` by hand, not a
    ``throttle_classes`` entry): unsigned posts cannot use up the provider's budget.
    """

    scope = "billing_event"

    def get_cache_key(self, request, view):
        kwargs = getattr(view, "kwargs", None) or {}
        ident = str(kwargs.get("provider", ""))[:30]
        return self.cache_format % {"scope": self.scope, "ident": ident}


class BillingEventFailureThrottle(PaymentCallbackFailureThrottle):
    """Failed billing-webhook signatures, per client IP; `PaymentCallbackFailureThrottle`'s
    mechanics in a bucket of its own."""

    scope = "billing_event_failure"


class PasswordResetIPThrottle(SimpleRateThrottle):
    """Per-IP bucket for password reset and its confirm.

    Separate from `AuthEndpointThrottle` so a burst here cannot lock a school out of login.
    """

    scope = "password_reset_ip"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class InvitationIPThrottle(SimpleRateThrottle):
    """Per-IP bucket for invitation preview and accept, apart from the reset buckets.

    Sized for a school onboarding many people behind one NAT (a campus network, a mobile
    carrier), and separate so a burst of reset requests cannot block invite acceptance.
    """

    scope = "invitation_ip"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class PasswordResetEmailThrottle(SimpleRateThrottle):
    """Per-account bucket: caps reset emails to one address at one school, from any IP.

    The key is a SHA-256 of the school slug and the normalised email, so the cache never
    holds an address. Applied to the reset request only.
    """

    scope = "password_reset_email"

    def get_cache_key(self, request, view):
        data = request.data if hasattr(request.data, "get") else {}
        school = str(data.get("school") or "").strip().lower()
        email = str(data.get("email") or "").strip().lower()
        if not school or not email:
            return None
        ident = hashlib.sha256(f"{school}:{email}".encode()).hexdigest()
        return self.cache_format % {"scope": self.scope, "ident": ident}
