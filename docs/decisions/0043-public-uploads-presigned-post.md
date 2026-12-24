# 0043. Applicants without an account: a hashed session token, and uploads by S3 presigned POST pinned to the exact size

- **Status:** Accepted (part 1: the upload transport; part 2: the applicant session token and the admissions upload routes)
- **Date:** 2026-12-10
- **Enforced by:** `core/files/tests/test_presigned_post.py` (`test_post_presign_pins_exact_length_and_type`, `test_post_presign_uses_public_signing_endpoint`, `test_anonymous_upload_requires_public_uploadable_purpose`, `test_copy_file_creates_new_ready_row_with_new_purpose`, `test_expire_pending_uploads_frees_quota`, `test_the_sweep_deletes_the_stored_object_of_each_expired_upload`, `test_confirm_of_a_swept_row_is_a_conflict_and_stays_unready`, `test_put_mode_unchanged_for_existing_callers`); `apps/admissions/public/tests/test_applications.py` (`test_raw_token_in_no_table`, `test_replay_issues_fresh_token_and_old_one_is_404`, `test_token_from_other_tenant_is_404_and_indistinguishable`, `test_every_token_route_refuses_alike`, `test_token_throttle_keys_on_the_hash_never_the_raw_token`, `test_exchange_link_single_use`); `apps/admissions/applications/tests/test_tokens.py` (`PublicTokenLifetimeTests`); `apps/admissions/public/tests/test_documents.py` (`test_presign_returns_post_policy_for_allowed_type`, `test_per_type_and_total_caps_count_confirmed_and_live_pending`, `test_confirm_without_object_is_409_and_releases_the_slot`, `test_confirm_of_a_swept_file_is_409`, `test_confirm_of_another_applications_file_is_404`, `test_a_spent_upload_bucket_leaves_creates_and_other_applications_alone`, `test_failed_confirms_do_not_use_up_the_per_type_cap`); `test_document_races.py`

## Context

Admissions lets an applicant upload documents (birth certificate, previous results) from the
school's public website, before any account exists. Every upload so far had a signed-in owner:
`create_upload` required an `actor_id`, and the browser `PUT` the bytes to a presigned URL.

Two pieces of infrastructure rule out reusing that transport from a public page:

- **CORS.** A `PUT` with a `Content-Type` needs a CORS preflight. The uploads bucket allows
  only the dashboard and platform origins (`infra/terraform/modules/storage/variables.tf:72`,
  which also forbids `"*"`). A school's site can be on any custom domain, so the list cannot
  name every origin, and a wildcard would let any site drive an upload.
- **WAF.** Sending the bytes through our own API would pass the CloudFront WAF, whose
  `AWSManagedRulesCommonRuleSet` (`infra/terraform/modules/cdn/main.tf:503`, no rule
  overridden) includes `SizeRestrictions_BODY`, which blocks a body over 8 KB, so a 10 MB PDF
  would be refused before it reached Django.

## Decision

1. **`create_upload(..., presign="post")` returns an S3 POST policy**: `{upload_url, fields,
   expires_at}`, from boto3's `generate_presigned_post` on `_signing_client`, the
   public-endpoint client PUT links use. The policy is bound to the key, carries
   `Content-Type` both in `fields` and as a condition, and has
   `content-length-range [size_bytes, size_bytes]`. Its expiry is the PUT link's 900 s.
   The key is `tenants/{tenant}/{purpose}/{uuid}` plus a lowercased extension matching
   `[a-z0-9]{1,10}`; no other part of the client's name reaches it (`File.original_name` keeps
   the name, and downloads take their `Content-Disposition` from it). boto3 signs a key that
   ends in `${filename}` as a `starts-with $key` prefix condition, which would let a caller
   write any number of objects under the tenant's prefix until the policy expires. So
   `presign_post` refuses a key containing `${` and passes the exact `{"key": key}` condition
   itself.
2. **The exact declared size, not a range.** `confirm_upload` already checks the stored size
   against the declared one. Pinning the policy to that exact size means a second POST with a
   larger object cannot replace the file after `:confirm`. S3 enforces the limit; the client
   is not trusted with it. A same-size replacement stays possible until the policy expires
   (point 17), and content checks are deferred (point 4).
