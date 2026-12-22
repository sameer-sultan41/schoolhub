# 0043. Uploads with no user account use an S3 presigned POST pinned to the exact size

- **Status:** Accepted (part 1: the upload transport)
- **Date:** 2026-12-10
- **Enforced by:** `core/files/tests/test_presigned_post.py` (`test_post_presign_pins_exact_length_and_type`, `test_post_presign_uses_public_signing_endpoint`, `test_anonymous_upload_requires_public_uploadable_purpose`, `test_copy_file_creates_new_ready_row_with_new_purpose`, `test_expire_pending_uploads_frees_quota`, `test_the_sweep_deletes_the_stored_object_of_each_expired_upload`, `test_confirm_of_a_swept_row_is_a_conflict_and_stays_unready`, `test_put_mode_unchanged_for_existing_callers`)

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
2. **The exact declared size, not a range.** `confirm_upload` already checks the stored size
   against the declared one. Pinning the policy to that exact size means a second POST with a
   larger object cannot replace the file after `:confirm`. S3 enforces the limit; the client
   is not trusted with it. A same-size replacement stays possible until the policy expires;
   bucket versioning keeps the original object, and content checks are deferred (point 4).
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

## Alternatives considered

- **Proxy the upload through the API** — why not: the WAF body rule blocks it at the edge,
  and Django workers would hold 10 MB bodies from unauthenticated callers.
- **Presigned PUT plus bucket CORS for every school origin** — why not: custom domains are
  added by schools at run time, so the list would need a Terraform change per domain, and a
  wildcard is refused by the module's own validation.
- **A POST policy with a size range (`0..max`)** — why not: a second POST with a different
  size could overwrite the object after `:confirm` accepted the first.
- **Hard-deleting abandoned rows** — why not: soft delete is the default here, and the row is
  the only record that a slot was handed out.

## Consequences

- A public module creates its upload through `create_upload(actor_id=None, presign="post")`
  after its own token and throttle checks; `core.files` adds no public route.
- Until content checks ship, a file that passes `:confirm` may not be what its MIME type says.
  Staff open applicant documents through signed links, as they do for every other upload.
- A copied file counts toward storage as a second object; the source is the owning module's
  to soft-delete.
