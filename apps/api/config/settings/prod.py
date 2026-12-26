"""Production settings.

Everything here is a hardening decision; see docs/06-security/security.md.
"""

from django.core.exceptions import ImproperlyConfigured

from config.settings.base import *
from config.settings.base import (
    CAPTCHA_PROVIDER,
    DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH,
    WEBSITE_DNS_VERIFIER,
    env,
    key_list,
    redis_settings,
)

DEBUG = False

# `seed_e2e_data` creates accounts with public credentials; never here, whatever the env says.
E2E_SEED_ALLOWED = False

# Required: no default, so the process fails at boot rather than at the first encrypt.
INTEGRATIONS_ENCRYPTION_KEYS = env.list("INTEGRATIONS_ENCRYPTION_KEYS")
# Required for the same reason: a callback URL pointing nowhere loses payments silently.
API_PUBLIC_URL = env("API_PUBLIC_URL")
# The fake verifier activates any `*.test` domain without DNS; never in production.
if WEBSITE_DNS_VERIFIER == "fake":
    raise ImproperlyConfigured("WEBSITE_DNS_VERIFIER=fake is for development and tests only.")
# The fake verifier passes the token "pass"; never in production.
if CAPTCHA_PROVIDER == "fake":
    raise ImproperlyConfigured("CAPTCHA_PROVIDER=fake is for development and tests only.")
# Required: without it every public form fails closed. Each environment holds its own widget's.
TURNSTILE_SECRET_KEY = env("TURNSTILE_SECRET_KEY")
if not TURNSTILE_SECRET_KEY:
    raise ImproperlyConfigured("TURNSTILE_SECRET_KEY must hold the Turnstile widget's secret.")
# Required: with no CNAME target every custom domain fails verification, and lapses.
WEBSITE_CNAME_TARGET = env("WEBSITE_CNAME_TARGET")
if not WEBSITE_CNAME_TARGET:
    raise ImproperlyConfigured("WEBSITE_CNAME_TARGET must name the custom-domain CNAME target.")

# Required: base.py's console backend prints mail to the log and reports it sent, so invitations
# and password resets would vanish. Any provider's SMTP relay fits.
EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend"
EMAIL_HOST = env("EMAIL_HOST")
EMAIL_PORT = env.int("EMAIL_PORT", default=587)
EMAIL_USE_TLS = True
EMAIL_HOST_USER = env("EMAIL_HOST_USER")
EMAIL_HOST_PASSWORD = env("EMAIL_HOST_PASSWORD")
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL")
if not all((EMAIL_HOST, EMAIL_HOST_USER, EMAIL_HOST_PASSWORD, DEFAULT_FROM_EMAIL)):
    raise ImproperlyConfigured(
        "EMAIL_HOST, EMAIL_HOST_USER, EMAIL_HOST_PASSWORD and DEFAULT_FROM_EMAIL must be set."
    )

# Required (0 means the API is reached directly): per-IP throttles and stored IPs trust
# X-Forwarded-For only as far as this says, so a wrong default would be spoofable or blind.
NUM_PROXIES = env.int("NUM_PROXIES")
if NUM_PROXIES < 0:
    raise ImproperlyConfigured("NUM_PROXIES must be 0 (direct) or the proxy count, not negative.")
REST_FRAMEWORK = {**REST_FRAMEWORK, "NUM_PROXIES": NUM_PROXIES}

# Required: without it every login relayed by the dashboard shares one throttle bucket.
DASHBOARD_CLIENT_IP_SECRETS = key_list(env.list("DASHBOARD_CLIENT_IP_SECRETS", default=[]))
if not DASHBOARD_CLIENT_IP_SECRETS or any(
    len(key) < DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH for key in DASHBOARD_CLIENT_IP_SECRETS
):
    raise ImproperlyConfigured(
        "DASHBOARD_CLIENT_IP_SECRETS must list one or more keys of at least "
        f"{DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH} characters."
    )

# Required: ElastiCache with TLS and an auth token. The token is injected as a secret and
# never part of a URL in the task definition. New objects, so base.py's stay untouched.
_redis = redis_settings(env("REDIS_HOST"), env.int("REDIS_PORT"), env("REDIS_AUTH_TOKEN"))
CACHES = _redis["CACHES"]
CELERY_BROKER_URL = _redis["CELERY_BROKER_URL"]
CELERY_RESULT_BACKEND = _redis["CELERY_RESULT_BACKEND"]

SECURE_SSL_REDIRECT = True
SECURE_HSTS_SECONDS = 31536000
SECURE_HSTS_INCLUDE_SUBDOMAINS = True
SECURE_HSTS_PRELOAD = True
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"

SESSION_COOKIE_SECURE = True
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SECURE = True
CSRF_TRUSTED_ORIGINS = env.list("CSRF_TRUSTED_ORIGINS", default=[])

CORS_ALLOW_ALL_ORIGINS = False
CORS_ALLOWED_ORIGINS = env.list("CORS_ALLOWED_ORIGINS", default=[])
CORS_ALLOW_CREDENTIALS = True

X_FRAME_OPTIONS = "DENY"

# Connection reuse. v1 connects directly to RDS (ADR-0040); keep code pooler-safe
# (infra/AGENTS.md rule 2).
DATABASES["default"]["CONN_MAX_AGE"] = env.int("DB_CONN_MAX_AGE", default=0)