3. **The browser posts straight to S3** with `fetch(url, {method: "POST", mode: "no-cors",
   body: formData})`, the file as the last form part. A multipart `POST` is a CORS-simple
   request, so the bucket's CORS list is unchanged, and the bytes never pass the WAF. The
   response is opaque, so the client then calls `:confirm`, which `HEAD`s the object and is the
   real verification.
4. **`:confirm` checks existence and size only.** It does not read the content. Magic-byte
   checks and AV scanning are deferred (`docs/deferred-work.md`).
5. **`actor_id=None` needs a `public_uploadable` purpose.** A purpose opts in separately from
   `portal_uploadable`, which means an authenticated guardian or student; no account at all is
   a lower trust level. A caller passing `None` for any other purpose gets
   `ImproperlyConfigured`: it is a wiring error, not a 403.
6. **Abandoned slots are swept.** A `pending` File counts toward `storage_gb` from creation.
   `core.files.tasks.expire_pending_uploads` runs every 15 minutes, tenant by tenant through
   `for_each_tenant`, and soft-deletes `pending` Files older than the presign expiry plus
   5 minutes, so they stop counting. It also deletes each swept row's stored object. The
   uploads bucket is versioned, so that delete (no `VersionId`) only adds a delete marker: the
   bytes stay as a noncurrent version until the noncurrent-version lifecycle rule (90 days in production, 30 in staging) expires
   them. We accept that bound rather than grant the app role `s3:DeleteObjectVersion`,
   which would let the app destroy version history. The public upload caps count live pending
   slots too (admissions PR D), so abandoned slots cannot be created without limit.
   The sweep leaves a swept row's `status` as `pending`, so `confirm_upload` is conditional:
   its final write is an `UPDATE ... WHERE id = ? AND status = 'pending' AND deleted_at IS NULL`,
   and a confirm that matches no row raises `Conflict` (409). A confirm that loaded the row before
   the sweep therefore cannot turn a swept, object-deleted File `ready`.
   Each row is its own transaction with the object delete inside it: if storage fails, the
   row stays pending and the next tick retries.
