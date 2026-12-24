# 0041. Public writes are CAPTCHA-verified through a Turnstile adapter with a fake

- **Status:** Accepted
- **Date:** 2026-12-09
- **Enforced by:** `core/integrations/captcha/tests/test_turnstile.py` (`test_turnstile_posts_secret_response_remoteip`, `test_turnstile_network_error_fails_closed`, `test_require_captcha_rejects_hostname_mismatch`, `test_require_captcha_rejects_action_mismatch`, `test_require_captcha_missing_token`, `test_a_token_is_refused_under_a_second_key_before_siteverify`) and `test_registry.py` (`test_captcha_idempotency_key_is_stable_uuid5`, `test_prod_settings_refuse_fake_provider`, `test_prod_settings_require_the_turnstile_secret`); `tests/test_api_contract.py` (the `captcha_failed` code is listed in `packages/types/src/api.ts`); `prod.py` refuses to boot without `TURNSTILE_SECRET_KEY` or with `CAPTCHA_PROVIDER=fake`

## Context

`docs/06-security/security.md` (SEC-16) said public forms are CAPTCHA-protected, and
`apps/website/AGENTS.md` repeated it. No code did that: the contact form has a per-IP and
per-school throttle, a honeypot field and an `Origin` check, and nothing else. The
admissions module adds public writes that create records staff must triage (an enquiry, an
application, a document upload), so the claim has to become true, and the next public write
should not have to re-decide how.

## Decision

1. **One adapter interface, `core/integrations/captcha/`**, in the layout of
   `core/integrations/payments/`: `base.py` (`CaptchaVerifier`, `CaptchaResult`,
   `CaptchaFailed`), `turnstile.py`, `fake.py`, `registry.py`.
2. **Cloudflare Turnstile is the provider.** The adapter POSTs `secret`, `response`,
   `remoteip` and `idempotency_key` to `TURNSTILE_VERIFY_URL` with a 5 s timeout
   (`CAPTCHA_TIMEOUT_SECONDS`). A token over 2048 characters (Cloudflare's maximum) fails
   without a network call. Any transport, status or parsing fault is `("internal-error",)`:
   the check fails closed.
3. **`require_captcha(...)` is the single call a public endpoint makes.** It raises
   `CaptchaFailed` (400, code `captcha_failed`) for a missing token, a failed verification, a
   `hostname` outside `expected_hosts`, or an `action` other than `expected_action`. The
   hostname and action checks stop a genuine token solved on another site, or for another
   form, from being replayed here.
4. **The provider is a setting, not an environment variable** (ADR-0014): `CAPTCHA_PROVIDER`
   is `turnstile` in `base.py` and `fake` in `dev.py` and `test.py`. `prod.py` refuses `fake`
   and requires `TURNSTILE_SECRET_KEY`. The fake's token carries the scope:
   `pass:<action>@<host>` verifies with that action and hostname, `spent` fails as
   `timeout-or-duplicate`, and anything else (a bare `pass` too) fails as
   `invalid-input-response`. Tests build tokens with
   `core.integrations.captcha.testing.fake_captcha_token(action, host)`. Such a token is
   reusable; `single_use=<nonce>` appends `#<nonce>`, and that token redeems for one
   siteverify `idempotency_key`, then fails as `timeout-or-duplicate`.
5. **The token travels in the `CF-Turnstile-Response` header, never in the body**, so it
   stays out of the `Idempotency-Key` request fingerprint: a retry after `turnstile.reset()`
   replays instead of returning 422. Siteverify's own `idempotency_key` is
   `captcha_idempotency_key(tenant_id, client_key, fingerprint) = uuid5(tenant_id,
   "<client_key>:<fingerprint>")`, where the fingerprint is `request_fingerprint` of the data the
   `Idempotency-Key` is bound to. A retry of the same body reuses one verification; another body
   under the same token and client key is a new one. `:submit` has no body, so its client key
   is `<application id>:<Idempotency-Key>`. Before calling siteverify, `require_captcha` claims
   the token's sha256 for that key with `cache.add` (Redis `SET NX`, kept for the token's 300 s
   lifetime) and refuses a second key, so concurrent reuse under a second key is stopped by us
   (identical concurrent requests share a key; that is the idempotency race in
   `docs/deferred-work.md`). Turnstile's own
   duplicate detection, which is eventually consistent
   ([server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)),
   is the backstop. The fake's tokens are not claimed: the dev and E2E stand-in widget repeats
   one string.
6. **Actions** are `admissions-enquiry`, `admissions-apply`, `admissions-submit` and
   `admissions-request-link`. A new public form adds its own.
7. **Operational facts.**
   - **Staging and production each have their own real widget**, registered for that
     environment's platform domain; both run `config.settings.prod` with the real secret from
     Secrets Manager. Cloudflare's published test keys are for local runs with
     `CAPTCHA_PROVIDER=turnstile` only: their siteverify answer carries hostname `example.com`
     and no `action`, so they cannot pass the scope checks and every token would be refused.
   - One free widget per environment, registered for the **platform apex domain**, covers every
     `<slug>.<PLATFORM_DOMAIN>` host. A school on a custom domain applies on its platform
     subdomain, so `expected_hosts` is always `{<slug>.<PLATFORM_DOMAIN>}`. Provisioning
     hostnames through Cloudflare's widget API is in `docs/deferred-work.md`.
   - The secret reaches the API as `TURNSTILE_SECRET_KEY` (Secrets Manager, by ARN); the site
     key reaches the renderer as the runtime variable `TURNSTILE_SITE_KEY` (a public value),
     wired in PR E of the admissions stack together with the renderer's `env.ts` reader.

## Alternatives considered

- **hCaptcha** — why not: same integration cost with no advantage here; Turnstile is free and
  usually shows no puzzle.
- **reCAPTCHA** — why not: a Google dependency and a heavier challenge for guardians on slow
  phone connections.
- **Honeypot and throttles only** — why not: the contact form already has both, and a scripted
  client that fills no hidden field passes; the per-IP bucket is 5/min and cheap to rotate.
- **Verifying in the renderer** — why not: the renderer is read-only by rule, and a check
  outside the API leaves the API open to anyone who calls it directly.
- **Token in the JSON body** — why not: it enters the idempotency fingerprint, so a retry with
  a fresh token reads as a different request.
- **Skipping hostname and action** — why not: a token is bound to a widget, not to our site;
  without both checks a token from any site using the same widget passes.

## Consequences

- Every public write path calls `require_captcha`; the contact form can opt in later
  (`docs/deferred-work.md`).
- A Cloudflare outage blocks public forms (fail closed) until it recovers.
- `require_captcha` has no provider-specific branch. Dev, CI and the live E2E lane run the full
  success, hostname and action checks through the fake, so the live lane and renderer dev must
  send a fake token (`pass:<action>@<slug>.<PLATFORM_DOMAIN>`) in the `CF-Turnstile-Response`
  header.
- A new environment needs the secret and the site key before its first deploy
  (`infra/runbooks/deploy.md`).
