"""Local development settings."""

import re

from django.core.exceptions import ImproperlyConfigured

from config.settings.base import *
from config.settings.base import EMAIL_BACKEND, PLATFORM_DOMAIN, THROTTLE_RATES, env

DEBUG = True

# The local and live-lane stacks seed their e2e fixtures with `seed_e2e_data`.
E2E_SEED_ALLOWED = True

# A fixed, public, dev-only Fernet key so the api and celery-worker (separate processes)
# agree without configuration, used when the variable is unset or empty. It protects nothing;
# never use it outside local development.
INTEGRATIONS_ENCRYPTION_KEYS = env.list("INTEGRATIONS_ENCRYPTION_KEYS", default=[]) or [
    "ZGV2LW9ubHktaW50ZWdyYXRpb25zLWtleS0wMDAwMDA="
]
PAYMENT_PROVIDERS_ENABLED = ["fake"]
CAPTCHA_PROVIDER = "fake"
PLATFORM_BILLING_PROVIDERS_ENABLED = ["fake"]
# The live E2E lane signs a callback for a checkout it started; the fake provider has
# to "know" that payment for the callback's re-fetch to confirm it.
PAYMENT_FAKE_SETTLES_ON_INITIATE = True
# Custom domains verify without real DNS in dev: any `*.test` domain passes, so the live E2E
# lane can activate one from outside the API process (L64).
WEBSITE_DNS_VERIFIER = env("WEBSITE_DNS_VERIFIER", default="") or "fake"
ALLOWED_HOSTS = ["*"]

INSTALLED_APPS += ["drf_spectacular_sidecar"]

# Serve Swagger UI assets from the sidecar package rather than a CDN.
SPECTACULAR_SETTINGS |= {
    "SWAGGER_UI_DIST": "SIDECAR",
    "SWAGGER_UI_FAVICON_HREF": "SIDECAR",
    "REDOC_DIST": "SIDECAR",
}

# The dashboard's dev server (`next dev --port 3000`), for links the API hands out:
# emailed account links and payment return URLs.
DASHBOARD_URL_SCHEME = "http"
DASHBOARD_URL_PORT = "3000"
# The website's dev server (`next dev --port 3001`), for preview links.
WEBSITE_URL_PORT = "3001"
# The compose API (`api.localhost:8000`, as NEXT_PUBLIC_API_BASE_URL in infra/compose).
API_PUBLIC_URL = env("API_PUBLIC_URL", default="http://api.localhost:8000")

# Outside compose, email goes to the console (`EMAIL_BACKEND`'s default in base.py). Compose sets
# SMTP to Mailpit, which catches everything: no real guardian is emailed by accident.
EMAIL_HOST = env("EMAIL_HOST", default="localhost")
EMAIL_PORT = env.int("EMAIL_PORT", default=1025)
EMAIL_USE_TLS = env.bool("EMAIL_USE_TLS", default=False)
if EMAIL_BACKEND.endswith("smtp.EmailBackend") and EMAIL_HOST not in {
    "mailpit",
    "localhost",
    "127.0.0.1",
}:
    raise ImproperlyConfigured("Development may only send email to a local Mailpit.")

# Login/refresh use `credentials: "include"` (auth.ts) to carry the refresh cookie, and
# browsers reject a credentialed request against `Access-Control-Allow-Origin: *` — the
# origin must be echoed back exactly, which requires an explicit allowlist rather than
# CORS_ALLOW_ALL_ORIGINS, same as prod.py.
CORS_ALLOWED_ORIGINS = env.list(
    "CORS_ALLOWED_ORIGINS", default=["http://localhost:3000", "http://localhost:3001"]
)
# Tenant subdomains aren't enumerable up front, so they need a pattern rather than exact
# entries above. `*` (zero or more labels), not `?`: the website is <slug>.PLATFORM_DOMAIN
# but the dashboard is <slug>.app.PLATFORM_DOMAIN (see apps/dashboard/src/lib/host.ts for
# why it's a different wildcard from the website's), so more than one label can precede
# PLATFORM_DOMAIN.
CORS_ALLOWED_ORIGIN_REGEXES = [
    rf"^https?://([a-z0-9-]+\.)*{re.escape(PLATFORM_DOMAIN)}(:\d+)?$",
]
CORS_ALLOW_CREDENTIALS = True

# The rate limits can be lifted per environment, here only: a throwaway stack hit by
# parallel test workers from one IP (e2e-live) would otherwise be throttled on its own
# logins. base.py (and so production) keeps api-architecture.md §2.5's fixed limits.
REST_FRAMEWORK = {
    **REST_FRAMEWORK,
    "DEFAULT_THROTTLE_RATES": {
        # Every scope keeps its base rate unless an override below lifts it.
        **THROTTLE_RATES,
        "tenant": env.str("THROTTLE_RATE_TENANT", default=THROTTLE_RATES["tenant"]),
        "user": env.str("THROTTLE_RATE_USER", default=THROTTLE_RATES["user"]),
        "anon": env.str("THROTTLE_RATE_ANON", default=THROTTLE_RATES["anon"]),
        "auth": env.str("THROTTLE_RATE_AUTH", default=THROTTLE_RATES["auth"]),
        "public_form": env.str("THROTTLE_RATE_PUBLIC_FORM", default=THROTTLE_RATES["public_form"]),
        "password_reset_email": env.str(
            "THROTTLE_RATE_PASSWORD_RESET_EMAIL", default=THROTTLE_RATES["password_reset_email"]
        ),
        "password_reset_ip": env.str(
            "THROTTLE_RATE_PASSWORD_RESET_IP", default=THROTTLE_RATES["password_reset_ip"]
        ),
        "invitation_ip": env.str(
            "THROTTLE_RATE_INVITATION_IP", default=THROTTLE_RATES["invitation_ip"]
        ),
        "ai": env.str("THROTTLE_RATE_AI", default=THROTTLE_RATES["ai"]),
    },
}