7. **`copy_file(source=, purpose=, actor_id=)`** copies a `ready` file server-side
   (`CopyObject`) to a new tenant-prefixed key and creates a new `ready` row with the new
   purpose, leaving the source untouched. The target purpose must accept the source's type and
   size (`assert_upload_allowed`), and if the row insert fails the copied object is deleted.
   Admissions uses it when an applicant's document becomes the enrolled student's.
   A caller copying several files in one transaction cleans up after itself: the admissions
   enrollment copies documents last, records each copied key, and on any exception inside
   its service calls `discard_copies(keys)` before re-raising. A rollback after that service
   has returned (the request's own transaction) can still leave the copies as orphans; that
   remaining risk is in `docs/deferred-work.md`.

The existing `POST /api/v1/files` keeps `presign="put"`; its response is unchanged.

### Part 2: the applicant's session and the admissions upload routes (admissions PR D)

8. **The session token is stored hashed.** `POST applications` and `:exchange-link` return a
   `secrets.token_urlsafe(32)` token; `applications.public_token` holds only its sha256, and a
   lookup compares digests with `hmac.compare_digest`. The raw token is written to no row:
   not `applications`, `idempotency_records`, `notifications`, `delivery_logs` or
   `audit_logs` (`test_raw_token_in_no_table` scans every text and JSON column of those tables).
   The per-token throttle is keyed on the hash too. This is the OWASP Forgot Password rule for
   reset tokens: hashed at rest, never in server logs.
9. **Minted after the idempotency layer.** `execute()` stores `{application_no, status}`, and
   the view rotates the token after `replay_or_execute` returns, adding it to a copy of the
   response. A replay therefore issues a fresh token and the previous one stops working; the
   stored receipt never holds one. Every response carrying a token or the application is
   `Cache-Control: no-store`.
10. **Fragment in, header out.** The website's tracking page takes the token from the URL
    fragment (`/admissions/track#t=…`), which no server, CDN log or `Referer` sees, and sends it
    in `X-Application-Token`, never a path or query. Every refusal (missing, wrong or malformed
    token, another school's, a deleted application's, an expired one, an unknown school, the
    module off) is the same 404, with the same body and headers on every token route.
11. **Request-a-link, with an accepted 15-minute exposure.** `POST application:request-link`
    (`{application_no, guardian_email}`, CAPTCHA) always answers 202 and does no lookup on the
    request path; a task matches a keyed digest of the address and emails
    `admissions.tracking-link` with a single-use link token valid for 15 minutes, stored hashed
    (`tracking_link_hash`). `:exchange-link` spends it for a fresh session token. The link token
    is the one secret that does appear in a stored email body (`notifications.body`, and
    `delivery_logs.body` once delivered): the same accepted exposure as a password-reset email,
    bounded by single use and 15 minutes. The session token never appears in an email.
12. **Desk re-issue.** A parent with no email recovers access at the school:
    `POST /applications/{id}:reissue-token` (`admissions.application.update`) rotates the token
    and returns it once, for the desk to show as a link and QR code.
13. **Upload slots.** `POST application/documents` creates the pending File with
    `create_upload(actor_id=None, presign="post")` and records a slot
    (`application_document_uploads`: application, file, type, title), returning
    `{upload_id, upload}`. No `application_documents` row exists until `:confirm`, so staff can
    never verify bytes that did not arrive, and nothing in core knows about admissions
    (ADR-0013). `POST application/documents/{upload_id}:confirm` runs `confirm_upload` (HEAD)
    and `attach_document` in one transaction. Core's missing-object refusal becomes 409
    `upload_missing` in the admissions view only, so `confirm_upload`'s other callers are
    unchanged. The view then soft-deletes the slot (returning the 409 rather than raising, so the
    release commits under `ATOMIC_REQUESTS`) and the applicant requests a new upload; failed tries
    therefore never fill point 14's caps. The slot's pending File stays for the sweep, as on
    delete, so a late POST leaves no untracked object. A retried confirm returns the
    document it already made, even after staff have decided.
14. **Caps and the sweep.** At most 20 uploads per application, counting live documents
    (rejected ones too) and live pending slots: the bound on what an anonymous caller can make
    the school store. At most 3 per document type, not counting rejected documents, so
    rejections never lock a parent out. The count and the insert run under the application's
    row lock. The 15-minute sweep (point 6) soft-deletes an abandoned slot's File, which frees
    its place; a confirm that loses to the sweep is 409.
15. **Verification is HEAD-only** (point 4): existence and size. Magic-byte checks and AV
    scanning are deferred (`docs/deferred-work.md`), and staff open every applicant document
    through a signed link.
16. **The `HEAD` runs under the application's row lock.** `:confirm` holds the lock across
    one storage call, so a slow store delays that application's other uploads and staff
    writes. Accepted for now: one application's traffic is small, and the lock is what makes
    the caps and the confirm-or-sweep outcome exact.
17. **Same-size overwrite after `:confirm` is a residual risk.** Until the policy expires,
    a second POST of different bytes with the same size replaces the object, even after
    `:confirm` accepted the first. The `HEAD` checks size, not content, so nothing notices.
    Bucket versioning (on in staging, production and local MinIO) keeps the confirmed bytes as
    a noncurrent version for `noncurrent_version_retention_days` (30 days staging, 90
    production), restorable by an operator. The app stores no version id, so downloads and
    enrollment's copy serve the latest object. Content checks are deferred (point 4).
18. **Retention.** `soft_delete_application` soft-deletes the application's slots and leaves
    their still-`pending` files live. The pending sweep soft-deletes each row and deletes its
    object once the POST policy has expired (15 minutes plus grace). Deleting the object at
    retirement would let an applicant who still holds a valid policy POST again and leave an
    object no row tracks.
19. **A per-school budget on anonymous pending bytes.** Pending files count toward the storage
    quota (point 14's bound is per application, not per school), so unauthenticated upload requests could
    hold a school's quota and block staff uploads. A slot holds its bytes from the presign until a
    confirm or the sweep removes it: the policy lasts 15 minutes, the sweep waits 5 more, and it
    runs every 15, so an abandoned slot can hold up to about 35 minutes (an expired but unswept
    file still counts). `create_upload`
    with no `actor_id` therefore first checks `PUBLIC_UPLOAD_PENDING_BYTES_PER_SCHOOL`
    (`config/settings/base.py`, 500 MB): the sum of live `pending` files with no creator and a
    public-uploadable purpose, plus the new size, may not pass it, else 409
    `public_upload_budget_exhausted`. Staff uploads have a creator, are not counted, and are not
    refused by this cap. The check runs under a per-school `PUBLIC_UPLOADS` advisory lock, taken
    after the application row lock and before the quota lock (application, public-uploads, quota),
    so the count and the insert cannot interleave. It sits in core, at the producer, so every
    future public purpose gets it. The upload-request route also spends the application's own
    `public_application_upload` bucket (40 per hour, twice point 14's cap), only after the
    presign has reserved its slot (a refused presign spends nothing, and a 429 rolls the slot
    back). Not the school's `public_admissions_tenant` bucket: a presign has no CAPTCHA, so one
    token holder could otherwise spend the 200 an hour the school's CAPTCHA-checked creates
    need. Token
    write routes `:submit`, `:confirm-offer`, `:withdraw` and PATCH, which are the family's
    decisions and edits, use the `public_form` rate (5 a minute per IP);
    reads and the two document routes use the browse rate (20 a minute per IP), because a family
    makes a presign and a confirm per file. The per-token throttle (60 a minute) bounds both.
20. **Known exposure: replay within the idempotency window.** An enquiry or application create
    replayed with the same `Idempotency-Key` and body within 24 hours returns the stored receipt
    and, for an application, mints a fresh token (point 9) and invalidates the previous one. Whoever
    holds the key and the body can therefore take over the session for 24 hours. The key is a
    client-held secret in practice; it is not bound to the IP. The replay also mints that token
    without a CAPTCHA: the receipt short-circuits before `verify_captcha`, so the CAPTCHA guards
    only the first create (D5). Accepted for now; the token's 30-day lifetime (point 21) bounds
    what a replayed session can do.
21. **A session token lasts 30 days (D5).** `issue_public_token` records
    `applications.public_token_issued_at`, and `application_for_token` refuses a token issued
    `ADMISSIONS_PUBLIC_TOKEN_TTL_DAYS` (`config/settings/base.py`, 30) or more days ago, with the
    same 404 as a wrong token (point 10). Every path that mints a token goes through
    `issue_public_token`: `POST applications` and its replay, `:exchange-link` and the desk's
    `:reissue-token`, so each restarts the clock. A row with no issue time (none was issued
    before this column) opens nothing. Without a lifetime, a token copied from a shared device,
    a screenshot or browser history would open the application for as long as it exists. 30 days
    covers an admissions cycle's back-and-forth; a family that needs longer asks for a link
    (point 11) or the desk (point 12).

## Alternatives considered

- **Proxy the upload through the API** — why not: the WAF body rule blocks it at the edge,
  and Django workers would hold 10 MB bodies from unauthenticated callers.
- **Presigned PUT plus bucket CORS for every school origin** — why not: custom domains are
  added by schools at run time, so the list would need a Terraform change per domain, and a
  wildcard is refused by the module's own validation.
- **A POST policy with a size range (`0..max`)** — why not: a second POST with a different
  size could overwrite the object after `:confirm` accepted the first.
- **The session token in the URL path** (`GET /public/applications/{token}`, the spec's first
  draft) — why not: paths land in access logs, CDN logs and `Referer`.
- **The raw token stored, for re-display** — why not: a database read would hand out every
  applicant's session; the desk re-issue covers recovery.
- **Emailing the session token itself** — why not: it would sit in `notifications` and
  `delivery_logs` for the life of the application. A 15-minute single-use link limits the
  exposure to what a password-reset email already accepts.
- **Creating the document row at presign** — why not: staff would see, and could verify, a
  document whose bytes never arrived, and every reader would need to filter on file status.
- **An owner column on core `files`** — why not: core would have to know about admissions
  (ADR-0013).
- **Hard-deleting abandoned rows** — why not: soft delete is the default here, and the row is
  the only record that a slot was handed out.

## Consequences

- A public module creates its upload through `create_upload(actor_id=None, presign="post")`
  after its own token and throttle checks; `core.files` adds no public route.
- Until content checks ship, a file that passes `:confirm` may not be what its MIME type says.
  Staff open applicant documents through signed links, as they do for every other upload.
- A copied file counts toward storage as a second object; the source is the owning module's
  to soft-delete.
