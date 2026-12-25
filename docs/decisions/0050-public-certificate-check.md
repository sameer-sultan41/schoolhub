# 0050. Anyone can check a certificate by its code: a public route table, a permanent link, and five facts

- **Status:** Accepted
- **Date:** 2026-12-23
- **Enforced by:** `certificates_documents/public/tests/test_verify.py` (what is shown, the 404, no
  caller's school bound, no caching, the limit), `core/api/tests/test_logging.py` (no query string
  in a log line), and `PublicEndpointContractTests` in `apps/api/tests/test_endpoint_contracts.py`

## Context

An embassy, a bank or another school holds a printed certificate and wants to know if it is
genuine. It has no account and does not know which tenant issued the paper. The paper carries a
QR code and a link, both holding a random 256-bit code.

Four things make this harder than an ordinary read:

- `issued_certificates` is under row-level security
  ([ADR-0003](0003-tenant-isolation-rls.md)), so without a tenant it returns no rows, and the code
  does not say which tenant to bind.
- The link is printed, so it can never be changed or withdrawn.
- The answer goes to anyone who has seen the paper, and it names a person, often a child.
- The code sits in a URL, and URLs are written to logs.

## Decision

1. **A platform table finds the school.** `certificate_verification_routes` maps a code to a tenant
   and a certificate, and has no RLS policy. The endpoint looks the code up there, binds that
   tenant, and reads the certificate under RLS. `custom_domain_routes` finds a school from a
   host name in the same way. The table holds no name, status or serial number, and a deferred
   foreign key refuses a route whose tenant is not its certificate's.
2. **Only the code chooses the school.** `GET /api/v1/public/certificates:verify?code=…` reads no
   token, tenant header or host. A request that carries a Django session cookie is the exception:
   `TenantMiddleware` binds that user's school before the view runs, and the view then binds the
   code's school over it. A session of a suspended or deleted school's user is refused there (see
   7).
3. **It returns five facts:** the certificate's type, the holder's name, the issue date at the
   school, the status (`valid`, `expired` or `revoked`) and the school's name. Revoked wins over
   expired.
4. **The school's name is one of them** because the paper's own heading proves nothing. A forger can
   print a genuine certificate's code under another school's name, and the reader can only see the
   difference if the check names the issuer.
5. **The rest is left out:** the serial number, the reason for a revocation, whether the paper is a
   duplicate, and every id. The reader has the first and third on the paper. The second is private to
   holders of `certificates.revocation.view`.
6. **Every failure is the same 404:** an unknown, malformed, over-long, blank or missing code. The
   format is checked before the database is asked.
7. **The link is permanent.** It is on the app's own host, not the school's domain, which can change
   or lapse. The path `/verify` and the parameter `code` must keep working for as long as the
   certificates do. The check still answers when the school is suspended or has turned the module
   off, because the paper outlives both. One reader does not get that answer: a browser holding a
   Django session for a suspended school's user is refused with 403 `tenant_suspended`, whatever
   code it asks about. The `/verify` page's
   check sends no cookies, so it is not affected; only a direct call to the API is.
8. **Answers are not cached** (`Cache-Control: no-store`), so a revocation shows at once.
9. **30 checks a minute per address**, in a bucket of its own (`certificate_verify`). The code cannot
   be guessed; the limit protects the database, and slows anyone checking a stolen list of codes.
10. **The code stays out of the API's request logs.** The JSON log formatter writes a request as its
    method and path, and gunicorn's access-log format leaves out the query string and the referrer.
    Gunicorn's error log is not covered: when a worker is stopped for running past its timeout, it
    writes the full URL, query string included. No audit row or notice holds the code.
11. **The idempotency table holds the code for about two days.** When `:issue`, `:issue-duplicate` or
    `:revoke` is sent with an `Idempotency-Key`, the stored answer has the certificate's
    `verification_url`, which contains the code, and the holder's name. It is replayed for 24 hours,
    and the hourly clean-up deletes it once it is two days old. The table is under row-level
    security, and the same caller already received both.

## Alternatives considered

- **Put the school in the link** (`/verify/{school}/{code}`). Rejected: a school's slug can change,
  and a printed link cannot.
- **A policy that lets `issued_certificates` be read by code without a tenant.** Rejected: one
  mistake in it would open the whole register, names included, to an unbound connection.
- **Look the code up as a role that bypasses RLS.** Rejected: the application role never has that
  right (ADR-0003).
- **Search by serial number.** Rejected: serials are consecutive, so anyone could read a school's
  register one number at a time.
- **Leave out the holder's name.** Rejected: a genuine code could then be printed on a certificate
  made out to someone else.
- **Say that a revoked or expired certificate is "not found".** Rejected: the reader could not tell a
  withdrawn certificate from a mistyped code.
- **Put the code after `#` in the link**, which browsers do not send to a server. Not adopted: the
  page could then read it only with JavaScript, and the API call would still need the code. The
  cost is the CDN log described below.

## Consequences

- Anyone who has seen or photographed a certificate can learn its current status and check it again
  later. A code cannot be replaced; the school revokes the certificate and issues another.
- Several people behind one office address share the 30 checks a minute.
- A link stops working only when the school's rows are purged. Until then a deleted school's
  certificates still answer.
- [SEC-07](../06-security/security.md) allows no sensitive data in a query string. This code is an
  exception: it is printed on the paper, it opens only the five facts, and it changes nothing.
- Four places can still hold a code: gunicorn's error log after a worker timeout, CloudFront's access
  log, when it is switched on, PostgreSQL's log of slow statements, and the WAF's request samples,
  which are on in production. See [`deferred-work.md`](../deferred-work.md),
  "certificates-documents".
- The app sends `Referrer-Policy: no-referrer` for `/verify`, but in production CloudFront replaces it
  with `strict-origin-when-cross-origin` until the CDN's policy stops overriding it. That is a launch
  blocker in the same list.
- A new public field needs this record changed first.
