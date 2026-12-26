# 0065. A client that is not a browser gets, refreshes and ends its session in JSON, and the refresh cookie's token never appears in a response body

- **Status:** Accepted
- **Date:** 2026-12-26
- **Enforced by:** `apps/api/core/rbac/tests/test_json_tokens.py` (`test_the_cookies_token_is_never_returned_in_a_body`, `test_an_unusable_body_never_falls_back_to_the_cookie`, `test_a_body_token_leaves_the_cookies_session_alone`, `test_confirm_never_returns_a_refresh_token`), `apps/api/core/rbac/tests/test_sessions.py` (`PasswordChangeEndsOtherSessionsTests`)

## Context

Access tokens live 15 minutes. The rotating refresh token travelled only in the HttpOnly
`sh_refresh` cookie, whose path (`/api/auth`) is the dashboard's own proxy, not the API's route.
A mobile app could therefore not refresh at all: its users would sign in again every 15 minutes.
That is the cookie-bound auth invariant 7 and [`mobile-apps.md`](../08-future/mobile-apps.md) §4
rule 1 forbid. The cookie exists so that a script injected into a page (XSS) cannot read a 30-day
token, and that must stay true. Separately, changing a password left every other session signed in.

## Decision

1. **One set of endpoints, two ways to carry the refresh token.** A browser keeps the cookie and
   sends nothing new. Any other client uses JSON:
   - `POST /auth/login` and `/auth/mfa:verify` take `return_refresh_token: true`. The answer has
     `refresh_token` in the body and sets no cookie.
   - `POST /auth/refresh`, `/auth/logout` and `/auth/change-password` take `refresh_token`.
2. **The cookie's token is never returned in a body.** A body holds a refresh token only when the
   request sent credentials with the opt-in, or a refresh token of its own. On refresh, logout and
   change-password the presence of `refresh_token` alone picks the JSON path, which neither reads,
   sets nor clears the cookie. A blank or malformed value is 400, never a fall back to the cookie.
3. **`/auth/mfa:confirm` stays cookie-only.** An access token is enough to enrol and confirm, so a
   page script could do both by itself and would then read a 30-day token. A JSON client signs in
   again after enrolling. This protects the page only; see the last consequence.
4. **One rotation.** Both paths call `core.rbac.sessions.rotate_refresh_token`, so rotation, the
   blacklist, `USER_AUTHENTICATION_RULE` (inactive user, suspended school), the throttle and the
   security events are the same. Impersonation still has no refresh token (ADR-0037), and its
   logout still releases the grant and reads neither the cookie nor the body.
5. **A password change ends every other session and renews the caller's.**
   `end_other_sessions` rotates the refresh token the caller presents and blacklists all the
   user's others. The old copy dies too, so a stolen copy does not outlive the change. The new
   token goes back the way it came: the cookie (204) or the body (200). A missing, dead or other
   user's token renews nothing, so every session ends. The dashboard sends the call through its
   auth proxy, where the cookie reaches it.

## Alternatives considered

- **A header such as `X-Client: native` that moves the token into the body** — why not: a page
  script can set it on the same-origin proxy, and a refresh would then hand over the cookie's token.
- **Refuse JSON mode when `Origin` or `Sec-Fetch-*` is present** — why not: it stops nobody. The
  opt-in needs the password, and whoever has it can sign in from their own server. It would also
  break apps built on a WebView.
- **Separate `/auth/token*` endpoints** — why not: a second copy of every auth rule, and the docs
  promise mobile the same endpoints.
- **Let apps keep cookies** — why not: cookie-bound auth, which invariant 7 forbids.
- **On a password change, keep the session by a `sid` claim shared by all its tokens** — why not:
  a thief who already rotated the stolen token holds that `sid`, and would be the one kept.
- **On a password change, spare the presented token instead of renewing it** — why not: a stolen
  copy that was not used yet is the same token, and would survive.
- **SimpleJWT's `CHECK_REVOKE_TOKEN`** (a password hash claim checked on every request) — why not:
  it also ends the caller's own session, which would have to sign in again.

## Consequences

- A mobile client keeps its refresh token in the platform's secure storage. It must send
  `refresh_token` on logout: without it the API sees a browser with no cookie, and the token stays
  live. Logout and change-password need a live access token, so refresh first. Do not send an
  expired `Authorization` header to `/auth/login` or `/auth/refresh`: it is refused with 401.
- **Reuse is refused, not contained.** A refresh token that was already rotated gets 401, on both
  paths, but the tokens descended from it stay live. RFC 9700 §4.14.2 recommends revoking them.
  That is not built for either path: two browser tabs that refresh at the same moment would be
  signed out. Build it before the first mobile app ships.
- **A race remains.** Another session's refresh that runs at the same moment as a password change
  or reset can finish after it and stay live. Closing it needs a lock that refresh also takes. If
  it is another tab of the caller's own browser, the caller may have to sign in again.
- Access tokens of the ended sessions still work until they expire, at most 15 minutes (ADR-0033).
- **Known gap, older than this record:** in that time, a stolen access token of a platform operator
  who has no second factor yet can enrol one from outside a browser. `/auth/mfa:confirm` then
  answers with a new 30-day session, which a password change made earlier does not end. Asking for
  the current password on `/auth/mfa:enroll` would close it.
