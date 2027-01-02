# Deferred Work — SchoolHub

> **Agent Context**
> **Summary:** Everything deliberately _not_ done yet, and why — review findings deferred to a later PR, scope cut on purpose, known gaps with their reasoning. Split out of `project-status.md` so the status doc stays short enough to load at the start of every session. Read the entry for the area you are about to touch before re-deciding something already decided.
> **Co-load with:** [`project-status.md`](project-status.md) (current state, start here) · [`decisions/README.md`](decisions/README.md) (settled architecture decisions)

**Update this file in the same PR as the work it describes** — when you defer something, add
it here; when you finally do it, delete its entry. The doc-sync CI gate accepts a change to
either this file or `project-status.md`.

## Deliberately NOT done

- **Deleting a student or staff record leaves three cases open** (found adding Delete to the dashboard).
  - **The API lets someone delete or exit their own staff record.** The dashboard hides Delete there; Exit is still offered. A refusal belongs in `lock_staff_for_delete` and `exit_staff`, for the caller's own `user_id`.
  - **An open transfer request outlives its deleted student.** It stays in the transfer list and can be approved, but completing it answers 404. Reject it when the student is deleted.
  - **Students deleted before this change keep a live enrollment.** It still holds the seat and the roll number. No school was live then, so there is no data migration; add one if such rows turn up.
- **"Today" is still the UTC date in several modules** (lesson L158). Attendance and hr-leave use the
  school's date, `Tenant.local_date()`. In these places the two differ for some hours of every day, up to
  05:00 in Karachi. In the dashboard, replace `todayIsoDate()` with `todayInZone(timeZone)` from
  `useSchoolTimeZone()`, and wait for the zone as attendance's `SchoolTimeZoneGate` does.
  - **The server is ready, switch the screen.** The API uses the school's date here, or takes the date it is
    given (the enrolment and leave policy forms); these screens still work from the UTC one. Paths are under `apps/dashboard/src/features/`.
    - Transport: `transport/assignments/` (the riders list, the ride form's first day, End ride's last day,
      the late-approval message), `transport/shared/expiry-date.tsx`, the due filters in
      `transport/drivers/drivers-table.tsx`, `transport/vehicles/vehicles-table.tsx` and
      `transport/maintenance/maintenance-table.tsx`, the start and complete maintenance dialogs, and
      `transport/reports/use-transport-report-form.ts`.
    - HR: `hr/my-leave/balance-cards.tsx`, `hr/lop/lop-screen.tsx`, `hr/reports/use-hr-report-form.ts` and
      `hr/config/leave-policies/leave-policy-form-dialog.tsx`.
    - Admissions: `admissions/decisions/enroll-form.tsx`.
    - Communication: `communication/notices/notice-form-schema.ts`.
  - **Server first.** The API compares with `timezone.localdate()`, so a screen switched before it would
    send a date the server reads as the future. Paths are under `apps/api/`.
    - Teacher allocations: `succession.py`, `dates.py` and `services.py` in
      `apps/academics/teacher_allocations/`; then the screens in `academics/allocations/`.
    - Fees: `tasks.py`, `services.py` and `reports.py` in `apps/fees_finance/` (posted entries are covered
      under "Fees dashboard"); then `services/modules/student-charges/student-charges-helper.ts`.
    - Timetable: `periods/services.py`, `substitutions/services.py` and `rooms/services.py` in
      `apps/timetable/`; then `timetable/substitutions/substitutions-table.tsx`.
    - Exports: the "Generated" date in `core/exports/tabular.py`.
- **Student `:enroll` does not check the caller's scope again after its lock** (`StudentViewSet.enroll` in `student_management/views.py`; lesson L203). `enroll_student` locks the student, but the view does not read the row through `get_object()` again, and it checks the capacity-override key on the row loaded before the lock. A student moved to another campus during the wait is still enrolled by a user who can no longer reach them.
- **A withdrawal or transfer accepts any `effective_date`.** `withdraw_student` and `complete_transfer`
  (`student_management/services.py`) store it as the enrollment's `end_date` unchecked, so a mistyped year is
  saved there and printed as the leaving date on certificates. Transport uses today instead of a date before
  the latest enrollment and more than 183 days ago ([`transport.md`](03-modules/transport.md)); a smaller
  mistake is used as typed. The follow-up is to refuse a wrong date where it is entered.
- **Staff exit and teaching, what the check leaves out.**
  - **No reassignment from the exit screen.** §11 of the module doc asks for "guided reassignment". The
    refusal names the subjects and sections, and the school changes them on the allocations and timetable
    screens.
  - **Teaching saved at the same moment as the exit is not caught.** `create_allocation`, a teacher change
    or a reinstatement on an allocation, and a timetable publish read the staff row without locking it, so
    each can commit just after the exit. Lock the row there, as `inventory_assets` does for an asset.
  - **Cover is not checked.** A leaver can still be the substitute on an upcoming proposed or confirmed
    `teacher_substitutions` row, and the class then has nobody.
- **`/student-transfers` is empty for families.** It reads with `students.student.view`, which parents and
  students hold, but `StudentTransfer` does not say what `own` means, so their list is always empty. No
  screen shows it and the module doc promises families nothing here. Add the hook if a family should
  follow a transfer.
- **Late and half day share a colour on the parent's attendance calendar.** Both are `bg-warning`
  (`portal/attendance/attendance-status.ts`), so only the list below the calendar tells them apart. A half
  day needs its own theme token.
- **Email: what must happen before the first deploy, and later.**
  - **Choose a mail provider and verify the sending domain.** Production refuses to start without
    `EMAIL_HOST`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD` and `DEFAULT_FROM_EMAIL`. The two secrets go in
    Secrets Manager and their ARNs in the Terraform variables. This needs a person.
  - **Move to Django's `MAILERS` before Django 7.0,** which removes every `EMAIL_*` setting. The two cannot
    be mixed, so all settings move in one change.
  - **One school's mail can fill every worker.** An announcement is sent in tasks of 100, but nothing limits
    how many run at once. If the mail server hangs for the 10-second timeout on each message, a batch holds a
    worker slot for about 17 minutes, and an audience of 1,200 can take all 12 production slots, so password
    resets and emergency broadcasts wait. Send announcements on the `bulk` queue and give that queue its own
    worker or a concurrency limit.
  - **Nothing picks up a delivery left `queued`.** If Redis is down when a batch or a retry is queued, its rows stay
    `queued` and the delivery log never shows a failure. A periodic task that fails old `queued` rows closes it.
- **Library, what the catalogue (PR A) and the plan leave out** ([ADR-0045](decisions/0045-library-fines-and-clearance.md), plan `docs/superpowers/plans/2026-12-22-library.md`).
  - **`book_copies.supplier_id`.** The entity spec has it, and the `suppliers` table (inventory-assets) is now on `main`, but the column is not built. Add the nullable foreign key in a library migration.
  - **An invoice for a single fine.** A fine posted to finance is billed on the student's next invoice run, and invoice generation reads only active enrolments. A student who leaves first is never billed for it. This needs a finance feature that invoices one fine.
  - **Loan notices by push and SMS.** The module doc planned them, but neither adapter exists. `library.book-issued`, `library.due-reminder`, `library.overdue-fine` and `library.fine-posted` go in-app and by email; add the channels when the adapters ship.
  - **Campus deletion does not look at library copies.** Deleting a campus is a soft delete, so its copies keep pointing at it. School-organization needs a check it can ask other modules to answer.
  - **The audit `before` value can be stale.** For a loan action, a fine edit, waiver or posting, or a limits-only member `PATCH`, it is read before the row lock, so two simultaneous changes can record the same old value. The record itself stays correct.
  - **A stored `overdue` can outlast a time-zone change.** If a school's time zone moves back a date just after the nightly job stored `overdue`, a loan due that day keeps the stored value until it is renewed, returned or lost. The API works the status out from the dates and reports it correctly. The family does not get a second overdue notice when the loan is overdue again.
  - **A file download does not re-check campus scope.** `/library-exports/{job_id}:download` gives the requester their own file while they hold the key that queued it (`library.book.export`, `library.report.export` or `library.fine-report.export`). If their campuses were narrowed after the job ran, they can still download what they could read then.
  - **Marking more than 200 copies when a stock audit closes.** `:close` marks at most 200 copies lost and 200 withdrawn, because each is locked, recounted and audited in one request. The rest are changed one at a time through `/book-copies/{id}`. A school that writes off more at once needs a background job.
  - **No stored date for a lost book.** `book_issues` records when a book was returned but not when it was marked lost, so the circulation report counts a loss on the day the loan was last changed. That is right while nothing changes a lost loan. Code that ever edits one, a data migration included, must first add a `lost_on` column and point the report at it.
  - **No index for the circulation dates.** The circulation and utilization reports filter loans by `issued_on` and `returned_on`, and `book_issues` has an index on neither. One school's loans are few enough today; add `(tenant, issued_on)` and `(tenant, returned_on)` when a large library makes the reports slow.
  - **Other library lookups cannot use their expression indexes.** Under row-level security PostgreSQL uses an index only for a condition built from leakproof functions, and `upper` and `to_tsvector` are not. Catalogue search (`book_titles_search_idx`) and the case-insensitive lookups of an accession number, barcode or member number therefore read all of the school's rows; the unique indexes still refuse duplicates. The import's title lookup avoids this with the stored column `book_titles.title_upper`. Do the same for the number columns when a large library makes scans or imports slow; search needs a design of its own.
  - **Reports use a student's current class.** A loan is counted under the class the student is in now, so last year's figures move with promotion. Counting it under the class of the time needs a student-management service that gives a student's class on a date.
  - **AI-LIB-02 has no eval baseline.** Its golden set exists, but nothing has been scored. The baseline needs the `ai-evals` environment's `ANTHROPIC_API_KEY` and a run that writes it. The `ai-evals:write-baseline` label alone scores the fees suite (see "`ai-evals` scores one feature on a pull request" below), so run the workflow by hand on the branch with `feature` set to `library.catalogue-search` and `write_baseline` on, then commit the uploaded `baseline.json`. The suite has 18 cases, so one miss lowers a score by 0.056, more than the default tolerance of 0.05: write the baseline with a larger `--tolerance` or add cases first. The workflow does not pass `--tolerance`, so either add an input for it or change `tolerance` in the uploaded file before committing it. No school's flag may be turned on before that and the governance §10 checklist.
  - **The AI search fallback needs every word.** When AI cannot answer, the whole question goes to the catalogue search, which matches titles holding all its words, so a sentence usually finds nothing. Dropping common words or matching any word would change the search every screen uses.
  - **Names typed into an AI question reach the provider.** Only email addresses and long numbers are aliased. Recognising names would need the school's people read for each question, or a name detector.
  - **AI-LIB-01 (reading recommendations) and AI-LIB-03 (cover OCR).** Recommendations are wave 3 in `ai-features.md`. OCR needs the AI gateway to accept images; it accepts text only.
  - **Domain events.** The module doc plans `library.book.issued`, `library.book.overdue` and `library.fine.posted`, but the repository has no event bus or webhook delivery to send them through. Notifications and audit rows cover today's consumers; emit the events when that delivery exists.
  - **Invoice generation locks more fines than it bills.** It locks the pending fines of every student the fee structure covers before it skips the ones already billed for the period. A waiver or edit of a skipped student's fine waits for the run and then succeeds. Working out who is already billed before reading the fines would avoid the wait.
  - **Three blocks of code are written more than once.** The QR code as a data URI is in `apps/library/labels.py` (`_qr_data_uri`), `student_management/id_cards/rendering.py`, `inventory_assets/assets/labels.py` and `certificates_documents/rendering/qr.py`. Reading a stored image for a PDF is in `certificates_documents/rendering/images.py` (looks the file up by id, keeps its full size, can refuse) and `core/documents/images.py` (takes a loaded file, scales it down, never refuses). The export download (find the file, audit it, answer with a signed link and `no-store`) is in `apps/library/exports/viewset.py` and `apps/admissions/reports/viewset.py`. Move the first two next to `core.documents` and the third into `core/exports/`; each changes other modules, so do it on its own.
  - **Five local copies of `DetailFact`.** `leave-detail-sheet.tsx` (attendance), `enquiry-detail-sheet.tsx` (admissions), `result-detail-sheet.tsx` (exams), and `approval-detail-sheet.tsx` and `request-timeline-sheet.tsx` (hr) each declare a local `Fact` with the same markup as `apps/dashboard/src/components/detail-fact.tsx`; only the admissions one also breaks long words. Swap each for the shared component when its screen next changes.
  - **The cover preview in the edit form is a circle.** `PhotoUploadField` previews every image in an avatar, so a book cover is cropped there; the directory and the detail sheet show it as a rectangle. An optional preview shape on `PhotoUploadField` would fix it.
  - **An open stock audit has no running total.** The API returns a summary only once an audit is closed, and it has no list of scans. The page counts what was recorded since it was opened, and that count starts again after a reload; the lists of differences do not. Return the scanned count with an open audit to show a total.
  - **Choices for missing copies are lost on reload.** Marking a copy lost or withdrawn is kept on the page until the audit is closed. Keeping it longer, or sharing it between two librarians, needs the API to store it.
  - **Fast scanning can hit the rate limit.** Every signed-in user gets 60 requests a minute (`THROTTLE_RATES["user"]`), and each scan is one request. Past that the API answers `429`; the page lists those scans as not recorded and they must be scanned again. Give `:scan` its own higher rate, or accept several codes in one request.
  - **The API does not say whether the viewer may change an audit.** Only someone with access to every campus may scan or close a whole-school audit, and the dashboard cannot tell who that is. A librarian limited to some campuses is offered both and gets the API's reason with each 403. Return a flag on the audit, such as `can_change`, and hide the scan field and the close when it is false.
  - **The AI search shows its first 25 titles.** The screen says so when there are more. The rest can be read by sending the interpreted filters to `GET /book-titles`, which needs a pager in the answer.
  - **A language filter on the catalogue screen.** `GET /book-titles` filters by `language`, but it is free text and no endpoint lists the languages in use, so a filter could only be another text box that needs an exact match. Add the filter with an endpoint that lists them.

- **Website & CMS, what PR A (the foundation) and the plan leave out** ([ADR-0038](decisions/0038-website-content-blocks-and-schema-validated-sections.md), plan `docs/superpowers/plans/2026-11-15-website-cms.md`). Each item is written here by the PR that skips it, and deleted by the one that ships it.
  - **The renderer's enquiry form still posts as a contact submission** (`subject="Admission enquiry"`). The admissions endpoint now exists (`POST /api/v1/public/admissions/enquiries`, admissions PR D); the renderer switches to it, with the Turnstile widget, in the admissions website PR (PR E).
  - **The admissions form limits are hand-copied between Python and TypeScript.** `packages/types/src/admissions-form.ts` repeats the caps in `apps/admissions/constants.py` (D12; `form_schema.py` only imports them), and nothing checks the two agree. A cross-language sync check was parked; the fix is to serialise the limits from the API (a typed serializer) so the renderer reads them instead of copying them.
  - **§19 recommendations: publish scheduling, slug-rename redirects, CAPTCHA, RSS, the analytics embed.** All wait on client confirmation. `analytics_id` is stored but not emitted.
  - **`AI-WEB-01`, `-02`, `-03`** (content drafting, the SEO assistant, alt-text). The AI gateway they waited for has merged (#182). Every AI draft stays behind the publish permission (invariant 5).
  - **Page duplication and a submit-for-review queue.** Drafts wait for a publisher; the content inventory shows them.
  - **Multi-locale content.** The `locale` column and its (tenant, slug, locale) uniqueness ship; v1 is single-locale. The client has not decided between full translation and a single-locale site (module doc §19).
  - **Outbound `website.*` webhooks** (`website.page.published`, `website.contact-submission.created`). No webhook system exists.
  - **Contact CSV export and the traffic summary report** (§13). The inbox ships first; the traffic report needs the analytics integration.
  - **PR D follow-ups** (custom domains):
    - **A real TLS edge provider.** The `EdgeCertificateProvisioner` adapter ships with a `NullProvisioner` that leaves `tls_status=pending`; until a provider (and the edge it fronts) is chosen, a verified domain has a route but no certificate issuance or status change. Effects while it is missing: no domain can be made primary (`PATCH is_primary` answers 422 `tls_not_issued`), so preview links, `tenant_site_url` and `by-host`'s `custom_domain` stay on the subdomain; `website.domain-active` tells the school HTTPS is still pending.
    - **Plan-gating of custom domains.** Waits on platform-admin's plan resolver; every school may bind up to five domains until it ships.
    - **Apex custom domains.** Verification requires a CNAME from the domain to `WEBSITE_CNAME_TARGET`, and DNS forbids a CNAME at a zone apex, so a school binds `www.myschool.tld`, not `myschool.tld`. Accepting an apex needs an A/ALIAS check against the edge's addresses, which depends on the real edge provider above.
    - **Disabling a custom domain without deleting it.** `custom_domains.status` has `disabled`, but no route sets it in v1 (the module doc's §16 has no disable action); remove the domain instead, and re-add it to restore it.
  - **Coordination note for the platform-admin session** (handoff from `website-cms` PR D; nothing here blocks either module):
    - **`custom_domains` and `custom_domain_routes` live in `website_cms`**, not platform-admin. Ownership moved because the claim lifecycle (DNS verification, the route table the renderer resolves, revalidation and the domain notifications) is website behaviour, and `core/` and platform-admin must not import `website_cms`. Platform-admin's docs carry the same note (`platform-admin.md` §6, §15, §18; `tenancy.md`).
    - **`provision_tenant` may call `website_cms.settings.services.ensure_default_site(tenant)`** so a new school has a default site at once; until then it is created on the first CMS write.
    - **`lifecycle.transition` (suspend, reinstate, delete) should queue `website_cms` revalidation with every host tag of the tenant** (`revalidation.host_tags(tenant)`), so `GET /public/tenants/by-host` reflects the change at once. Until it does, the 300 s cache TTL bounds the staleness.
    - **`lifecycle.transition(delete)` should hard-delete the tenant's `custom_domain_routes` and clear `is_primary` on its `custom_domains` in the same transaction.** Until it does, a deleted school's route lingers: host resolution already ignores it, and the next school to activate the domain evicts it (`custom_domains.services._insert_route`), but the domain cannot resolve anywhere until then.
    - **Restoring a soft-deleted tenant must reconcile its `custom_domains`.** While the school was deleted, another school's activation may have evicted its route (`custom_domains.services._evict_deleted_tenants_route`), leaving an `active` (possibly `is_primary`) claim with no route. The restore transition should move every `active` claim whose route is gone to `failed` with `is_primary = false` (one `UPDATE`, as the CHECK requires), so the school sees it must verify again and nothing builds links on a host it no longer holds.
    - **The machine scope `website.public-content.view` is outside the role registry** (it is declared in `MACHINE_SCOPES`, not as a grantable `Permission`), so platform-admin's per-key `scope` work needs no case for it.
  - **Notice attachments on the site, and teacher subjects.** Neither is in the public notices or teachers payload yet.
  - **Consent text on public forms** (§6), as a tenant-configurable string, and **a retention purge of `contact_submissions.ip`**. Until the purge ships, the staff API never serialises `ip`.
  - **Renderer i18n.** `apps/website` has no i18n today. New visible strings live in one `src/themes/default/copy.ts` constant map (English), so a later pass has one source.
  - **Contact-notification email batching.** One email per submission in v1.
  - **`provision_tenant` calling `ensure_default_site`.** Until platform-admin ships it, the default site is created on the first CMS write.
  - **Editable SEO `structured_data` (JSON-LD).** Read-only through the API, and the renderer does not emit it. The renderer's escaping exists since PR E (`apps/website/src/lib/json-ld.ts` escapes `<`, `>`, `&`, U+2028 and U+2029, used for the news and event JSON-LD); making the field writable still needs a JSON Schema for the allowed JSON-LD types, since free JSON is stored content no school should hand-write.
  - **Dashboard news, events and gallery screens (PR G)**:
    - **Wall-clock times are read in the browser's time zone.** An event's start and end, and an all-day event's day, are entered and shown in the viewer's own zone (`isoToLocalInput`/`localDateToIso` in `apps/dashboard/src/lib/helpers.ts`) because the dashboard does not yet know the school's zone. An event entered from another zone shifts by the difference, and an all-day event can land on the adjacent day. Read the tenant's time zone once the dashboard has it, and convert with it.
    - **An upload whose item create fails leaves a private file behind.** A gallery photo is uploaded (`POST /files`, PUT, `:confirm`) before its item is created; if the create is refused, the confirmed file stays, private and unreferenced. Sweep unreferenced `website.media` files on a schedule, or create the item from a pending upload in one call.
    - **A photo's description is required only by the dashboard.** `gallery/item_services.py::_validate_item` accepts an empty `alt_text`; a server rule (422) would hold every client to it.
    - **Linking an album to an event** (`school_event_id`) is not offered in the album form; the API supports it (`invalid_event`).
    - **No image previews in the CMS.** The CMS API returns only file ids, so gallery tiles and cover fields show an icon, not a thumbnail. Needs a preview URL (or a signed read) on the CMS payloads.
  - **PR A follow-ups** (minor review findings, each left for the PR that next touches its file):
    - The `post_migrate` theme sync is not guarded for `migrate website_cms zero`, where the `themes` table no longer exists when the signal fires. Harmless until someone reverses the app.
    - `tests/test_registry.py` repeats constants it should import (`"safe-url"` instead of `SAFE_URL_FORMAT`, a third copy of the 14 section types instead of `SectionType.values`). Test-only duplication.
    - `tests/test_cross_tenant.py` duplicates part of `apps/api/tests/test_rls_coverage.py`, and its insert-denied test should pin `ProgrammingError` rather than any exception. Coverage exists; the test is just looser than it should be.
    - `themes` has `unique(code)` rather than a partial unique on `deleted_at IS NULL`. Themes are code-declared and never soft-deleted today.
    - `validation.IMAGE_WIDGET` duplicates the `image` member of `constants.SCHEMA_WIDGETS`. One constant to fold.
    - `ensure_default_site`'s `try/except IntegrityError` wraps `_seed_pages` as well as the settings create; it should wrap only the create, so a seeding fault is not read as a lost race.
    - The active theme is resolved in three places (`pages/services.py`, `visibility.py`, `settings/services.py`). One helper, before a second theme exists.
    - 422 `meta.reason` is set on some violations and not others. Make it consistent before PR F's dashboard branches on reasons.
    - The settings-or-unsaved-default lookup for `GET /website-settings` lives in the view, not a service. Move it with the next settings change.
    - The first write of a navigation menu is audited as `update`, not `create`. Cosmetic in the audit log.
    - SEO text-length limits answer 400 (serializer) while other rules answer 422 (service). Accepted: a length is input shape.
    - Issuing a `:preview` token is not audited. A preview exposes a draft to whoever holds the link for 600 s; record it once the audit catalogue has a `preview` action.
  - **PR F follow-ups** (the dashboard Website shell and Pages screen, minor review findings):
    - The content inventory's `updated_at` ordering has no `id` tiebreak, because the API's `ordering_fields` lack `id`; rows with an equal timestamp may swap between pages.
    - The Website landing makes 16 requests per load (a count per status for four kinds, plus the stale samples). A server aggregate for the §13 inventory would replace them.
    - Keyboard drag of rich-text blocks and FAQ items has no e2e (sections have one in `website-pages.spec.ts`); Jest drives only their move buttons, as it cannot drive `@dnd-kit`'s keyboard sensor reliably.
    - No optimistic concurrency on `PATCH /website-pages/{id}/page-sections`, `PATCH /website-settings` or `PATCH /navigation-menus/{location}`: two people saving the same page's sections, the site settings or one menu, the last save wins. An `If-Match` / `expected_updated_at` check would refuse the stale one with 409.
    - Image previews in the CMS. The CMS serializers return file ids only, so a saved image shows "on file". Add a display URL to the CMS serializers, then show it in `ImageFileField` and the gallery tiles.
    - An unsaved-changes warning when leaving the page editor (route change, tab close).
    - `isLeaving` in the page editor is never reset if `router.push` fails after a delete, so the skeleton would stay.
  - **PR H follow-ups** (the dashboard's site settings, navigation, SEO, custom domains and contact inbox screens):
    - No editor for `header_config` / `footer_config`. The renderer reads neither yet and the menus carry the header and footer links; the editor waits for the theme's chrome to decide their shape. Every settings PATCH leaves them untouched.
    - Some settings 422s carry no `<reason>:` prefix (`Unknown or inactive theme.`, `A site must keep a home page.`, the social and header/footer link messages), so the dashboard shows the server's English sentence to an Urdu viewer. The same inconsistency as the PR A item on `meta.reason` above: route them through `errors.violation` with a reason, then add `website.reasons.*` copy.
    - The limit of 5 custom domains is declared three times: `MAX_CUSTOM_DOMAINS` (`website_cms/constants.py`), `CUSTOM_DOMAIN_LIMIT` (the dashboard's custom-domains constants, which holds Add at the limit) and the e2e stub. A change to the backend value leaves the dashboard's held button wrong until it is copied. Expose the limit from the API (say `meta.limit` on `GET /custom-domains`) and read it there.
    - No control clears the primary domain. `PATCH /custom-domains/{id}` accepts `is_primary: false`, but no flow needs it yet: in v1 the null edge provisioner leaves every certificate `pending`, so no domain can become primary and Make primary stays disabled with its reason. Add "Stop using as primary" when an edge provider ships.
    - Switching the theme of a published site saves with no confirm, though sections whose type the new theme doesn't define are hidden under it. Confirm a theme switch on a published site, naming the sections (by page) it would hide.
  - **PR B follow-ups** (minor review findings from news, events, gallery, contact and the opt-in flags, each left for the PR that next touches its file):
    - `content.seo_image_ids` and `content.locked` duplicate the equivalent helpers in `pages/`. One shared helper, once a third resource needs it; today the two copies are small and tested separately.
    - Gallery item `partial_update` and `destroy` fetch the album twice (once to lock, once to authorise). A redundant read, harmless at the album sizes a school has.
    - News lists order by `-published_at`, which Postgres sorts NULL first, so drafts precede published posts in the default order. Fix with `nulls_last` or an explicit status ordering when the dashboard list is built (PR F).
    - The embed URL check validates the host only, not userinfo, port or redirect paths. The renderer must sandbox the iframe (PR E); tightening the validator then would need the final embed provider list.
    - The generated schema documents the reorder and page-sections responses as bare arrays while the endpoints answer with the `{data, meta}` envelope. This matches how `load-summary` and other non-paginated actions are documented; check it once against the spectacular postprocessing before the dashboard consumes them.
    - `PATCH /contact-submissions/{id}` reads the audit "before" snapshot before it takes the row lock, so a concurrent triage can record a stale "before". Audit-only; the write itself is locked.
    - The `email <> '' OR phone <> ''` CHECK does not treat whitespace-only values as empty; the service strips them first, so only a direct insert could differ. Tighten the constraint with a trimmed comparison in a later migration.
    - The notify task's idempotency is check-then-insert without a lock, so two concurrent redeliveries could both notify. Needs a unique key on the notification source or an advisory lock; acceptable while redelivery is rare and one duplicate in-app notice is the worst case.
    - `public_notices` reduces HTML to plain text with a regex, `strip_tags` and unescape, which can leave a literal `<script>` string in the text. The renderer must escape it (React does); consider `HTMLParser` if the text is ever used outside React.
    - The create-with-flag-false staff test asserts the default photo visibility rather than proving nothing published it. A stricter assertion needs a spy on `sync_file_visibility`.

- **The attendance period-mode switch reads `module.timetable` through the feature cache.** `assert_mode_switch_allowed` (`apps/attendance/services.py`) calls `is_feature_enabled`, whose result is cached for the TTL. A timetable disable committed moments earlier (override, plan change or console default) bumps the cache generation, but a stale entry written by a request racing that commit can let a switch to period mode pass for up to the TTL. The settings-row lock closes the guard's own race, not this one. `core/tenancy/features.py` has no public uncached resolver (`_resolve_feature` is private, `resolve_without_override` ignores overrides). Fix: expose a public uncached resolver and use it in the switch check.
- **Terraform staging and production name settings modules that do not exist.** `infra/terraform/envs/staging/main.tf:71` sets `DJANGO_SETTINGS_MODULE` to `config.settings.staging` and `envs/production/main.tf:71` to `config.settings.production`; `apps/api/config/settings/` has only `base`, `dev`, `prod` and `test`, so those environments would fail to boot. Found in PR A's final review and left alone because it is infra, outside that PR. The follow-up points production at `config.settings.prod` and either adds a `staging` module or points staging at `prod` with its own env. `E2E_SEED_ALLOWED` now defaults to off in `base.py`, so a staging module that inherits `base` cannot seed.
- **Online fee payments, what PR 1 leaves out** ([ADR-0034](decisions/0034-online-fee-payments.md), plan `docs/superpowers/plans/2026-11-07-fee-online-payments.md`). PR 1 runs end to end against the fake provider only.
  - **PR 2 (blocked):** the real aggregator's adapter (PayFast or Safepay, picked after the user tests both sandboxes; enable it in `PAYMENT_PROVIDERS_ENABLED` for production and set `PAYMENT_PENDING_TTL_MINUTES` from its session lifetime), the portal Pay button and result page on `PortalInvoiceDetail` (waits for the portal stack, #156 → #158 → #160), and the staff gateway-settings and reconciliation-issues screens with `:resolve`. Until then a school can be configured only through the API.
  - **Partial online payments.** A guardian pays the full available balance only (user decision, 2026-11-07).
  - **Provider refunds.** No adapter `refund`: each aggregator differs. A refund of an online payment goes through fees-finance §7.3's manual flow, and the money is returned at the provider by hand; a `duplicate_at_gateway` or `overpaid` issue is dismissed with a note saying so.
  - **`apps/fees_finance/services.py` is ~2.8k lines.** The online-payment services were kept in it, as the plan said; moving them to `apps/fees_finance/online_payments.py` (or the ADR-0010 per-resource layout) is a pure move for a later refactor.
  - **The Fernet ciphertext is not tenant-bound.** Fernet has no associated data; RLS is the boundary. A KMS with an encryption context, behind the same `encrypt`/`decrypt` seam, would close it.
  - **Is the provider's `failed` event terminal for an order?** Task 4's amendment (PR 2) must confirm, against the chosen aggregator's docs and sandbox, whether a `failed` status is final for an order id or whether the same order can still be paid afterwards. Today a `failed` event fails a pending payment and a later `paid` still confirms it (`paid_after_failed`); if the provider allows retries on one order, `failed` should perhaps not fail the payment at all.
  - **Refund locking is not aligned with the online-payment lock order.** `request_refund` and `process_refund` lock the payment (and the refund) together with its invoice in one `select_for_update().select_related(...)` statement, so the row order is the planner's, not invoice-first, while every online-payment path (initiation, callbacks, the sweep, reconciliation, `:resolve`, `cancel_invoice`) takes the invoice, then the payment ([ADR-0034](decisions/0034-online-fee-payments.md) decision 10). A refund racing a gateway confirm on the same invoice could deadlock (Postgres would abort one side). Align both to lock the invoice first.

- **Website & CMS, PR C follow-ups** (the public content API; minor review findings, each left for the PR that next touches its file):
  - `MAX_HOSTNAME_LENGTH` (`core/tenancy/hosts.py`) duplicates `DOMAIN_MAX_LENGTH` (`website_cms`); make the model reference the core constant.
  - Changing only the locale of the seeded homepage (slug `home`) fails with 422 `reserved_slug`; exempt `page_type=home` from the reserved-slug check.
  - A page that already had the slug `home` before it became reserved is still served at `/home`. Rename or migrate such rows.
  - Departments and classes are sliced in Python; push the limit into `public.py`'s queries.
  - Gallery and cover URLs are not checked for publicness when built, so the renderer can show a broken image after an unpublish (the redirect answers 404). Check `visibility` where the URL is built.
  - An unknown `scope` on `school-events` falls back to `upcoming`; answer 400 instead.
  - No test pins the album list's nulls-last ordering by `published_at`.
  - Random file ids give a scanner a fresh throttle bucket each; add a coarse per-IP ceiling beside the per-(IP, file) one.
  - **A change to the platform default of the `module.website` flag does not revalidate the renderer.** Only a tenant override does (the flag signal). The 300 s TTL bounds the staleness; whole-platform invalidation is the natural fix.
  - **A tenant override that expires does not revalidate** either: nothing runs when it lapses, so the cached site can show the module on or off for up to the TTL.
  - **Platform-admin creating a tenant should lowercase and validate the slug.** `resolve_host` lowercases the host, so a tenant slug with capitals would never match; the slug validator applies to the tenant endpoints but the platform-admin create path must use the same lowercase rule.
  - `CONTACT_BODY_MAX_BYTES` (32 KB) could clip a 5000-character message written in a script of four-byte characters; raise it if a school reports one.
  - The contact tenant throttle keys on the raw `X-Tenant-Slug` before the school is resolved; bogus slugs only fill their own buckets, but a shape-valid flood costs a cache key each.

- **Website & CMS, external review follow-ups** (2026-11-25; non-blocking):
  - **Content lifecycle services repeat themselves.** `news_posts`, `school_events` and `gallery` services each hand-write create/update/publish/unpublish/archive with the same lock, publish-gate, file-visibility and revalidation steps. Extract one lifecycle helper in `website_cms/content.py` when one of them next changes.
  - **Custom-domain DNS checks run one after another.** `DnspythonVerifier.check` resolves TXT then CNAME, each with its own 3 s timeout, so a dead domain costs up to 6 s in the beat re-verify sweep (at most 5 domains per school). Resolve both concurrently if the sweep grows slow.
- **Website & CMS, PR E follow-ups** (the renderer on the public contract; plan `docs/superpowers/plans/2026-11-15-website-cms.md`):
  - **Video embeds.** An album's video item is a link to YouTube or Vimeo, not an `<iframe>`: an embed needs a CSP `frame-src` decision and a sandboxed iframe (the API checks only the host).
  - **Preview shows only the token's draft.** With a preview token the API answers that page alone (ADR-0039), so another page shows its published version (the renderer falls back), and another draft is not found. The preview cookie is `Secure`, so a preview over plain `http` on a hostname other than `localhost` does not keep its token.
  - **Forged preview cookies can deny preview to one school.** `public_preview` is keyed per (machine client, host) and replaces the content quota for preview reads, so a flood of forged cookies against a school exhausts only that school's preview bucket (60/min): its editors then see published content until the minute passes. Its published site and every other school are unaffected.
  - **Preview of an unpublished or maintenance site.** `RenderPage` returns `UnavailableNotice` before any page read, so the renderer can't preview a site that isn't live, though the API allows it.
  - **The preview token is in the editor's link.** `POST …:preview` returns `/api/preview?token=…` (`pages/viewset.py`), so for its 600 s life the token can appear in the renderer's access log and the browser's history; the renderer → API hop is header-only. A POST-based hand-off (or a one-time code exchanged for the token) would keep it out of URLs.
  - **External-host logos load unoptimised.** `branding.logo_url` may be any https host, so the navigation logo bypasses `next/image`'s optimiser instead of widening its allow-list. Serving logos through the API's file route would let them be optimised.
  - **The custom-domain redirect is a 308**, not a 301 (`permanentRedirect` in the root layout; a layout cannot return a 301). Both are permanent; a literal 301 needs a route-level response.
  - **`header_config` and `footer_config` are not rendered.** They have no schema yet (PR A); the renderer reads menus and social links only.
  - **Duplicate menu items warn in React.** Navigation keys are `href` plus label; two identical items in one menu are not unique.
  - **The live lane does not assert a draft page's HTTP status.** The renderer streams the shell before the page's `notFound()` (there is a root `loading.tsx`), so the status may be 200; `website-content.spec.ts` asserts the not-found page and the missing content instead.

- **`NUM_PROXIES` is now required, and operators must set the real hop count.** Production
  refuses to boot without `NUM_PROXIES` (`0` means no proxy), and the production and staging
  Terraform take a required `num_proxies` input with no default. DRF's throttles and
  `core.api.client_ip.client_ip` (the stored `contact_submissions.ip` and the audit log) both
  honour it. The ALB now accepts CloudFront only, so `num_proxies = 2` matches the Terraform as
  written. What remains is operational: each environment must confirm its real chain is
  CloudFront then the ALB before launch. A wrong value is not detected by the boot check (too
  small records a proxy's address, too large trusts a client-supplied `X-Forwarded-For` entry).
  An unset value in dev and test keeps keying on the raw header.



- **Website launch-infra follow-ups** (plan `docs/superpowers/plans/2026-11-23-website-launch-infra.md`):
  - **Multi-task revalidation.** `revalidateTag()` invalidates one renderer task only (Next 16
    self-hosting docs), so the other tasks serve content up to `CONTENT_REVALIDATE_SECONDS`
    (300 s) stale after a publish. The fix is the singular `cacheHandler` (with
    `cacheMaxMemorySize: 0`) backed by shared storage, implementing `refreshTags`/`updateTags`,
    which means giving the renderer Redis access. It is a renderer design change.
  - **Tenant slugs are not validated against reserved subdomain labels.** `sites` (the
    custom-domain CNAME target), `www`, `api` and the rest are refused only by host resolution
    (`website_cms.hosts`, the renderer's `RESERVED_LABELS`), so a school created with such a slug
    exists but its site never resolves. When platform-admin's provisioning lands: move
    `RESERVED_SUBDOMAIN_LABELS` to `core/tenancy/hosts.py`, add a `Tenant.slug` validator that
    refuses them, and have `website_cms.constants` re-export the set (`core` cannot import an app,
    ADR-0013). `platform-admin.md` §11 already states the rule.
  - **`SizeRestrictions_BODY` (8 KB) on webhook bodies.** The production WAF's common rule set
    blocks bodies over 8 KB; a bulk publish with a long tag list could exceed it.

- **Deploy pipeline follow-ups** (plan `docs/superpowers/plans/2026-11-23-deploy-pipeline-and-skill.md`,
  [ADR-0040](decisions/0040-deploy-pipeline-github-actions-oidc.md)). Nothing is applied until the
  human bootstrap in `infra/runbooks/deploy.md`.
  - **Tenant dashboards on `*.app.<domain>` are not covered by CORS or either certificate.**
    Production's dashboard listener rule answers `*.app.<domain>` (the tenant's own dashboard
    host), but `CORS_ALLOWED_ORIGINS`/`CSRF_TRUSTED_ORIGINS` name only `https://app.<domain>`,
    and both the CloudFront and the regional ALB certificate
    carry `*.<domain>`, which covers one label only. A browser on `school.app.<domain>` gets a
    certificate error, and its API calls would fail CORS. The certificate gap predates this
    PR. The fix needs `*.app.<domain>` on both certificates (one more name against the ACM
    10-name limit, so the custom-domain alias limit drops to 7) and an origin regex
    (`CORS_ALLOWED_ORIGIN_REGEXES`) rather than a list.
  - **Sentry in the dashboard needs a runtime client DSN.** `@sentry/nextjs` is not installed
    yet. Whoever adds it: `instrumentation-client.ts` runs before React, and Sentry's browser SDK
    has no environment fallback for `dsn`, so the client DSN must be one value for every
    environment (one Sentry project, with `environment` set at runtime from `RuntimeConfig`) or
    be read from the server at init. Never a `NEXT_PUBLIC_SENTRY_DSN`: it would be frozen at
    build and break image promotion. The server SDK reads `SENTRY_DSN` at runtime, which
    Terraform already passes.
  - **An apply workflow.** Infra is applied by a human from the CI plan; an apply job (with its
    own role and Environment gate) can follow once the plan step has run cleanly for a while.
  - **A separate production AWS account.** One account holds both environments, separated by
    name prefix and state key; role ARNs are variables, so a second account changes no workflow.
  - **A single production approver.** The user is the only required reviewer, with
    `prevent_self_review=false`, so no second person checks a production deploy. Add a second
    reviewer and turn self-review prevention on when the team grows.
  - **A connection pooler (PgBouncer as an ECS service, or RDS Proxy).** v1 connects directly to
    RDS on 5432. Trigger: the `DatabaseConnections` alarm fires, or task counts grow. The code is
    already pooler-safe (`infra/AGENTS.md` rule 2).
  - **An alert on ECR scan findings** (an EventBridge rule on `ECR Image Scan` to SNS). The
    registry scans on push, but nothing reads the results.
  - **The RDS master password in Terraform state.** Moving it to
    `manage_master_user_password` would let the production plan role stop reading a secret.
  - **`statement_timeout` for the migrator.** The parameter group's `statement_timeout = 60000`
    kills a long `CREATE INDEX` in a migration; `ALTER ROLE schoolhub_migrator SET
    statement_timeout = 0` fixes it, in `02-app-role.sql` (security review).
  - **Major bumps of the actions in `infra-terraform.yml` and the existing workflows**, and moving
    the existing jobs' tag pins to commit SHAs. The new deploy workflows pin every action by SHA;
    the older ones still use tags and older majors.
  - **actionlint for the existing workflows.** `repo-hygiene`'s actionlint step checks
    `repo-hygiene.yml`, the deploy workflows, `frontend.yml` and `retarget.yml` only.
  - **A merge-blocking check for retargeted PRs.** A PR can merge before the `retarget` run
    finishes; the push to `main` is then the first full run (ADR-0068).
  - **Django test selection.** `api.yml` runs the whole suite on any `apps/api` change;
    there is no reliable affected mode for `manage.py test`. `--parallel` or sharding would
    shorten it (ADR-0068).
  - **The custom-domain limit.** ACM allows 10 names per certificate by default; the platform
    domain and its wildcard use 2, so `custom_domain_aliases` is validated to at most 8. Beyond
    8, raise the ACM "Domain names per ACM certificate" quota in both `us-east-1` and the app's
    Region (then the validation limit), or move both the ALB and CloudFront to per-domain
    certificates.
  - **`AddField` NOT NULL without `db_default` on a model created in the same release** is a
    contract finding in `check_migrations.py`, though it is safe (no old code reads the new
    table). Passing it when the model is new is a small change to `_classify_add_field`.
  - **The guardrail hook blocks a Bash heredoc that only writes a file containing `aws` text.**
    No AWS command runs, but the `PreToolUse` guardrail (`base` plugin, `guardrails.sh`) matches
    the text and blocks it; implementers wrote those files with the Write tool instead. A
    guardrail false positive, to report to the plugin's owners.

- **Password lockout, what it leaves out** ([ADR-0084](decisions/0084-password-lockout.md)).
  - **A stranger can keep an account locked** by guessing for as long as they like. OWASP's device
    cookie gives a browser that has signed in before its own count. It needs a second signed cookie
    through the dashboard's proxy, and an answer for clients that keep no cookies.
  - **The holder is not told.** A lock writes the security event `auth.password.locked`, but no email
    goes to the account's holder. It needs a limit of its own, or a stranger could fill an inbox.

- **Refresh tokens and sessions, what JSON sign-in leaves out**
  ([ADR-0065](decisions/0065-json-refresh-tokens-for-non-browser-clients.md)).
  - **Reusing a refresh token does not end the sign-in's other tokens.** A token that was already
    rotated is refused (401), but the ones descended from it stay live, so a thief who refreshed
    first keeps the session. RFC 9700 §4.14.2 recommends ending them all. It needs an id shared by
    one sign-in's tokens, and a rule for two browser tabs that refresh at the same moment, which
    would otherwise be signed out. Build it before the first mobile app ships.
  - **A refresh at the same moment as a password change or reset can survive it.** The new token is
    written after the revocation has read the live ones. Closing it needs a lock that refresh,
    change and reset all take, without signing out two tabs that refresh together.

- **TOTP MFA ("two-step sign-in"), what is left out** (`apps/api/core/rbac/mfa.py`, auth-and-rbac
  §1, [ADR-0085](decisions/0085-two-step-sign-in-for-school-staff.md)). Platform users must have it;
  school staff may turn it on.
  - **A school can't require it.** SEC-06 asks for a per-tenant policy for all staff. It needs a
    setting, a check at login, and a grace period so a school does not lock its staff out.
  - **New recovery codes need turning it off and on.** The ten codes are shown once; someone who
    has used most of them has no other way to get more.
  - **No "remember this device".** Every sign-in asks for a code.
  - **Nothing suggests it to owners.** A reminder on the dashboard home would reach the accounts
    that matter most.
  - **No portal screen turns it off.** A staff login that later becomes a guardian's or student's
    keeps its factor and lands in the portal, which has no card for it. The API takes the call.
  - **Enrolment trusts the password.** A new operator's first sign-in is password-only, and
    `:enroll` accepts that token, so whoever holds the password first can enrol. Accounts exist
    only through `create_platform_admin`, run by an operator who enrols at once; a one-time
    enrolment link from the command would close the gap.
  - **Whoever holds an operator's password can lock them out of the console**, by failing the
    second factor up to the operator-only lock at 100 failures (NIST SP 800-63B §5.2.2 accepts
    this trade-off).
  - **The MFA challenge is not bound to the password state.** A challenge minted before a
    password change or reset stays redeemable for its `MFA_CHALLENGE_TTL_SECONDS` (300). Binding
    it means signing a fingerprint of the password hash (as Django's reset tokens do) into the
    challenge and checking it at `:verify`.
  - **No alert on `auth.mfa.locked`.** A lockout is an audited security event, but nothing pages
    anyone: an operator locked out by someone holding their password learns of it only when
    they try to sign in. It needs a log-based monitor once the observability stack's alerting
    lands.

- **The platform console (PR D, `apps/dashboard/src/features/platform/`) leaves out:**
  - **Negotiated limits and the billing reference have no form.** `PATCH
    /platform/tenants/{id}/subscription` (`limits_override`, `billing_provider`,
    `billing_provider_ref`, with its `acknowledge_over_usage` 409) is in the API; the Subscription
    tab shows the values but cannot edit them. The acknowledgement dialog is ready to reuse.
  - **`quota_exceeded` on a school's own screens names no metric.** It shows the generic
    `errors.quota_exceeded`; `meta` carries `{metric, limit, usage}`, which `resolveErrorMessage`
    does not interpolate. A school screen that creates students or staff could say which limit.
  - **The console shares the staff sidebar.** An operator sees Dashboard and an empty School
    heading beside the Platform entry; following Dashboard lands on the staff shell, which sends
    them back to `/platform`. The console wants its own menu. A school account with no module keys
    sees the empty School heading too: `filterMenuByAccess` always keeps headings.
  - **A signed-in operator at `/login` or `/` takes one extra hop.** The proxy can't tell who is
    signed in (an opaque cookie), so it sends them to `/dashboard`, and `AudienceGate` then
    sends them to `/platform`.
  - **Recovery codes can be copied, not downloaded or printed.**
  - **`toggle_refused` in Urdu names the flag but not the reason.** The server's reason is an
    English sentence from the guard, so Urdu leaves it out rather than mix languages; a reason
    code on the refusal would let both locales translate it.

- **Platform scope (RBAC), what platform-admin PR A leaves out** (Task 1, `core/rbac/sync.py`,
  ADR-0036).
  - **The sync does not reconcile flags on existing default-role rows.** `sync_default_roles`
    sets `is_platform` and `is_restricted_principal` only when it creates a role
    (`get_or_create` defaults), so a flag changed in code never reaches an existing row. It
    needs an update of the flags on each run, guarded by the user_roles trigger.
  - **No tests for the platform-role exclusions in staff `:invite` (`_grantable_roles`) and the
    guardian-thread fallback.** The `user_roles` trigger backs both at the database, so a
    regression fails loudly rather than leaking, but each exclusion deserves its own test.
  - **`school_owner` logic is duplicated, and `sync.py` imports `seeding.py`.**
    `sync_default_roles` and `ensure_school_owner_role` both grant "every tenant-scope key", and
    the production sync imports the dev-seed module for `role_permission_scope`. One function in
    `core.rbac` (not in a seed module) should own both: a refactor with no behaviour change.
  - **`sync_permissions` silently re-scopes a key whose scope changes.** It writes each key's
    scope from the registry, so a key moved from `tenant` to `platform` keeps its existing
    `RolePermission` rows on tenant roles until someone notices. It should refuse (or report)
    a scope change that leaves cross-scope grants behind.

- **The tenant lifecycle, what platform-admin PR A leaves out** (Task 3,
  `apps/api/apps/platform_admin/tenants/`, platform-admin §7.4).
  - **The owner's read-only billing login while suspended** (multi-tenancy §7, platform-admin
    §7.2). A suspended school refuses every login today, owner included
    (`core.tenancy.access.operational_tenant`), so the owner cannot see the billing state that
    explains the suspension. It needs a scoped exception at sign-in and refresh for
    `school_owner`, limited to the tenant-facing subscription route PR B adds, and a test that
    no other route answers that session.
  - **The public website's suspension notice** (platform-admin §6, §18). A suspended school's
    website should show a neutral notice. `apps/website` resolves tenants by host, but the API
    has no `/public/tenants/by-host` route yet (the website-cms module), so there is nowhere to
    read the status from; it lands with that route.
  - **The create audit has no tenant.** `POST /platform/tenants` records its audit row with
    `tenant=None`, because the view audits before the school is bound, so the school's own audit
    trail starts at `:provision`. Recording it against the new tenant needs the view to bind the
    created school before auditing (platform-admin §7.4 documents the current behaviour).
  - **Platform-ops copies of the lifecycle notices.** `notify()` is per tenant, so
    `platform.tenant-suspended`/`-reinstated` reach the school's owners only; §12's copy to
    platform ops waits for the platform-ops channel (still open after PR B; see below).
  - **The owner's billing view now exists** (`GET /api/v1/subscription`, PR B), but the
    suspended-owner login exception above is still to build.

- **Plans and subscriptions, what platform-admin PR B leaves out** (Task 4,
  `apps/api/apps/platform_admin/{plans,subscriptions}/`, platform-admin §7.5).
  - **A real billing provider.** Schools are billed manually from the console (`:activate`,
    `:record-payment`, `:mark-payment-failed`). The webhook
    (`POST /platform/billing-events/{provider}`) is built against the `BillingAdapter`
    protocol (`apps/platform_admin/billing/base.py`), with only the fake adapter able to
    receive events. The launch market is Pakistan, where Stripe does not onboard merchants,
    and §19 leaves the provider open; a real adapter needs that commercial decision. A
    payment event for a `trialing` subscription is recorded `ignored`: converting a trial
    from a webhook waits for a provider whose events say which period was bought, and until
    then a school that pays during its trial is still suspended by `expire_trials` unless an
    operator activates it. The real adapter must also carry the invoice period or the time
    the event occurred: a `payment_failed` carries neither today, so a delayed failure for an
    earlier period, delivered after a later payment, still moves an `active` school to
    `past_due`. It must ignore a failure for a period already paid
    (`apps/platform_admin/billing/services.py`).
  - **A school suspended by dunning that then pays by webhook stays suspended, and nobody is
    told.** `record_payment` recovers the subscription but leaves a suspended school
    suspended (`:reinstate` follows the subscription); the platform-ops channel below would
    carry the "paid while suspended" alert.
  - **The platform-ops notification channel.** `notify()` is per tenant, so
    `platform.payment-failed` and `platform.trial-expiring` reach the school's owners only;
    §12's copy to `platform_super_admin` and the lifecycle notices' copy to platform ops wait
    for a platform-scope channel (an ops inbox, or an email list in settings).
  - **No guard on a flag's platform default.** `PATCH /platform/feature-flags/{id}` changes
    every school at once and asks no disable guard: a guard answers for one school, and asking
    it for every school is a sweep the console has no shape for yet. Switching
    `module.timetable`'s default off still leaves period-mode schools refused at the register
    (attendance's `assert_register_period`), as before.
  - **No guard on the other platform-wide disables.** Two more writes switch a `module.*`
    key off for many schools at once and ask no guard, for the same reason:
    `plans/services.update_plan` dropping a key from a plan's `enabled_modules` (every school
    on the plan), and `PATCH /platform/feature-flags/{id}` with `is_kill_switch: true` on a
    flag that defaults off (every school, overrides and plans included). The per-school plan
    writes (`:change-plan`, `:activate`, a trial at `:provision`) do ask the guards.
  - **Smaller items from PR B's reviews.**
    - Two subscription tests assert `assertRaises(Exception)` where a named exception would
      pin the failure (`test_a_payment_must_reach_past_the_paid_period`,
      `test_a_move_the_subscription_cannot_make_is_invalid_transition`).
    - `:provision`'s trial subscription is audited only through the tenant's provision row,
      with no subscription row of its own for the person who provisioned.
    - `subscriptions.services.live_subscription` binds the school for the rest of the
      surrounding transaction (its `tenant_atomic`'s `SET LOCAL`); a caller that serves
      several schools in one transaction (usage, PR C) must not rely on the earlier binding.
    - `subscribable_plan` takes the plan row `FOR UPDATE`, so subscription writes onto one
      plan run one at a time; `FOR SHARE` would let them run together while still blocking a
      retire. Console-paced, so not changed.
    - The billing webhook has no concurrency test for a duplicate delivery; the receipt's
      unique index serialises it (a `TransactionTestCase` with two threads would pin it).
    - `update_flag` reads the audit `before` without a row lock: two concurrent `PATCH`es
      are last-writer-wins with a possibly stale `before`.
    - The `trial_reminders` beat comment calls 06:00 UTC "the school day"; it is 11:00 in
      Pakistan.
    - `?search=` on a console list with no `search_fields` is silently ignored (drop
      `SearchFilter` there, or add the field).
    - `BillingEventReceipt.tenant` is `PROTECT`, which a future hard purge of a school must
      delete first.
  - **Proration.** `:change-plan` moves the live subscription to the new plan at once and
    leaves its period and price untouched; nothing credits or charges the difference (§5,
    §19 recommendation).
  - **Plan versioning and grandfathering.** A plan edit reaches every school on it at once
    (its modules on the next request, its limits and price too); §6 recommends versioned
    plans that never change existing subscriptions retroactively. That needs a plan-version
    row the subscription points at, not the plan itself.
  - **No cancel route, and a deprovisioned school keeps its live subscription.** Nothing sets
    `canceled` yet, so `plan_in_use` keeps counting a deleted school until a cancel path
    (with `:delete`, or a console action) blanks its `current_plan`.
  - **A reinstated trial does not move the trialing subscription's period.** `:reinstate` with
    a new `trial_ends_at` updates the school's trial end only. `tenants.trial_ends_at` is the
    trial end of record (the trial-expiry sweep is to read it), so the subscription's
    `current_period_end` is informational until the two are reconciled.

- **Usage snapshots, what platform-admin PR C's Task 6 leaves out** (`apps/api/apps/platform_admin/usage/`,
  platform-admin §7.7).
  - **Snapshot retention.** `tenant_usage_snapshots` grows by one row per school per night,
    plus each `:refresh-usage`, and nothing prunes it. The table is append-only (DELETE is
    revoked from the app role), so pruning needs a migrator-role job, like the hard purge;
    a rollup (keep dailies for a quarter, then one per month) is the likely shape.
  - **The plan check ignores overrides.** Lowering a plan's limit reads every school on the
    plan, not each school's `limits_override`, so a school whose override shields it can still
    make the edit ask for the acknowledgement.
  - **`sms_credits` and `ai_tokens` have no counter,** so neither is snapshotted nor checked.
  - **Stale snapshots.** The over-usage check and the reports are as fresh as the last
    snapshot (nightly, or `:refresh-usage`); a school that grew today is not yet seen.
  - **`modules_enabled` costs a query per module per school** on a cold feature cache: each
    snapshot asks `is_feature_enabled` for every registered `module.*` key. Fine nightly; a
    bulk resolver is the fix if the school count makes the run slow.
  - **Pending uploads ratchet storage.** The counter sums every non-deleted file, `pending`
    included, so an upload that is never confirmed keeps counting toward `storage_gb` (and
    its quota) until something removes the row; nothing sweeps abandoned pending files yet.

- **Quotas, what platform-admin PR C's Task 7 leaves out** (`apps/api/core/tenancy/quotas.py`,
  platform-admin §7.8).
  - **SMS-credit, AI-token and API-rate quotas.** Only `students`, `staff` and `storage_gb` are
    enforced; the others have no counter (the AI gateway keeps its own per-school budget).
  - **Platform-ops copies of `platform.quota-threshold`.** Owners only; `it_admin` and the
    platform-ops channel of §12 wait for that channel.
  - **Two `meta.warnings` entry shapes.** `quota_warning` is `{code, message, details}`;
    academics' older `teacher_over_norm` puts its fields beside `code`. `ApiMeta.warnings`
    stays untyped until `teacher_over_norm` moves to the shared shape (or the type becomes a
    union on `code`); clients read each entry by `code` meanwhile.
  - **A notice for a school already over its limit.** The notice fires on a crossing made by a
    create; a school pushed over by a lowered, acknowledged limit is told nothing until it next
    crosses a band in a new period.
  - **Server-generated files.** `create_ready_file` (exports, receipts, ID cards) is not
    checked: refusing a receipt would break a payment. A restore or re-activation path for a
    student or staff member, when one is built, must call `check_quota` too.

- **Reports and `:export`, what platform-admin PR C's Task 8 leaves out**
  (`apps/api/apps/platform_admin/reports/`, `export/`, platform-admin §7.9, §13).
  - **Hard purge and the certificate of deletion.** A deprovisioned school past
    `deprovision_after` keeps every row and file. Append-only tables (the ledgers, the audit
    log, `tenant_usage_snapshots`) revoke `DELETE` from the app role, so a purge needs a
    migrator-role job and its own ADR; the certificate of deletion (§6) is issued by that job.
  - **Legacy-data migration imports** (§5 item 7, `POST /platform/tenants/{id}/imports`,
    `platform.migration.import`). Schools have the student and staff importers already;
    guardians, fee balances and marks history get their own plan.
  - **No school-side export request.** Only an operator starts `:export`; multi-tenancy §7 also
    lets a school's own admins request one (a tenant route and key).
  - **Export size bounds.** The whole archive is written to the worker's temporary disk, so
    that disk must hold the largest school's export. `create_ready_file` does not enforce the
    purpose's 50 GiB `max_size_bytes`, so nothing stops a larger archive.
  - **SEC-16's per-user export throttle.** `:export` has none; the in-flight dedupe (one export
    per school at a time) keeps the risk low.
  - **Export archives are never pruned.**
  - **Report gaps against §13.** Time-to-active, dunning recovery rate, SMS and AI-token
    consumption, and the "support & health" report (impersonation counts, job-failure rates,
    onboarding funnel) are not built: they need data no snapshot holds yet. Quota pressure
    reads plan limits only, not a school's `limits_override` (under its RLS boundary). Churn
    is dated from `deprovision_after - PLATFORM_RETENTION_DAYS`, so a changed retention
    setting shifts past months. Scheduled report delivery (§13) is not built. The revenue report's `paying_tenants`
    counts past-due schools too (documented in platform-admin §7.9 rather than renamed, so the
    console's column keeps its name); a `billed_tenants` rename is open if it misleads.
  - **Impersonation, what PR E's API leaves out** (platform-admin §7.3,
    [ADR-0037](decisions/0037-impersonation-grants.md)):
    - **Two workers' audit rows miss the operator.** A job started under impersonation writes
      `impersonated_by` on the row its request makes, but not on the rows the worker makes, in bulk
      certificates and report exports. A voucher run passes it through the job's payload
      (`record_system_audit(impersonated_by=)`); do the same there.
    - **No tenant-visible impersonation log** (§7.3 and §19, a recommendation). Owners get the
      in-app `platform.impersonation` notice when a grant starts and ends; a screen listing a
      school's grants, readable by its owner, needs a tenant route and key.
    - **No platform-ops copy** of the notice: `notify()` is per tenant (the platform-ops
      channel above).
    - **Expiry is recorded within five minutes, not to the second.** The authenticator refuses
      an expired grant's token at once; the sweep only writes the `expired` end, its event and
      the owners' notice.
    - **Most background jobs do not record the operator.** A worker has no impersonation bound, so
      the audit rows a job writes name only the user. Transport's bulk Bill now carries the
      operator's id in its payload (`record_system_audit(impersonated_by=...)`). A shared fix would
      be for `create_job` to store it and the worker to bind it.
    - **No limit on how many grants an operator holds at once** across different users, and no
      alert on `platform.impersonation.*` events (SEC-19 lists impersonation grants).
    - **Dashboard (Task 11):** the console has no list of an operator's open grants and no
      Release button (`DELETE /platform/impersonation-grants/{id}` is unused); the operator ends
      a session from its banner, or it expires. The duration choices (15, 30, 60 minutes) are
      fixed in `platform-constant.ts`: if `PLATFORM_IMPERSONATION_MAX_MINUTES` is set below 60,
      the longest is refused 422 rather than hidden, since the API does not publish its maximum.
      The proxy's session marker is one cookie per host, so ending an impersonated tab also
      clears it for a normal session open in another tab of the same school's host; that tab
      then goes to sign-in on its next in-app navigation (client navigations included).

- **`notify()` does not check that a recipient belongs to the tenant it writes for.**
  `core.notifications.services.notify` persists a `Notification` with the caller's `tenant_id`
  for every recipient it is handed, and `Notification.user_id`'s help text says "tenant-checked
  at write time", which no code does. PR #190 fixed the producers that handed it other schools'
  approvers (`core.rbac.permissions.holders_of_permission`); a guard in `notify()` that drops or
  refuses a recipient whose `users.tenant_id` differs would be defence in depth behind them, and
  the help text should then describe it. The same gap is in `resolve_addresses`
  (`core/notifications/services.py`), which reads emails with `User.objects.filter(pk__in=...)`
  and no tenant filter, at persist and at send time; the guard belongs in both places.

- **The onboarding wizard, what platform-admin PR H leaves out** (`apps/platform_admin/onboarding/`,
  `apps/dashboard/src/features/onboarding/`, platform-admin §5.6, §20).
  - **`AI-PLA-03`, the onboarding assistant** (platform-admin §14, a *recommendation*): a
    conversational helper that turns a school's description into a draft structure for review.
    It needs the AI gateway's draft-and-approve flow (invariant 5) wired to the School module's
    writes, and its own plan.
  - **The school's contact details and address on the profile step** (school-organization §5.1,
    §6: "multiple contact points", address). Nothing stores them yet: the `tenants.contact_*`
    columns are the platform's commercial contact, edited in the console, not the school's public
    ones. Going live does not need them, so the profile step confirms the name, logo, colour,
    timezone, locale and currency only. They land with their own columns or table, an entity-spec
    entry and a part of the School module's profile form.
  - **The uploaded logo on the public website.** Still the School module entry below: the
    website reads `branding.logo_url`, and the API has no `/public/tenants/by-host` route to serve
    a public logo from. The wizard's profile step uploads the logo, so a school that finishes
    setup still shows no logo publicly until that route lands.

- **New-school defaults, what PR #287 leaves out**
  ([ADR-0062](decisions/0062-explicit-timezone-and-currency.md), platform-admin §11, §16).
  - **A designations step on the setup checklist.** The screen it would link to now exists
    (`/school/designations`). Revisit with the next change to the checklist.
  - **Correcting the currency of a school that already has recorded amounts.** The change is refused,
    and nothing in the product gets round it. Needed before a school with real amounts can be fixed.
  - **Currencies with three decimals** (KWD, BHD, OMR, JOD, TND, IQD, LYD). The code is accepted, but
    amounts are `numeric(12,2)`. Needed before a school that charges in one of them.
  - **A default grading scale for schools provisioned earlier.** Only `:provision` adds one; an older
    school sees the open checklist step and creates its own.

- **AI gateway and AI-FEE-02 follow-ups** (`feat/ai-gateway`, plan
  `docs/superpowers/plans/2026-11-07-ai-gateway.md`, [ADR-0035](decisions/0035-ai-gateway-shape.md)).
  The gateway and the on-demand finance report summary shipped backend only. Left out on purpose:
  - **SSE streaming.** `:summarize` answers in one JSON response inside the 30 s deadline;
    ai-architecture §3's streamed synchronous ask waits for an assistant that needs it.
  - **Free-form natural-language finance questions.** They need a campus filter on the report
    endpoint first, so a question about "campus B" cannot read past the caller's scope.
  - **Summaries attached to scheduled reports.** §13's scheduled delivery does not exist yet.
  - **The dashboard panel.** No dashboard screen hosts the finance reports yet; the panel (with the
    "AI-generated" label and the feedback thumbs) comes with that screen.
  - **Platform-admin usage views and plan quotas.** `GET /ai/usage` is per school; cross-tenant
    metrics and a quota per plan (multi-tenancy §6) come with platform-admin.
  - **A Redis budget reservation.** The meter is a database sum, with an overshoot bound of
    concurrency × (context + `max_output_tokens`) recorded in ADR-0035.
  - **The 80 % notification to school admins.** The response carries `meta.budget_warning`; the
    `pla-quota-threshold` notification (platform-admin §12) is not sent yet.
  - **A second provider.** One provider, one bounded retry, then `503 ai_unavailable` (ADR-0035).
  - **Response caching** for idempotent reads (ai-governance §5).
  - **Per-feature sub-limits** within a school's monthly budget (ai-governance §5).
  - **Before any school's flag is turned on** (governance §10, outside the PR): the DPA with
    no-training terms signed, staging exercising timeout, quota and kill switch, the `ai-evals`
    baseline committed and green (add the environment's `ANTHROPIC_API_KEY` secret, add the PR
    label `ai-evals:write-baseline`, commit the uploaded `baseline.json`, remove the label and push:
    the comparison then passes), and usage visible at `/ai/usage`.
  - **The `ai-evals` job is skipped until a key exists** (decision, testing phase: the
    key is bought at go-live). A pull-request or weekly run ends green with a notice and a step
    summary saying nothing was scored; a run asked for by hand (`workflow_dispatch` or the
    `ai-evals:write-baseline` label) still fails without the key. So a green `ai-evals` check
    proves nothing about quality until the key is set and the baseline is committed, and the
    go-live item above is what closes this.
  - **`ai-evals` scores one feature on a pull request.** The workflow's `FEATURE` defaults to
    `fees.report-summary` for every trigger but a hand-run dispatch, so a PR that changes
    `hr_leave/ai.py`, `library/ai.py`, `reporting_analytics/ai.py` or
    `certificates_documents/ai.py`, or their prompts, scores the fees suite, not
    `hr.report-summary` (AI-HRL-03), `library.catalogue-search` (AI-LIB-02), `reports.question`
    (AI-RPT-01) or `ai.certificate-template-draft` (AI-CRT-02). Their golden sets exist; none has a
    committed `baseline.json`, and the certificate set has never been run because the `ai-evals` environment
    has no key. Score every registered suite (a
    matrix over `eval_suites.keys()`) before any of these flags is turned on.
  - **The two report summaries leave little room for thinking.** `fees.report-summary` and `hr.report-summary` cap an answer at 600 tokens and state no `effort`, so the model thinks at its default level inside that cap, and a long think cuts the answer off (a 503, still billed). Their first eval run shows how often: a cut-off case prints `stop_reason=max_tokens`. Then set `effort` and the cap for each ([ai-governance.md](04-ai/ai-governance.md) §5).
  - **Any label can cancel an `ai-evals` run.** Every `labeled` event starts the workflow. The
    job's `if` skips other labels, but the run has already joined the `ai-evals-<ref>` concurrency
    group, whose `cancel-in-progress` stops a real run on the same pull request. Move the
    concurrency group to the job, or give runs for other labels a group of their own.

- **Account invitations: what Task A2 left out** (PR A, `feat/account-invitations`;
  [ADR-0033](decisions/0033-account-invitations-and-auth-email.md)).
  - **Guardian delete and link delete must call `sync_portal_account`.** Neither endpoint
    exists yet. Removing a guardian's last portal-enabled link to an enrolled child ends their
    eligibility, so whichever PR builds either delete calls
    `portal_accounts.services.sync_portal_account(guardian.user_id)` after it, as
    `update_guardian_link` does.
  - **No re-hire path for staff.** `employment_status` moves only through `:exit`, so the
    `invite_staff` branch for an inactive account with a usable password (re-hired after an
    exit) is reachable only by changing the status outside the API. Its test sets it directly.
  - **Account emails are unique per school only case-sensitively.** `users_unique_email_per_tenant`
    is on `email` as typed, while invites check `email__iexact`. Two invites racing with
    differently cased spellings of one address can both succeed; the same spelling is caught
    by the index and reported as 409 `email_in_use` (`create_invited_user`). The fix is a
    unique constraint on `Lower("email")` per tenant, after deduplicating existing rows.
  - **Suspended students keep their portal account.** Eligibility needs `status == active`
    and an active enrollment, so accepting an invitation refuses a suspended student and
    their guardian's link to them. Nothing sets `suspended`, though, so no hook deactivates
    an account on suspension. Add a `sync_student_portal_accounts` call when a suspend
    action is built.

- **Account invitations: left by the PR A final review** (PR A, `feat/account-invitations`;
  [ADR-0033](decisions/0033-account-invitations-and-auth-email.md)).
  - **Accept and reset audit events have no actor.** `auth.invitation.accepted` and
    `auth.password.reset` are written by an anonymous request, so `actor_id` is empty and the
    account is identified only by the user id in `after`. Set `actor_id` to that user.
  - **No test that the reset and password-changed emails create no notification rows.** The
    invitation email has one; the two reset emails go through the same `send_auth_email` but
    are not asserted to leave no `Notification` or `DeliveryLog` row.
  - **Idempotency endpoint names omit the record.** `replay_or_execute` is keyed on names
    like `staff:invite`, not `staff:{pk}:invite`, across the repo, so one key reused on two
    records replays the first record's answer. Fix repo-wide, not per endpoint.
  - **A residual deadlock between an invite and a sync or accept for one user.**
    `create_invitation` locks the user row, then writes invitations; `sync_portal_account` and
    `accept_invitation` touch invitations, then the user row. Racing on one user, Postgres
    aborts one with a deadlock error, a retryable 500. Rare; one lock order fixes it.

- **Account invitations: what Task A3 (the dashboard) left out** (PR A,
  `feat/account-invitations`; [ADR-0033](decisions/0033-account-invitations-and-auth-email.md)).
  - **An admin screen listing invitations, with revoke.** Invitations are rows with a status,
    but no endpoint lists them and nothing revokes one except a resend (which revokes the
    earlier one) or ending the person's eligibility. A school sees an invite's state only as a
    student's or guardian's `portal_status` badge.
  - **The staff record has no pending signal.** `StaffSerializer` exposes `user_id` but not
    whether that account is still pending, so the staff sheet reads "Resend invitation" for any
    linked account and lets the API's 409 `already_active` say when it is not. A
    `portal_status`-style field on staff would let the sheet show the state up front.
  - **What the staff roles PR (ADR-0061) left out.**
    - **`custom_fields` on a staff record is not masked** for viewers who may not see the personal
      fields.
    - **Someone may verify their own qualification or document.** `:verify` does not check whose
      record it is. A role at `assigned` now reaches its holder's own rows, so it applies there too.
    - **A staff edit, exit or delete still writes personal values to its audit row.** `PATCH`,
      `:exit` and `DELETE /staff/{id}` store the birth date, address, exit reason and login address
      (lesson L166);
      create and `:invite` no longer do.
  - **A student invite to a once-active account asks for an email the server ignores.**
    `StudentInviteRequest.email` is required on every call. A resend to an account nobody has
    activated goes to it (that is how a mistyped address is corrected), but an `inactive`
    account that was once active keeps its own address. `portal_status` cannot tell those two
    `inactive` cases apart, so the dialog's hint names both; a status that did would let the
    dialog skip the field for the second.
  - **SSO** (Google or Microsoft sign-in for a school). Accounts sign in with a password only.
  - **Nothing issues or resets a username-based login.** No code sets a username, so every
    account signs in with its email address.
  - **A staff member who is also a parent needs two accounts.** A guardian invite on a staff
    email is a 409 `email_in_use` (the user's decision, plan "Shared email"), so the parent uses
    a second address. Merging the two into one login with both role sets is not built.

- **`notify_results_pending_approval` picks recipients by "holds `exams.result.approve` anywhere".**
  It predates ADR-0031 and is on `main` too (`apps/examinations/tasks.py`). It sends only an exam name and a
  count, so nothing leaks beyond the exam's existence, but a campus-scoped approver of another campus is
  notified about an exam they cannot open. Narrow it with `holds_key_for` per recipient when the approver
  inbox lands.

- **A result carried over by a re-process keeps its earlier figures and ranks.** A student
  withdrawn between `:send-results-back` and the re-process is not recomputed (they are no
  longer on the active roll), so their row returns to pending approval with the numbers and
  `rank_in_*` of the earlier run, and its rank can equal a recomputed student's. Recomputing
  withdrawn students needs a decision on which section they rank in.
- **Record scope follow-ups left by per-role record scope** (PR A, `fix/per-role-record-scope`;
  [ADR-0031](decisions/0031-record-scope-per-role-assignment.md)). Each scope check now reads
  only the roles that grant its key. These were found on the way and left out:
  - **Promotion approver notifications ignore scope.** `_promotion_approvers`
    (`apps/academics/promotions/services.py`) notifies every holder of
    `academics.promotion.approve`, whatever that key's scope. A campus-A approver is told about a
    batch of campus-B students they cannot open (promotion rows are scoped by
    `student__campus_id`). The batch actions themselves now refuse such an approver
    (`assert_batch_in_scope`, PR B), so the notification asks for something they cannot do.
    Narrowing it means checking each holder's scope for that key (`scopes_for`) against the
    batch's students' campuses before sending.
  - **A published schedule can still be edited by a one-campus scheduler.** Publishing needs
    whole-school access, but adding or moving their own campus's sittings afterwards does not.
    Needs a ruling on whether a change after publishing is a whole-school act too.
  - **A sitting's room and invigilator are not checked against its campus.** A one-campus
    scheduler can book another campus's hall, and that campus cannot open the clashing sitting
    to clear it. The fix is refusing a room whose campus differs from the section's.
  - **Admit-card issue is not record-scoped.** `issue_admit_cards`
    (`apps/examinations/services.py`) issues a card to every student on the exam's roll, with
    no actor scope, so a campus-scoped `exams.admit-card.issue` holder (`exam_staff`, `school_admin`) issues
    cards for every campus. Marks entry and import are now scoped by their keys (plan, rulings
    13 and 14); issuing cards needs the same narrowing of `admit_card_candidates` by
    `scope_queryset(..., permission=<the route's key>, **STUDENT_SCOPE)`, or a ruling that
    issuing for the whole exam is an exam-wide act.
  - **`own` beside `campus` or `assigned` on `exams.marks.create` reaches the holder's own
    children.** The grid's student narrowing unions every scope type the key is held at, and
    `own` over `STUDENT_SCOPE` is `Student.filter_owned_by_user`: the user themself or their
    linked children. No default role grants the key at `own`, and `own` alone is refused by
    `assert_marker_may_enter`, but a custom non-restricted role granting it at `own` with
    `campus` or `assigned` would let a staff member who is also a guardian enter their own
    child's marks. A conflict of interest to refuse before role management allows custom
    scopes, by excluding `own` from marks entry's narrowing or refusing the grant.
  - **A staff member who is also a guardian still gets a 404 on their child's leave on
    another campus.** ADR-0031 decision 7 reaches the child only through the `own`-scoped
    guardian role, and that role is a restricted principal: holding it shuts the user out of
    every staff endpoint (`DenyRestrictedPrincipals`), so a working staff member cannot take
    it. Closing this needs a guardian grant that is not restricted, or the guardian link read
    as a scope for staff; role management decides which.
  - **The mixed-scope `EXISTS` path has never been measured.** Execution ruling 9 dropped the
    plan's `EXPLAIN` step (no local runs, and no invented output). Capture `EXPLAIN ANALYZE`
    of a mixed-scope user's `GET /student-attendance` and `GET /students` on real volumes
    before role management ships, since it is what will first write mixed assignments.
  - **Result-approval notifications ignore scope too.** `notify_result_approval_pending`
    (`apps/examinations/tasks.py`) notifies every active user holding `exams.result.approve`,
    checked by key presence alone, whatever that key's scope. The fix is the promotions one:
    check each holder's scope for the key against the pending results' students.
  - **A rolled-back request can leave its grants cached for up to 300 s.** This predates PR A.
    Under `ATOMIC_REQUESTS`, a role change evicts the cache at once, and a later read in the
    same request re-caches the new, uncommitted grants. If the request then rolls back, the
    on-commit eviction never runs, and the rolled-back grants stay cached until the TTL ends.
    Closing it means skipping the cache write while a transaction holds an uncommitted RBAC
    change, or evicting on rollback.
  - **`GET /teacher-substitutions/candidates` returns `[]` to a caller without
    `staff.staff.view`.** The candidate list is scoped as `GET /staff` scopes it (execution
    ruling 4 in the plan), so a proposer who may propose cover but not read staff is offered
    nobody, with no error to say why. Every default staff role holds `staff.staff.view`
    (`ALL_STAFF`), so only a custom role meets it. If one does, either grant the key or answer
    403 with a reason.

- **`files`, `jobs` and `dashboard` still lack the full five-file service shape**
  [ADR-0019](decisions/0019-every-module-uses-the-five-file-shape.md) requires.
  `school-organization` has had all five files since before the School module PR (PR F), and
  that PR deleted the dead `tenant` domain outright. Of the three left, `files` has
  `-service`/`-constant`/`index.ts`, and `jobs` and `dashboard` only `-service`/`index.ts`.
  Bringing each up is its own small PR: pick it up the next time one is touched for another
  reason. Moving `fetchCampuses`/`fetchDepartments` out of `Services.dashboard` into
  `Services.schoolOrganization` belongs with the `dashboard` one; the School module's own lists
  already read through `Services.schoolOrganization`.
- **The School module (PR F) leaves four things out.**
  - The public website does not show the uploaded logo yet: it still reads
    `branding.logo_url`, and `/school-settings`' `logo_url` is a short-lived signed link, so the
    renderer needs its own logo resolution (a public file or a website-side signer).
  - A duplicate campus or department code, house name, or designation name or code reaches the API's
    `IntegrityError` handler as a generic 409, which the dialog shows as "That change conflicts
    with the current data." The serializers need a validator naming the field.
  - The campus head, department head and house master pickers (`head_staff_id`,
    `house_master_staff_id`) and a campus's address are not on the forms; an edit leaves them as
    stored.
  - Two admins editing the holidays at once: each `PUT` sends the list the sender loaded, so the
    later save drops the earlier one's change. The calendar is one document with no version to
    check.
- **The School module's PR G sections (Sessions & terms, Classes & sections, Subjects) leave
  these things out.**
  - A duplicate name is still a generic 409, shown as "That change conflicts with the current
    data. Reload and try again." — the same gap as the campus code above: a second session with a
    name the school already uses, a term repeating a name or order within its session, a class
    name or code, a subject name or code, and a section name repeated within its class at one
    campus. `AcademicSessionSerializer`, `TermSerializer`, `ClassSerializer`, `SubjectSerializer`
    and `SectionSerializer` each need a validator naming the field, as `ClassSerializer` now has
    for `level`, the one the class form's brief required.
  - A section's default room (`room_id`) is not on the section form; an edit leaves it as stored.
    Nothing reads the column yet and `SectionSerializer` does not check that the room exists, so
    it needs a reader (the timetable grid's first pick) and that check before a picker.
  - A class's sections panel reads one page of the largest size (100) from `/sections?class_id=`;
    a class with more sections than that across every campus would show only the first 100.
  - The dashboard hides Edit on a closed or archived session, but
    `AcademicSessionSerializer.validate` still accepts a closed session's dates, so a direct API
    call can shrink its window and leave its terms outside it. It needs to refuse any edit to a
    session in `LOCKED_SESSION_STATUSES`, as the term endpoints already do. The gap is wider than
    closed sessions: the serializer lets a session of any status shrink past its terms, and
    `term_coverage_errors` checks only the two ends, so terms running past a shrunk window still
    count as covering. The server rule should refuse a window that excludes any live term.
  - `SectionSerializer.validate` reads `campus` and `school_class` from the instance when the body
    omits them, so the server refuses any edit, including `PATCH {is_active: false}`, to a section
    whose campus or class is inactive. The recovery today is to reactivate the campus or class, or
    to move the section to an active one. Relaxing the rule (for example, letting a deactivation
    through) is a backend product decision, not a dashboard fix.

- **Staff's wire types are hand-written structs, not generated `ApiSchemas["Staff"]`
  aliases.** `services/modules/staff/staff-type.ts`'s `StaffDirectoryRecord`,
  `StaffDetailRecord`, `CreateStaffInput`, etc. are hand-declared — a pre-existing
  [ADR-0017](decisions/0017-generated-wire-types-for-new-domains.md) violation that
  predates the staff file-split PR (which only reorganized where these types live,
  moving them out of `dashboard-service.ts`, without changing their source). Fixing it
  means re-verifying every staff field against the generated schema and is its own,
  separate PR — not bundled into a file-organization change.

- **`apps/dashboard/src/components/app-shell.tsx` and its four `features/dashboard/*`
  panels (capacity-chart, pending-work-panel, school-shape-panel, teacher-load-chart,
  use-school-day) — recovered from a stale local branch that predates the shell reset —
  were dropped from this PR rather than committed. Review confirmed they don't just sit
  unused: they import five type/constant files (`features/{academics,students,timetable}/
*-types.ts`, `features/dashboard/dashboard-{constants,types}.ts`) that PR #65's shell
  reset deliberately deleted (commit `9548054`), so the files fail to typecheck and their
  own tests fail to even collect. `Services.dashboard`/`dashboard-service.ts` (the one
  piece that depended on them) was dropped too. `Services.tenant`/`tenant-service.ts`, the
  one part of that recovered work kept at the time, was later deleted by PR F (the School
  module), which reads and writes the school through `Services.schoolSettings` instead.
- **PR #42's review found ten issues and one was a privilege-escalation path.**
  `StudentAttendanceViewSet` drops `DenyRestrictedPrincipals` so students and
  guardians can read their own attendance (§4 grants them an `own`-scoped view) —
  but the exemption was viewset-wide, so it covered `:bulk-mark` too, and
  the marker check (then `assert_marker_may_mark_section`, now
  `register.may_mark_register`) grants `all`/`campus` scope before any Staff
  lookup. It is now per-action. The lesson generalises past this module: **a viewset that
  serves both a portal read and a staff write cannot express that with
  `permission_classes` alone**, because DRF resolves it per view. Any later
  module granting a restricted principal a read on a table staff also write —
  parent-portal is built entirely on that shape — needs `get_permissions`, not a
  class attribute. Full list in `03-modules/attendance.md` §20.

- **`attendance` is complete.** All three stacked PRs landed. `docs/03-modules/attendance.md`
  `03-modules/attendance.md` §20 carries the full built/not-built register. A
  fourth stacked PR closed two more of its gaps: **§6's three export formats**
  (CSV, XLSX and PDF over one row shape — a formatter split, so the numbers in a
  spreadsheet and a printed register cannot drift) and **§9's historical import**
  (`POST /student-attendance-imports`).
  What remains unbuilt is §14's four AI capabilities (`core/ai` does not exist,
  and AGENTS.md hard rule 6 forbids a provider SDK). §6's _scheduled_ monthly
  export is closed: a school schedules an attendance report from the report
  catalog (`reporting-analytics.md` §20).
- **The import path deliberately skips three rules the register enforces**, and
  the reasoning generalises to any later migration importer: no calendar gate
  (today's working week describes _this_ year, not the year the register came
  from), no lock-window check (every imported row is historical by construction),
  and **no guardian notifications** — importing a year of history must not email
  a parent about an absence from last March. A separate write path is what
  guarantees the third, rather than a flag on the marking path that a later
  caller could forget to set.
- **A permission key moved from prose into §4's table.** §9 named
  `attendance.student-attendance.import` and its `it_admin` role in prose while
  §4's table omitted the row, so the capability was documented and unreachable.
  The key is registered and §4 now carries it. This is the narrow case where
  editing the spec is right: the doc already named the key, and the alternative
  was inventing one it never mentions.
  **`SubstitutionStatus.completed` is still unreachable**, and it is worth being
  precise about why: the cover _feed_ now exists, but "the covered period
  actually ran" needs a signal nothing emits — the register records a student's
  presence, not a substitute's delivery of that period. Closing it is a
  module-doc decision about what evidence counts, not a code change.
- **The leave-table ownership conflict is settled and written into both docs.**
  `attendance` owns the five tables (`0003_leave_system.py`); `hr-leave` (Tier 6)
  adds none and layers staff policy, accrual and the editable approval engine on
  top. `leave_policies` and `leave_balances` exist, created and read by nothing —
  they are staff concepts, and the entity doc is explicit that students have
  neither.
- **A real gap the leave PR could not close: leave types cannot be created
  through the API.** attendance §16 lists `GET/POST/PATCH /leave-types` while
  attendance §4 keys _no_ leave-type permission — the keys are `hr.leave-type.*`,
  declared by `hr-leave.md` §4. Registering another module's `hr.*` keys here
  would break the registry the day hr-leave ships its own `permissions.py`, and
  inventing `attendance.leave-type.*` would register keys no module doc declares.
  So reading the catalogue takes `attendance.leave-request.create` (the move
  `timetable` already makes for `/periods` and `/rooms`) and writing waits for
  hr-leave. **Until then a tenant's leave types come from the seeds, not the
  API** — recorded rather than worked around, because the workaround is a key
  nobody declared.
- **The attendance dashboard's PR A (register, Records, Settings, the attendance mode;
  plan `docs/superpowers/plans/2026-10-24-attendance-dashboard.md`) left these out:**
  - **Staff-on-behalf leave submission stays out; the portal now submits.** The dashboard's
    staff leave screens (PR B) review and decide; they do not submit. §4 and §11 make the
    requester the student or a linked guardian, so a staff member entering leave for a guardian
    who phoned in would need a rule the module doc does not have. The user chose review-only
    leave in the dashboard (2026-10-24). A guardian now submits and withdraws a request for
    their own child from `/portal/{studentId}/leave` (parent-portal PR B).
  - **Half-day leave mapped to periods.** A `first_half`/`second_half` leave writes a
    daily `on_leave` row, which refuses the student in _every_ period register that
    day ([ADR-0028](decisions/0028-one-attendance-mode-per-tenant.md)). Mapping a half
    to the periods it covers by their start times needs a rule for where a half ends,
    which the module doc does not define.
  - **The home widget.** The dashboard home shows no attendance figure (today's
    absence rate, registers still unmarked). It belongs with the reports work.
  - **The flat-app split.** `apps/attendance` is still flat (models, services, views,
    serializers at the app root), unlike ADR-0010's one-package-per-resource layout.
    PR A added `register.py` beside them rather than starting the split in a feature
    PR; the split is its own refactor.
  - **A substitute's period submission as a signal for `SubstitutionStatus.completed`.**
    In period mode the confirmed substitute marks the covered period, which is the
    nearest thing to "the covered period ran" the system records. It is not wired: a
    register says who marked the period, not that the lesson was taught, and deciding
    what evidence counts is a module-doc decision (`attendance.md` §20).
  - **Two simultaneous period submissions can both alert.** The per-(student, date,
    event) dedupe reads committed rows, so P1 and P2 marked absent in the same instant
    each send an absence alert. The cost is a duplicate alert, never a missing one;
    closing it needs a lock or a unique alert ledger.
  - **`errors.validation_error` reads oddly on a list.** Records shows the shared
    "Please correct the highlighted fields." when a filter is refused, on a screen
    with no form. The copy is shared by every screen, so changing it is its own PR.
  - **No index on `student_attendance.marked_by`.** Record reads for an
    `assigned`-scoped user now also match rows they marked
    (`StudentAttendance.filter_assigned_to_user`), an `OR` on an unindexed column. Add
    the index (its own migration) if that read shows up slow.
  - **`:bulk-mark` makes one extra `TenantSettings` read.** The lock window is read twice
    in one submission (once for the lock, once for the alert boundary). Passing the first
    read through would save the query; it is not worth a signature change on its own.
  - **The lock-window-0 alert boundary is pinned only through the default.** The tests reach
    "today only" through the default window; an explicit `attendance_lock_window_days=0`
    test would keep that boundary pinned if the default ever changes.
- **The attendance dashboard's PR B (the corrections and leave queues) left these out:**
  - **A leave request's `section_name` is the current session's section.** It is the
    student's active enrollment in the current session, not the session the leave dates
    fall in, so a request from last session shows today's section, or none. The queue is
    worked in the present; showing the dates' own section needs a per-row session lookup.
  - **Guardians and students holding `attendance.leave-request.view` see the Leave tab.**
    §4 grants them the key (own requests), so a portal user signed in to the dashboard sees
    a read-only Leave tab, as they see Records. The API scopes the rows to their own
    children or themselves and they hold no `.approve`; hiding portal users from staff
    screens is parent-portal's decision, not one module's.
  - **A 404 on a decision shows the generic message, unlike a 409.** If a correction or a
    leave request leaves the approver's scope (or is deleted) while its dialog is open,
    `:approve`/`:reject` answers 404 and the dialog shows the generic "We could not find
    what you were looking for." without reloading the queue, so the row stays until the
    next refetch. A 409 keeps the server's sentence and reloads.
  - **An `assigned`-scoped holder of `attendance.correction.approve` sees only their own
    requests,** so in practice decides nothing. The key's default holders (principal, vice
    principal, school admin) are campus- or school-wide, so no seeded role meets it; a
    tenant that grants `.approve` to an `assigned` role gets an empty queue, not the
    sections that role teaches.
  - **With `module.timetable` off, period-mode `my-registers` still lists lessons.** The
    flag is enforced where a register opens (`assert_register_period`, 422 on
    `period_id`), not in `my-registers`, which builds its list from the frozen grid; each
    listed lesson then refuses when opened. Checking the flag there too is a small
    backend change for its own PR.
- **The attendance dashboard's PR C (staff attendance, reports, the import) closed two gaps
  and left these out.** Closed: **staff corrections** (`attendance_corrections` had a
  `staff_attendance_id` column since the backend's PR 3, but the API took only a student target
  and the campus scope read only a student row's section; a correction now names exactly one
  target, and `AttendanceCorrection.filter_by_campus` covers both) and **the defaulters
  threshold** (validated, then dropped inline and in the export job, so every defaulters report
  used 75%; it now reaches the query on both paths, with the tenant's mode carried into the job).
  Left out:
  - **No department filter on the staff register.** `GET /staff-attendance/register` and
    `Services.staffAttendance.fetchStaffRegister` take `department_id`, but the dashboard has no
    departments reference hook (`src/hooks/use-reference-data.ts` lists campuses, classes,
    subjects and sections), so the Staff tab lists every staff member the viewer may mark.
    Adding a `useDepartments` hook and a filter is a small follow-up.
  - **A report viewer learns the tenant's mode only from a report's response.** The Reports
    tab hides the Period picker once a response says the tenant marks daily (inline
    `meta.attendance_mode`, or a job's `result.attendance_mode`); before the first response it
    shows. There is no mode read a report viewer can make: `/attendance-settings` needs
    `school.settings.view` and `my-registers` the mark key. So the first run on a daily tenant
    can still carry a `period` from a shared link; the stale-options hint then says the table
    shows that run. A mode field on a read every report viewer holds would close it.
  - **A staff correction cannot propose `holiday`.** The dialog offers the four statuses the
    staff register marks (Present, Absent, Late, Half day), though the server accepts every
    staff status but `on_leave`. Neither the register nor a correction can record a staff day
    as a holiday from the dashboard; the school calendar's holidays refuse marking instead.
- **A list's debounced URL write can undo a click made inside the debounce.** Typing in a
  `useDataGridUrlState` search box and clicking a row link before the debounce fires navigates,
  then the late `replaceState` writes the list's `?search=` URL and the router returns to the list
  (seen in e2e-live run 41476591369's trace). The live results journey now waits for the filter
  to land. The fix belongs in `useUrlParams`/`useDataGridUrlState`: drop a pending write once a
  navigation starts, or flush it on the link's click.
- **An `assigned` holder of `exams.result.approve` or `.publish` acts on the whole exam.** PR D
  resolves `:approve-results`, `:send-results-back`, `:publish-results` and `:publish-report-cards`
  through `scoped_exam`, which admits a caller who teaches _any_ section of the exam; the action
  then approves or publishes every section's rows. No default role grants a teacher those keys
  (only `principal`, `vice_principal` and `school_admin` hold them by default), so this is latent. A
  tenant that grants one to an `assigned` role needs a section-level gate first: approve and
  publish only the caller's sections' rows, or refuse a caller without `all` scope.
- **The examinations dashboard's PR C (marks) left these out:**
  - **A student whose campus differs from their section's campus.** The marks write gate and the
    grid's `writable` flag read the _section's_ campus; the per-student filter in `_entry_students`
    keeps `STUDENT_SCOPE`'s _student_ campus. A campus-scoped marker therefore sees a grid as
    writable and is refused that one student on submit, with the unknown-number wording. Resolving
    it needs a ruling on which campus is authoritative for marks (the section's, as `Marks`' read
    hook uses, or the student's); plan `2026-11-07-exams-dashboard-per-role-scope.md` §2.
  - **`class.name` in the marks-entry reminder carries "Class Section".** The reminder goes per
    section, so the variable is the class and section joined. A tenant override that words
    `class.name` as a whole class reads oddly; a separate `section.name` variable is the fix.
  - **`exams.marks.update` gates nothing.** It is registered for the roles that enter marks, but
    `:bulk-entry` writes a new row and an update alike under `exams.marks.create`, so no role is
    ever refused for want of it (the audit's suggestion in
    `07-quality/2026-09-module-audit-findings.md`, lesson L55). Either the update half of a
    submission checks it, which needs a ruling on what a teacher holding `.create` alone may do to
    a row they already saved, or the key is dropped from the registry, the seed and §4.
  - **`attendance.import`'s CSV allowlist rejects Windows' `application/vnd.ms-excel` type.** A
    browser on Windows with Excel installed commonly sends a `.csv` as `application/vnd.ms-excel`.
    `exams.marks-import` (PR C, which began enforcing its list on the direct upload) and
    `fees.settlement-file` accept it; `attendance.import` lists `text/csv` and `.xlsx` only, and
    is enforced only through `POST /files`, its own multipart import still skipping the check (the
    audit's attendance Minor). Widen it when that check is added.
- **The examinations dashboard's PR A (grading scales, exams, their subjects) left these out:**
  - **`Section`, `Class` and `AcademicSession` have no `assigned`-scope hooks.** An
    `assigned` teacher can read the exams they teach, but the reference lists a picker reads
    (`/classes`, `/sections`, `/academic-sessions`) define no `filter_assigned_to_user`, so for
    such a viewer they come back empty: the exams list's session filter is absent (the list
    then shows every exam they may see, unfiltered), and any future teacher-facing form with a
    class or section picker would offer nothing. The exam author roles are `all`-scoped, so
    PR A's writes are unaffected. The fix is a hook on each, resolving through the same
    teaching the exam hooks read (`examinations.models._assigned_teaching`'s shape), in
    school-organization rather than here.
    **More lists are empty at `assigned`** (checked 2026-12-26 against every list a `teacher` or
    `class_teacher` may read, 20 in all): campuses, departments, terms, subjects, houses,
    designations, the curriculum, teacher allocations, rooms, periods, substitutions, promotions,
    student transfers, announcements, and the library's titles, copies and categories. So the staff role screen does not suggest `assigned` for teachers
    (ADR-0061), and a teacher is given scope `all` unless the school chooses otherwise. Suggest it
    once these lists work at that scope; each needs either a hook or a stated rule that the list is
    school-wide reference data.
  - **No archive action, and nothing sets `ongoing`.** `ExamStatus` declares `ongoing` and
    `archived`, but no endpoint moves an exam into either: `scheduled` is set by publishing
    the schedule and `marks_entry` by the first mark. The stepper shows `ongoing` as skipped,
    and the delete refusal no longer tells the user to archive (examinations.md §20). An
    `:archive` colon-action (from `published`, audited, hiding the exam from the default list)
    is the missing piece; `ongoing` needs a decision on whether it is set by date or not at all.
  - **§6/§8's "clone an exam" is not built.** §6 lists cloning an exam from a previous term,
    and §8's exam-staff journey starts by cloning last year's.
    There is no endpoint (`:clone`, as `/class-subjects:clone` and `/academic-sessions:clone`
    have) and no screen action; an author re-creates the exam and its subjects by hand.
  - **Portal roles see a Reports tab that refuses them.** `student` and `guardian` hold
    `exams.result.view` and `exams.report-card.view` (§4). PR D's Reports section
    (`/exams/reports`) is keyed on `exams.result.view`, the key §4 gives it, so a portal user
    signed in to the dashboard sees the tab and gets a 403 from `ExamReportView`, which is
    staff-only. The attendance Leave tab is the precedent (above): the dashboard is a staff tool,
    and hiding portal users from staff screens is parent-portal's decision. A staff-only view key
    for the reports (or a staff gate on the section) is the fix if it should not wait for it.
- **The examinations dashboard's PR D (results, report cards, reports) left these out:**
  - **A viewer without `exams.exam.view` cannot run the per-exam reports.** `exams.result.view` opens
    the Reports section, but picking an exam reads `GET /exams` (`exams.exam.view`). Since ADR-0074
    no default role holds only the first, so this affects a school's own roles. The screen therefore offers a viewer without
    `exams.exam.view` question-bank usage alone, with a note, though `ExamReportView` would serve
    them the other five (L55). An exam-name source readable with `exams.result.view` (a slim
    `/exams` options read keyed on either key, or exam names in a results-side endpoint) would
    open those reports to such a role.
    The report catalog already does this with its own `exam` choices (reporting-analytics.md §20);
    the exams screen still needs it.
  - **The Reports section's exam picker lists the newest 100 exams.** It reads one page of
    `/exams` at the API's maximum page size, ordered by `-starts_on`
    (`features/exams/use-exam-options.ts`), as the exam form's grading-scale picker does. A school
    with more than 100 exams cannot pick an older one there; a link naming its id still runs it.
    A session filter on the picker, or a search-as-you-type picker, is the fix.
  - **The live lane does not sign in as a student or guardian to read published results.**
    `ResultViewSet` narrows a restricted principal to `published` rows, and the Django suite covers
    it (`test_processing.py`'s `test_a_student_sees_their_own_result_once_published` and its two
    neighbours); the e2e results specs stop at the staff side. Proving it live would enrol the one
    seeded student into a run-unique section per test, and parallel workers would race on that
    student's single active enrolment. A per-run student with its own login (one more login per
    worker, `AuthEndpointThrottle`) would close it, once parent-portal gives that student a screen
    to read results on.
  - **The portal's result read carries the staff stamps.** `ResultSerializer` serves the
    restricted principals too, so a student or guardian reading their published results receives
    `processed_by`, `processed_by_name`, `approved_by` and `approved_by_name`: the staff ids and
    names of whoever processed and approved them. The portal read should drop the four stamp fields
    (a portal serializer, or the restricted-principal branch of `ResultViewSet` picking one), with
    a test that a student's read carries none of them.
- **The examinations dashboard's PR E (question banks, paper assembly) left these out:**
  - **An assembled paper is not kept, and there is no past-papers list.** `:assemble-paper`
    renders the PDF into a file and records the use on each question's `usage_count`, but §15
    gives papers no table, so nothing lists a bank's earlier papers. The bank's page downloads
    the file once its job succeeds (the job is held by the page, so closing the dialog mid-job
    does not lose it; leaving the page does) and the dialog says to save it then; a lost
    download means assembling again (deterministic, so the same blueprint over an unchanged bank
    gives the same paper, with every question's `usage_count` raised a second time). A
    `question_papers` table
    (title, blueprint, file, who assembled it) with a list and its own `:download` is the fix.
  - **`:generate-questions` is not built.** §16 lists
    `POST /question-banks/{id}:generate-questions` (AI, job). It waited on `core/ai`, which has
    merged (#182), so it can be built now; neither the endpoint nor a Generate
    button exists. The rest of §7.2's gate is built and tested against drafts a client posts with
    `source: "ai_generated"`: the draft is saved unapproved whatever the body says, carries the
    "AI-generated" label (ai-governance.md §8) in the questions table before and after approval,
    and Approve (`exams.question.approve`) is offered on an unapproved draft only, behind a
    confirm showing the whole question, its choices, answer key, marks and topic, recording who
    approved it. `source` is fixed at create (a PATCH changing it is a 422), so the label cannot
    be removed.
  - **A failed paper job's error is flattened by a local helper.** `assemble_paper_task` stores
    an API error's own sentences (`_job_error` in `examinations/tasks.py`), the same idea as
    `academics.promotions.services.failure_message`; the other tasks in the module, and in
    `attendance`, `fees_finance`, `staff_management` and `student_management`, still store
    `str(exc)`. Hoisting one helper into `core/jobs` and using it in every task is the fix.
  - **A blueprint section cannot ask for a question type.** `PaperSectionSerializer` takes a
    title, difficulty, topic, count and marks each, and `select_paper_questions` draws from every
    type at that difficulty, so the dialog's sections offer no type either (a section of "two
    multiple-choice questions" is not expressible). A `question_type` on the section, filtered in
    both `assert_blueprint_is_satisfiable` and `select_paper_questions`, is the fix.
- **Phase 2 Tier 2 is complete: academics, timetable and attendance are full-stack, their
  dashboards shipped.**
- **Two dangling UUID columns became real foreign keys**:
  `student_attendance.leave_request_id` and
  `timetable.TeacherSubstitution.leave_request_id`, the latter carrying a comment
  since PR #36 saying it was waiting for exactly this. Both migrations drop and
  re-add rather than alter, which is safe on these two only: neither could ever
  be written, so every row held NULL by construction. Both say so in their own
  docstrings.

- **The school calendar now exists** (this PR). `attendance` §11 requires that
  marking be refused on a tenant-configured holiday or non-working day, and
  `entities/attendance.md` specifies `late_minutes` as computed from the tenant
  day window. **Neither existed anywhere in the backend** — a grep for
  `holiday`, `weekend`, `working_day` or `day_window` across `apps/api` returned
  one hit, a docstring in `school_organization/serializers.py` describing
  configuration nobody had built. `school-organization.md` §16 has declared
  `GET/PUT /api/v1/holiday-calendar` since Phase 1 and `urls.py` had no such
  route. It is built here rather than privately inside `attendance` because §5.8
  and §16 both assign it to school-organization, and because `examinations`
  (scheduling around holidays) and `hr-leave` (`days_count` net of holidays)
  need the same answers — a private copy would be duplicated twice more.
  Stored in `tenant_settings.academic` (`working_days` / `holidays` /
  `day_window`), not a new table: `entities/tenancy.md` lists no
  `holiday_calendar` entity. `apps/school_organization/calendar.py` is the
  single reader. **Two things it deliberately does not do:** §16's
  `campus_id`/`from`/`to` filters are absent, because the resource is a small
  singleton document rather than a paginated list; and the per-campus _working
  week_ override §5.8 anticipates is not implemented — `working_days()` takes a
  `campus_id` and ignores it, so callers do not change when it lands, and the
  per-campus half of the feature that _is_ built is holidays, which is the half
  attendance needs. `timetable.services._slot_weekday`'s "correct only while a
  tenant starts its week on Monday" note is now closable, but is left alone in
  this PR rather than changed in a module it does not otherwise touch.

- **RLS is now genuinely enforced in CI** — it was not before. `api.yml`
  connected as the postgres image's `POSTGRES_USER`, which is a **superuser**,
  and a superuser bypasses Row-Level Security even with `FORCE`. Every
  cross-tenant test in the suite was therefore passing on
  `TenantScopedManager` — the Python layer — alone, while
  [`07-quality/testing-strategy.md`](07-quality/testing-strategy.md) §1.4
  claimed the database mechanism was being exercised and `AGENTS.md`
  invariant 1 claimed the app role had neither `BYPASSRLS` nor table ownership.
  `tests/test_rls_coverage.py` did not catch it because it inspects the
  _catalogue_ (policy present, RLS enabled, FORCEd) rather than enforcement for
  the connecting role. Tests now connect as a `NOSUPERUSER NOBYPASSRLS`
  `schoolhub_app`, and `tests/test_rls_enforcement.py` asserts the outcome
  through the unfiltered `all_tenants` manager, so only the database can be
  what returns zero rows. Two conditions from
  `infra/postgres/init/02-app-role.sql` are still unmet in CI, both accepted
  and both unrelated to the RLS-bypass invariant itself: (1) the role owns the
  tables it migrated, because Django's test runner creates and migrates over the
  same connection it tests on — which is exactly what `FORCE ROW LEVEL SECURITY`
  covers, and is itself asserted; (2) the role holds `CREATEDB` and `CREATE` on
  schema `public` so it can self-provision the ephemeral test database, whereas
  production's `schoolhub_app` is `NOCREATEDB` with `USAGE` only. A future
  regression that grants CREATE privileges to the production role would not be
  caught by this CI role, since it already has them unconditionally.
- **No `node_modules` locally.** Nothing is installed, built, linted, or tested
  locally — CI is the source of truth.
- **Which modules have dashboard screens** is in [`project-status.md`](project-status.md).
  Attendance's screens followed its API as three dashboard PRs (register, Records and
  Settings; the corrections and leave queues; staff attendance, reports and the import),
  once the dashboard shell had settled. Examinations' are five PRs (plan
  `superpowers/plans/2026-11-01-examinations-dashboard.md`), built as a stack and merged on 2026-11-06: PR A
  #147 (grading scales, exams and their subjects), PR B #149 (the Schedule and Admit cards
  tabs), PR C #152 (the Marks tab), PR D #154 (Results, Report cards and the Reports section)
  and PR E #155 (question banks and paper assembly).
- **Tier 2's three modules are all in.** `apps/api/apps/` now also has
  `academics`, `timetable` and `attendance`, attendance with all three of its
  halves: marking, leave, and staff attendance with reports (see above).
- **`e2e`'s `live` project is opt-in only** — needs the real docker-compose
  stack, not part of the PR gate. Trigger it via `.github/workflows/e2e-live.yml`
  (`workflow_dispatch` or the nightly schedule).
- **No real tenant-CMS-content or dashboard-summary e2e coverage yet** — both
  depend on backend endpoints that don't exist (`/public/tenants/by-host`,
  `/reports/dashboard-summary`). The corresponding `live` specs pin today's
  real degraded behavior instead and say what to replace once each ships.
- **The School Settings 403 is fixed** (`2de5c3c`). It was real: `GET
/api/v1/school-settings` 403'd for every request because `SchoolSettingsView`
  was a plain `APIView` rather than a `TenantScopedViewSetMixin`-based viewset,
  so it never got `request.tenant` and `RequiresModuleFeature`'s own
  `if tenant is None: return False` denied it before the flag was ever checked.
  Mixing in `TenantScopedViewSetMixin` — purely for its `initial()` tenant
  binding, which runs after DRF authentication and inside the request
  transaction, unlike `TenantMiddleware` — resolved it.
  `e2e/tests/live/api/school-settings.spec.ts` now asserts the working
  patch→read journey rather than pinning the bug.
- **The finance report and student ledger 403 is fixed**, the same bug a second time:
  `FinanceReportView` (`/reports/finance-summary`, so all eight §13 reports and their
  exports) and `StudentLedgerView` (`/students/{id}/ledger`) were plain `APIView`s, so
  every bearer-token request got a 403. Both now mix in `TenantScopedViewSetMixin` (the dashboard reports PR shipped
  that change), and the token-only `JWTOnlyFinanceReportTests` pin them, and
  `test_module_gated_views_bind_the_tenant` (`tests/test_endpoint_contracts.py`) fails any
  module-gated view that does not bind the tenant, so a third one cannot ship.
- **A suspended or deleted school is refused under a bearer token, at sign-in and at
  refresh.** `TenantMiddleware` refused such a tenant only when it could see the user, which
  under JWT alone it never can, so a suspended school's staff could sign in, refresh for the
  refresh token's 30 days and be served by every `TenantScopedViewSetMixin` view. One rule,
  `core.tenancy.access.operational_tenant`, now decides it everywhere:
  - `TenantScopedViewSetMixin._resolve_tenant` raises `tenant_not_found` (404) and
    `tenant_suspended` (403), the codes the middleware sends, and logs the refusal as it does
    (`tests/test_tenant_binding.py`, token only);
  - `LoginSerializer` refuses sign-in, and simplejwt's `USER_AUTHENTICATION_RULE`
    (`user_may_authenticate`) refuses refresh, which now also clears the refresh cookie
    (`core/rbac/tests/test_auth_tenant_status.py`).

  Both codes are now in `packages/types/src/api.ts` and the dashboard's `errors` messages;
  they were emitted before but never listed. Still open:
  - `/auth/me` and `/auth/change-password` still answer an access token minted before the
    suspension, for at most its 15-minute lifetime; neither exposes tenant data.
  - The dashboard shows the new message only where a screen calls `resolveErrorMessage`
    directly; screens that branch on `isPermissionDenied` / `isNotFound` first (the student
    and staff directories, the exam and question-bank pages) show their generic text. Handle
    both codes once at app level (the query client's `onError` or the shell): a blocking
    screen with Sign out.
- **Live E2E specs that failed on CI.** The lane now brings the
  stack up and runs (ADR-0025, ADR-0026), and the timetable journeys pass. The first full runs
  also showed the rest of the lane had drifted while it could not run:
  - `dashboard-summary.spec.ts` asserted a "Today's schedule" list. The `scheduleLabel` message
    still exists, but nothing renders it: the rebuilt home (`032d8280`: now band, teaching
    load, places by class, quick actions) never reached `main`, whose `/dashboard` is the
    Metronic Demo1 layout with real widgets. **Fixed** by asserting the home that ships; run
    40757778787 confirmed it (the whole lane, 59 passed).
    Still open: re-landing the rebuild means restoring that commit's panels and the spec's
    old assertions; the `dashboard.nowBand`/`teacherLoad` messages are unused until then.
    The live spec proves the greeting, the staff grid and the four headline counts loaded;
    `TeamMeeting` and `EarningsChart` have no live assertion, because their error branch
    (`QueryErrorMessage`, a bare `<p>` with the API's message) has no role to assert absent
    and their loaded state has nothing seeded to look for. Giving the error branch a role, and
    the stat cards a labelled group instead of the spec's DOM-parent hop, closes both.
  - `academics-promotion-journey.spec.ts` (and the attendance register journey, the first time
    it ran) failed in the browser with "We could not reach the server": their writes send
    `Idempotency-Key`, which the API's CORS preflight did not allow (django-cors-headers'
    default list, no `CORS_ALLOW_HEADERS`), so the browser refused the request. The mocked lane
    never showed it because its router answers every preflight with the header allowed.
    **Fixed** by allowing the header in `config/settings/base.py`. Run 40132416580 confirmed
    it: the register journey passes, and the promotion journey now gets past prepare and
    approve but times out waiting for the batch to show "Executed" after `:execute`. e2e-live
    run 40454439946 showed why: the view sent the task inside the request's transaction, the
    worker looked the job up before it committed (`BackgroundJob.DoesNotExist`), and the job
    stayed queued. **Fixed** for the seven job endpoints that sent this way (promotion execute,
    the student, staff and attendance imports, the student and staff exports, ID cards) by
    `enqueue_job` in `core/jobs/services.py`, which sends the task in `transaction.on_commit`
    and marks the job failed if the broker refuses it. The next run (40659453170) then showed the
    journey's last failure: the e2e seed's `school_admin` lacked `platform.job.view`, so the
    screen's `GET /jobs/{id}` was a 403 and read as a failed job. **Fixed** in the seed.
  - Cross-origin responses don't expose `X-Request-ID` (no `CORS_EXPOSE_HEADERS`), so
    `ApiError.requestId` is always null in the dashboard. Nothing shows it today; exposing it
    is its own change with its own test.
  - `students-admission-enrollment.spec.ts` was already known broken (project-status). **Fixed**:
    it now drives the creation stepper and re-opens the student from the directory row. Run
    40757778787 confirmed it.
  - `attendance-leave.spec.ts` submitted leave as the owner, and the API (correctly, §11)
    accepts it only from the student or a guardian linked to a portal account
    (`assert_may_request_for_student`). **Fixed** with a seeded `guardian` identity
    (`e2e-guardian@schoolhub.test`) that each test links to its own run-unique students. Run
    40757778787 confirmed it.
    The attendance specs' missing guardian, the session-date overlaps and the weekend ("today is
    not a working day") were fixed with `createStudentReadyToEnrol`, per-worker date bands drawn
    once per process, and a seven-day working week in the e2e seed. There are four bands
    (`LIVE_WORKER_BANDS`): the live lane defaults to four workers locally and refuses a fifth,
    which would share a band. Still open: a worker restarted after a failed test redraws its
    start within its own band, so a retried test can meet its dead predecessor's windows. A
    per-run seed plus `TEST_WORKER_INDEX` (which grows on restarts) would close it.
- **`frontend.yml`'s Playwright browser cache never hits the right key.** Its version step
  runs `require('@playwright/test/package.json')` from the repo root, where the package (an
  `e2e` dependency, not hoisted) can't be found, so the key is always `playwright-Linux-`.
  `e2e-live` dropped its browser cache for this reason (ADR-0026). The PR gate's cache is left
  as is, since removing it changes the gate's timing, a decision of its own. Either resolve
  the version with `pnpm --filter @schoolhub/e2e exec node -p …` or drop the cache, as
  Playwright's CI docs advise.
- **`timetable`'s gaps are named, not hidden.** `POST
/timetables/{section_id}:generate-draft` is **not built**: it is AI-TTB-01,
  Phase 3 work that has to go through the `core/ai` gateway (AGENTS.md hard
  rule 6), and that package does not exist — a 202 pointing at a job nothing
  runs would be worse than the omission. Also absent, each lacking a §16
  endpoint to hang it on: §13's five reports, §6's copy-from-previous-session
  and bulk-clear, and PDF/Excel/iCal export (substitute ranking has its own entry) —
  `timetable.timetable.export` is registered as §4 declares it but no route
  exercises it, the same deliberate shape as `staff.performance-review.*`.
  Two of §12's five notification triggers are deferred to the communication
  module, which owns the recipient rules for resolving a whole section's
  families. `services._slot_weekday` is correct only while a tenant starts its
  week on Monday; the real conversion belongs with the tenant week-start
  setting, which does not exist yet.
- **The week grid's drag-and-drop moves pure drafts only, into empty cells.** A published
  cell, or a draft that replaces one, has no handle: moving it would leave the published class
  showing at the source, because a published cell can't be cleared (the entry below). A drop
  onto an occupied cell is refused rather than swapped. Both wait for a decision on removing
  published cells.
- **A period edit can strand timetable cells.** Editing a period to a break, or dropping a
  weekday from it, is not checked against the cells that use it (`periods/services.py` guards
  only overlap and removal). Those cells then raise hard `period_is_break` /
  `period_not_on_weekday` findings and block publish; the week grid still shows them, with
  Discard on a draft, but a _published_ cell in that state can't be cleared (the entry below). It also blocks its
  teacher's exit: restore the period, publish the cell with another teacher or none, then edit
  the period again.
  A guard on the period edit, like the delete guard, is the fix.
- **The write-fallback contract test doesn't see a write mapped to a read key by name.**
  `WritePermissionContractTests` skips any action that is explicitly in `required_permission_map`,
  so a write mapped to a plain `.view` string (how #123's `cancel` first shipped) still passes.
  Some read-only POSTs do map to `.view` on purpose (`preview`, `validate`, `download`); the
  check needs a named allowlist of them before it can flag the rest. `AnyOf` members are
  already checked (ADR-0027).
- **Cover screen and service cleanup the #123 review left.** Redundant `_staff_away_on` queries
  when one proposal runs several checks, three near-identical notification helpers
  (`_notify_decision`, `_notify_cancelled` and the assignment one), duplicated table markup between
  the queue and My timetable, `today` captured once in the substitutions table so it goes stale
  past midnight, and the propose fields' repeated placeholder ternaries. None changes behaviour.
- **My timetable and the family's timetable start from Monday to Friday.** A Sunday to Thursday school sees
  a Friday column marked "Free" there. Families may not read the school calendar, so `/timetables/my`
  must send the working days.
- **`Period.weekdays`' help text still says null means the working days.** It means every day. Correct it in
  the next timetable migration, since changing the text needs one.
- **The grid shows no weekly-target indicator.** `weekly_periods` on the curriculum and on an
  allocation is not checked by the conflict engine, and the grid doesn't count placed periods
  against it either; a "Mathematics 4 of 5" strip is a client-side follow-up.
- **A published timetable cell cannot be removed.** `:publish` now supersedes
  cell by cell — a live row is end-dated only where a draft exists to replace
  it. Before, it end-dated every live row in the section, and since the builder
  drafts one row per edited cell rather than a whole week, editing Monday's
  first period retired Tuesday through Friday and students opened a nearly empty
  timetable. §5.7 and §7.1 describe a whole-grid "version n+1" that would have
  made the old behavior correct, but nothing materialises that full draft grid,
  so the doc and the code disagreed and the code lost data. The cost of the fix
  is that **removal now has no way to be expressed**: it was only ever "the next
  version omits this cell", and publish is incremental, so an omission means
  "leave it alone". `DELETE /timetable-slots/{id}` refuses a published row (§5.7 — a live
  cell is edited by drafting over it), and §16 declares nothing else. Closing
  this needs a decision about what removing a live cell means — a tombstone
  draft, an explicit whole-grid publish mode, or a `:clear-cell` action — not a
  filter change. No deletion flow was invented in the meantime.
- **`SubstitutionStatus.completed` is reserved and unreachable.** It is in the
  locked entity map's enum, but nothing in `timetable` knows a covered period
  actually ran, so it waits on a signal from attendance. (`cancelled` is now
  `:cancel`'s, timetable dashboard PR C, which added the endpoint to §16 and its
  notification to §12; `models.py` carries the same note beside the enum.)
- **Cover has no "uncovered periods today" view and no self-approval guard.**
  The substitutions queue lists cover that exists; a view of the day's periods
  whose teacher is away with nobody covering would need a read joining the
  absence feed to the published grid. And an approver who also proposed cover
  may approve their own proposal: §4 doesn't forbid it, and leave's
  self-approval refusal (`attendance.md`) is the model if a school wants one.
- **Proposing cover isn't campus-scoped for the slot.** `POST /teacher-substitutions`
  resolves `timetable_slot_id` through the tenant-scoped manager, not the caller's campus
  scope, so a campus-scoped proposer could post another campus's slot (with that campus's
  teacher, which the campus check then allows). `candidates` already 404s such a slot; the
  create serializer's slot field needs the same `scope_queryset`. It predates the
  dashboard, which only offers the caller's own slots.
- **Substitute candidates are unranked.** `GET /teacher-substitutions/candidates`
  returns everyone free, by name. §6's ranking (subject qualification,
  familiarity with the class, the day's free periods, weekly cover load) and
  AI-TTB-03 on top of it are a spec gap: neither has an inputs-and-weights
  definition to build against, and the staff qualifications they need are not
  modelled.
- **`/timetables/my`'s `meta` is described, not typed.** Its `audience`,
  `academic_session_id` and `date` are in the endpoint's description only, the
  same as every other endpoint's envelope `meta` in this schema; the dashboard
  reads only `data`.
- **`teacher_substitutions.room_id` was added to the locked entity map.**
  `timetable.md` §6 and §15 both promise "ad-hoc room change supported on the
  substitution" while `entities/academics.md`'s column list omitted the column.
  The column and its clash guard shipped and the entity doc now agrees — an
  override that could double-book a room would have been the one booking path
  nothing checked. **`period_id` joined it** for a different reason: §11's two
  occupancy rules are per period on a date, the service checked them with an
  unlocked `.exists()`, and a unique index cannot reach through
  `timetable_slot` to get the period — so the column carries a copy and
  `subs_substitute_one_per_period` / `subs_room_one_per_period` are what hold
  when two proposals race. The copy is safe because neither end moves: a
  substitution's slot is fixed at creation and a published slot is immutable in
  place. The other half of each rule — the substitute's own published class,
  a published slot already in the room — crosses tables and stays service-only.
- **Feature-flag enforcement and per-tenant number counters now exist**
  (`core.tenancy.features`, `core.tenancy.sequences`, PR 1) — built as
  `student-management` foundation, reusable by every later module.
- **`core.files` now exists** (PR 2): the two-step presigned-upload flow
  (`POST /files` → `:confirm` → `:download`), backed by MinIO locally/in CI's
  `NullPresigner`, plus a direct `create_ready_file()`/`Presigner.put()` path
  (PR 4) for server-generated content (exports, ID-card PDFs) that has no
  client upload to wait for. **AV scanning is not implemented** —
  `FileStatus.QUARANTINED` is unreachable; a documented gap against
  `api-architecture.md` §11, not an oversight.
- **No unlink for a student-guardian link, no edit/delete for an emergency contact.**
  `StudentGuardianLinkViewSet` and `EmergencyContactLinkViewSet` (`apps/api/apps/student_management/views.py`)
  are both list+create only — confirmed by reading the real viewset classes, not assumed. The
  students Phase 2 dashboard work (`docs/superpowers/plans/2026-10-03-students-phase2-relations.md`)
  states this plainly in its UI copy rather than inventing a workaround. Adding these endpoints
  is a real, separate backend decision (what happens to history/audit on an unlink; whether an
  emergency contact edit needs its own permission key) — not a UI gap to quietly patch over.
- **Staff's photo-upload field is still its own inline copy.** `students-dashboard-phase2`
  extracted `PhotoUploadField` (`apps/dashboard/src/components/photo-upload-field.tsx`, a neutral
  location with a generic `uploadPurpose: string` prop) on its third near-identical copy — students'
  original, and this phase's new guardian form. `apps/dashboard/src/features/staff/staff-form-dialog.tsx`
  still has its own copy of the same presigned-upload-then-preview flow, left unmigrated
  in this PR since staff is outside this phase's scope. Migrating it is a small, mechanical
  swap — pass `uploadPurpose="staff.photo"` and staff's own saved-photo fields — next time staff's
  form is touched.
- **Two pre-existing double-submit-guard copies weren't migrated onto the new shared
  `useSubmitGuard` hook.** `apps/dashboard/src/hooks/use-submit-guard.ts` (Task 5, Part C)
  extracts the `isSubmittingRef` pattern Phase 1's commit `e5326cd` introduced, used by this
  phase's own four new forms. `apps/dashboard/src/features/students/student-form-dialog.tsx` and
  `apps/dashboard/src/features/students/withdraw-student-dialog.tsx` still carry their own
  original inline copies of the same guard — left alone in this PR since neither file otherwise
  needs a change here, and touching them widens this PR's diff for no behavior change. Migrate
  both onto `useSubmitGuard` next time either file is touched for an unrelated reason.
- **Inline display links for files** (PR #76): `core.files.serializers.SignedFileURLField`
  turns any `File` foreign key into a read-only signed GET link (`get_display_url()`), valid
  `FILE_DISPLAY_URL_TTL_SECONDS` (default 1 h) and `null` unless the file is `ready` and not
  soft-deleted. `StaffSerializer.photo_url` uses it, and the dashboard's staff directory and
  edit dialog render it over an initials fallback. `StudentSerializer.photo_url` now uses it
  too (`students-dashboard-phase1` Task 1), with the same `select_related("photo_file")` and
  an ownership guard on `photo_file_id` mirroring `staff/serializers.py`; the student
  directory/form/detail sheet render it over an initials fallback. `GuardianSerializer.photo_url`
  now does the same (`students-dashboard-phase2` Task 1). The signer is now one shared SigV4
  instance per process (`get_presigner()`), signing for `S3_PUBLIC_ENDPOINT_URL`.
  - **`photo_url`'s purpose gate doesn't reach staff.** `StudentSerializer.photo_url` was
    converted from `SignedFileURLField` to a `SerializerMethodField` that refuses to sign a
    link unless `photo_file.purpose == "student.photo"` (`students-dashboard-phase1` fix
    wave) — `validate_photo_file_id`'s ownership guard only stops a _new_ mismatched file
    from being attached by PATCH; it does nothing for a `photo_file` that reached the column
    some other way (a row seeded before the guard existed, a future bulk-import path that
    bypasses the serializer). `GuardianSerializer.photo_url` (Task 1) now carries the identical
    `SerializerMethodField` purpose check as the student one. `StaffSerializer.photo_url` is
    the one remaining holdout still on the plain `SignedFileURLField` with no purpose check.
    Fixing staff needs the identical `SerializerMethodField` conversion in `staff/serializers.py`,
    its own purpose constant, and a migration note for any existing `staff.photo_file` rows
    whose purpose predates the check.
- `medical_notes` field-level restriction and the `filter_assigned_to_user`
  fail-closed default (no `staff` table to join against yet) both ship in
  PR 1, ahead of the features that will exercise them. The student<->guardian
  link has no destroy endpoint by design (see the module doc) — the
  dashboard has no "unlink" UI to match.
- **`examinations` has started, and its §4 table was missing five keys.** §3 says
  a `student`/`guardian` "views admit cards, exam schedules, published results,
  and report cards" and §12 notifies both about a published schedule and an
  issued admit card — but §4 declared no `view` key for either resource, so the
  capability was documented and unreachable. The same held for reading a grading
  scale (§5.5 computes every grade from one), reading a question bank (§13
  reports on bank usage), and _running_ result processing (§3 gives `exam_staff`
  the job; §4 listed only approve/publish/view/export). All five are registered
  and §4 now carries the rows — the same correction
  `attendance.student-attendance.import` needed, and the narrow case where
  editing the spec is right, because the doc already named each capability.
  **No RBAC registry change:** result processing takes the standard `create`
  verb rather than a new `process` one, since processing is precisely what
  creates `results` rows.
- **PR #54's review found two silent failures, and the shape they share is
  worth carrying.** Neither raised an error; both just quietly returned less
  than they should have. (1) `Question` had no `filter_assigned_to_user` while
  its sibling `QuestionBank` did, and `scope_queryset` falls through to
  `.none()` for an `assigned`-scoped principal on a model with no hook — so a
  teacher who could see their own bank got an **empty list** of the questions
  in it, including on the `:approve` route that stands between an AI draft and
  a student. **Any new model reachable by an `assigned`-scoped role needs the
  hook, and the test has to exercise the _nested_ routes, not just the parent's
  list** — that omission is exactly why this survived review twice.
  (2) Paper assembly checked satisfiability synchronously and then selected
  asynchronously with no lock, silently slicing `[:count]` — producing a short
  exam paper with the job marked succeeded. Now locked, and a shortfall fails
  the job. **The generalisation: a check in the request and the work in a job
  are two different moments, and only the one holding the lock is a guarantee.**
- **PR #53's review found the result lifecycle taking no row locks**, and the
  finding's sharpest part was that the module was inconsistent with itself:
  `set_default_scale` and `bulk_enter_marks` took `select_for_update()` while
  `approve`/`send-back`/`publish` did not. Two near-simultaneous approvals both
  passed the status check and each `bulk_update`, so the loser's commit
  overwrote `approved_by`/`approved_at` — corrupting the audit trail the
  segregation-of-duties rule exists to protect. **The generalisation: any
  read-status-then-write-status action needs a lock, and a module that locks in
  some places and not others is telling you where to look.** Fixed with a shared
  `lock_exam` on the row all the actions have in common, plus returning the
  moved ids _from under the lock_ rather than pre-collecting them in the view —
  which was the same race producing a duplicate guardian notification.
- **`examinations` is backend-complete: all 11 tables, all §4 keys, all six §12
  notifications, every one with a caller.** The last PR added §13's five reports
  behind one `kind`-parameterised endpoint with a 202 export lane, question
  banks, and paper assembly.
- **§7.2's AI approval gate is asymmetric, and that asymmetry is the reusable
  part.** A question a teacher wrote is approved by authorship — asking them to
  approve their own would be friction with no safeguard. An `ai_generated`
  question arrives `is_approved=False` whatever the client sent, and needs a
  _named_ human; the CHECK enforcing attribution is scoped to `ai_generated`,
  because demanding an approver on a manual question would block ordinary
  creation. `is_approved` is read-only on the serializer **and** forced in
  `create`. **Every later module that takes AI output should copy this shape**:
  the flag defaults to "no approval needed", the AI path overrides it, and the
  constraint demands a signature only where a signature means something.
  `marks` deliberately has _no_ `source` column for the same reason — AI-EXM-02
  suggests to a teacher, and the confirmed value is a person's.
- **Paper assembly is deterministic rather than random**, ordered by
  `usage_count` then creation. That buys two things at once: reuse spreads
  across a bank, and re-running a blueprint over an unchanged bank produces the
  same paper — so a teacher who regenerates after fixing a typo does not get a
  different exam. Randomness would have looked more natural and been worse.
- **`examinations` now has two functions answering "what marks are missing", and
  they disagree on purpose.** §6's dashboard (`marks_entry_progress`) computes
  an _expected_ roll from enrolments, so a subject nobody has started shows as
  outstanding. §13's report (`reports.marks_entry_status`) counts what exists,
  so it exports over one queryset alongside the other reports. The dashboard is
  for chasing; the report is a record of what was entered. Both docstrings say
  which is which, because the alternative is someone "fixing" the discrepancy.
- **`examinations`' result cycle settled four rulings a school will argue
  about**, each tested rather than left to emerge. An **absent** student is
  `outcome=absent`, not a zero — a zero ranks them last and drags the section's
  pass rate down, presenting a data error as a child's result. An **exempt**
  subject shrinks the denominator, while an **absent** subject keeps its
  maximum, because the paper was set and not sat. **Ties share a rank** (two
  students on 91% are both second), since breaking a tie by name or id invents a
  difference the marks do not support. And **subject weightage scales both sides
  of the fraction**, which is what keeps a percentage a percentage.
- **`:send-results-back` is built although §16 does not list it.** §7.1's
  flowchart has the "changes requested" edge explicitly, and without an endpoint
  a data-entry error found at approval has no route back — someone reaches for a
  database edit. It is also what lets the marks and recompute gates be strict:
  there is a sanctioned way out of `approved`. **The generalisation: a spec's
  workflow diagram can imply an endpoint its API section forgot, and building it
  is right where the alternative is an unrecorded manual fix.**
- **`core.rbac.permissions.is_restricted_principal` is now public**, extracted
  from `DenyRestrictedPrincipals` so a _queryset_ can ask what the permission
  class asks. `examinations` needs it because §5.6 releases a result in two
  steps: record scope decides _whose_ result a caller may see, and this decides
  whether they may see an unpublished one. Those are different narrowings, and
  only the first belongs in a model's record-scope hook — putting a publishing
  rule in `filter_owned_by_user` would hide it where nobody looks.
- **`examinations` has two write paths for marks that behave oppositely, and
  the difference is the design.** `:bulk-entry` rejects the whole grid on one
  bad cell and reports each through `error.meta.rows`; the sheet import commits
  row by row and returns a per-row error report. A grid is one act of judgement
  over one class, so a teacher who believes they saved forty marks and saved
  thirty-nine is worse off than one told which cell is wrong. An import is a
  file a school is migrating, and §6 asks to "re-import failed rows only",
  which a whole-file rejection cannot serve. **The generalisation: partial
  commit is right for a migration and wrong for a judgement.**
- **Unlike `attendance`'s import, examinations' applies the same rules as its
  grid** — window, lock, maximum. Worth recording because the two importers sit
  in adjacent modules and a reader who has met one will expect the other's
  exemptions. Attendance's rows are historical _by construction_, so its
  calendar and lock gates would reject the whole file; examinations' rows are
  this exam's marks arriving by a different door.
- **PR #51's review found the #42 privilege-escalation class again, in the
  module whose own docstring warns about it.** `:publish-schedule` was missing
  from `ExamScheduleViewSet.required_permission_map`, so it inherited
  `required_permission` — the bare _view_ key every portal user holds — and
  from `STAFF_ONLY_ACTIONS`, so `DenyRestrictedPrincipals` never applied. A
  guardian could have published any exam's timetable for the tenant.
  **The lesson is structural, not a reminder to be careful:** naming the write
  actions means the list has to be updated whenever one is added, and
  forgetting is silent. Both portal-readable viewsets in `examinations` now name
  their **readable** actions instead (`PORTAL_READABLE_ACTIONS = {"list",
"retrieve"}`) and everything else is staff-only by default — so a new action
  fails safe, and forgetting to add a read is a 403 someone reports the same
  day. Any later module granting a restricted principal a read on a table staff
  also write — parent-portal is built entirely on that shape — should invert the
  set the same way.
- **Two real bugs in that clash engine, both found in review, both of the kind
  tests pass over.** `_pairs_by_key` guarded `if group is not None`, but the
  detectors return a _tuple_ (`(room_id, exam_date)`) that is never itself
  None — so unroomed sittings grouped under `(None, date)` and every pair of
  them was a hard room clash, making publish unreachable while a school was
  still assigning halls. And pairs were formed across the whole merged scope,
  so a clash purely between two _other_ exams blocked this exam's publish. Both
  now have a control test beside the regression, because each fix could
  otherwise be "fixed" by disabling the detector.
- **`examinations` needed its own clash engine, and that is not duplication for
  its own sake.** `timetable/conflicts.py` is keyed on `(day_of_week,
period_id)` — a cell in a weekly grid whose times come from the period it
  names — so a clash there is an equality test on a key tuple. An exam sitting
  is a wall-clock interval on a calendar date, so a clash is an _overlap_ test
  and two sittings can conflict without sharing any key. Every detector in that
  file reads `TimetableSlot` attributes, and its own header records that its
  duplication with the database constraints is load-bearing. What
  `apps/examinations/conflicts.py` copies is the **pattern** — a frozen
  `Conflict` naming every row involved, one prefetching `collect_scope`, pure
  detectors with no query inside any of them, hard findings blocking publish
  while soft ones only warn — asserted with `assertNumQueries` so a later
  refactor that reintroduces an N+1 fails rather than merely slows. **The
  generalisation for the next module: copy the shape, not the code, when the
  row shape differs.**
- **Two rulings inside that engine are worth carrying forward.** Overlap is
  half-open (`a.start < b.end and b.start < a.end`), because back-to-back
  sittings are the normal shape of an exam day and the closed reading reports a
  false conflict on every one of them. And a sitting on a holiday is a **hard**
  finding rather than a soft one: the alternative is a hall of students arriving
  at a locked school, and a school that genuinely opens for an exam edits its
  working week — which is a real change rather than an override. It reads the
  same `school_organization.calendar` `attendance` refuses to mark against.
- **`exam_schedules.status = cancelled` is a status, not a soft delete**, and
  the reason generalises: a cancelled sitting stays visible to a student who
  already saw it, _and_ is excluded from every clash check and both occupancy
  constraints, because a room freed by a cancellation is free. A `deleted_at`
  would have given the second property and lost the first.
- **The admit-card batch is idempotent and creates rows synchronously.** §8's
  journey is "issues admit cards in one batch", which in practice means pressing
  the button again after the roll changes — so a re-run tops up and reports both
  counts rather than colliding on the unique index. Only the PDFs are deferred
  to a job, which renders whatever has no `file_id`; that is what makes a
  partial failure fixable by re-running rather than by unpicking half a batch.
  **A revoked card is never reinstated by a top-up run** — revocation is a
  decision someone made, and silently undoing it would reverse that decision
  without anyone asking.
- **The grading scale is the one rule in `examinations` a constraint cannot
  hold.** §11 wants bands "contiguous, non-overlapping, and fully covering
  0–100%", which is a statement about a _set_ of rows: a band is only wrong
  relative to its neighbours. No CHECK can see a sibling row, and enforcing
  coverage per row would make a scale impossible to _build_ — the first band
  inserted would violate it. So the database holds each band's own range and
  label uniqueness, and `grading.assert_scale_is_complete` holds the rest,
  called **when an exam attaches a scale** rather than on every band write. That
  placement is the point: an admin fixes it on a form instead of discovering it
  as a failed result-processing job over a whole school's marks. The errors name
  the exact gap or overlap, because "bands are invalid" leaves someone hunting a
  0.01 seam by eye across fifteen rows.
- **`core.documents` and `core.exports` now exist** — extracted when
  `examinations` became the third module needing a PDF. Three modules were
  hand-rolling WeasyPrint (`student_management`'s ID cards, `attendance`'s
  report exports, and examinations' admit cards / report cards / papers), and
  the interesting part was not the duplication: **two of the three escaped their
  inputs and one did not.** The ID-card renderer f-string'd student names
  straight into its template, so a pupil recorded as `O'Brien & Sons` produced a
  broken card and one whose surname contained a tag rewrote the layout. That is
  fixed as part of the move. `core.documents.html` is escape-by-default and has
  **no `raw()` helper** — a caller needing markup composes it from escaped
  parts, which puts the escaping in the diff rather than absent from it.
  `core.documents.render_pdf` is now the single WeasyPrint call site on the
  platform, which matters because WeasyPrint's system libraries were once
  installed only in `api.yml`'s `test` job (the API image now carries them too,
  via `WEASYPRINT_LIBS` in `apps/api/Dockerfile`): one place has to remember that
  the import must stay inside the function, instead of four. `core.exports.tabular` is
  `apps/attendance/exports.py` moved unchanged — it was always generic over
  `list[dict]`, which is exactly what let it move.
- **`core.idempotency` now exists** (PR 3): stores a colon-action's response
  per `(tenant, key, endpoint)` and replays it on a repeat `Idempotency-Key`
  within 24h. Expired rows are pruned hourly by
  `core.idempotency.tasks.prune_idempotency_records` (PR 0).
- **The idempotency fingerprint ignores the URL and record id.** `core.idempotency`
  fingerprints the request body only, so a reused `Idempotency-Key` with the same
  body against a _different_ record, on an endpoint whose caller-chosen `endpoint`
  string carries no record id (e.g. `students:enroll`), replays the first record's
  response instead of acting on the second. Follow-up: include the resolved path
  or record id in the fingerprint, or in the `endpoint` string.
- **Withdrawal is a single audited action**, not initiate/approve — no
  `student_withdrawals` entity exists. The library and finance register
  clearance checks. Finance counts invoices only, so a pending fine or charge not invoiced yet does not
  block. Transfer out runs no check at all (student-management.md §7.2).
  Transport needs none: leaving ends the ride (student-management.md §7.2).
  `student-transfers`' `:cancel` action and the `incoming` transfer type's
  execution workflow are both undefined — documented gaps, not oversights.
- **`core.jobs` and `core.tenancy.tasks.TenantAwareTask` now exist** (PR 4):
  `BackgroundJob` + `GET /api/v1/jobs/{id}` (restricted to jobs the caller
  themselves created), and the tenant-binding Celery base class every async
  task builds on. `POST /student-imports` (CSV/.xlsx, exact template headers
  — no column-mapping UI), `POST /student-exports` (not record-scope
  narrowed — export is admin-only in practice), and
  `POST /id-cards:generate` (QR code only, no barcode, no verification
  endpoint yet) are the three jobs built on it. WeasyPrint needs system
  libraries (`.github/workflows/api.yml`'s `test` job only — every
  WeasyPrint import elsewhere is lazy). A real bug was found and fixed along
  the way: `core.api.renderers.EnvelopeJSONRenderer` silently skipped the
  `{"data": ...}` wrap for any response serializing a field literally named
  `error` or `data` (matched on key presence, not the value's shape) —
  `BackgroundJob.error` tripped it on every successful `GET /jobs/{id}`.
- **`student-management` full-stack is now complete** (PRs 1-4) — this was
  the whole of Phase 2 Tier 1's first module.
- **`staff-management` full-stack is now complete** (PR #30) — Tier 1's
  second and final module, closing out "People". `staff`, `designations`,
  `staff_qualifications`, `staff_documents` (module doc §15's owned entities);
  onboarding link (`:invite`), exit with clearance checks (`:exit`),
  qualification/document verification, bulk import/export. Deliberately
  deferred: **performance reviews** — `staff_performance_reviews` is a §19
  _recommendation_, absent from the locked entity map in
  `05-database/entities/people.md`; its four permission keys
  (`staff.performance-review.*`) are registered so the registry↔seeded-rows
  contract test stays pinned to the full module doc, but no model or endpoint
  ships. `TenantSettings` gained an `hr` JSON column (`employee_number_pattern`,
  `staff_document_types`) — a dedicated namespace next to `academic`/`branding`/
  `features`, since HR/leave and payroll (Tier 3/6) will need one too.
  **`:invite` now emits a `staff.invited` notification, in-app only** (PR 0):
  `core.notifications` exists, but the account is still created inactive with
  an unusable password because no set-password/SSO onboarding flow exists, so
  an _email_ saying "your account is ready" would be untrue. The remaining gap
  is the onboarding flow, not the notification layer — adding
  `NotificationChannel.EMAIL` to the trigger is a one-line change once it
  lands. Documented in the same style as `core.files.File.av_scanned_at`.
  (Since closed by [ADR-0033](decisions/0033-account-invitations-and-auth-email.md):
  `:invite` emails a single-use set-password link through `core/rbac/auth_emails.py`, not
  `notify()`, and the in-app `staff.invited` notification stays.)
  Two pre-existing gaps this module unblocks were also closed in the same PR:
  `Student.filter_assigned_to_user` now does the real
  `enrollments→section.class_teacher_staff_id→staff.user_id` join instead of
  `none()`, and `school_organization`'s three dangling `*_staff_id` columns
  (`campuses`/`departments.head_staff_id`, `sections.class_teacher_staff_id`,
  `houses.house_master_staff_id`) now validate tenant ownership via
  `staff_management.services.resolve_tenant_staff_id`, closing the same class
  of cross-tenant leak PR #25's review found in `student_management.user_id`.
  `core.rbac.permissions.DenyRestrictedPrincipals` (previously dead code, zero
  call sites) gets its first real use here on every staff endpoint.
- **The guardian record-scope gap is closed** (PR 0). `scope_queryset` used to
  filter `RecordScope.OWN` as `own_field == user.pk` and nothing else, so a
  guardian's portal account matched no student row at all — "a guardian can see
  only their own child's record" was not enforced, it simply returned nothing
  while looking like it worked. `own` now delegates to a `filter_owned_by_user`
  model hook the way `assigned` already delegates to `filter_assigned_to_user`;
  `Student`'s implementation unions the student's own row with the children
  they hold a live, portal-enabled `student_guardians` link to. Every Tier 2+
  module that grants a guardian an `own`-scoped view key depends on this, and
  parent-portal (Tier 4) is built entirely on it.
- **The api-client refresh conflation is fixed** (PR 0). Three layers collapsed
  "the refresh token is invalid" into the same result as "the refresh call
  failed for an unrelated reason": `token-store.ts`'s `refreshAccessToken()`
  (any non-2xx returned `null`), `client.ts`'s `refreshOnce()` (a bare `catch`
  swallowing every throw), and the dashboard's own `.catch(() => null)` in
  `refreshViaProxy` — so a `429` from `AuthEndpointThrottle`, a `5xx`, or an
  offline moment cleared a still-valid session and bounced the user to
  `/login`. The two outcomes are now distinct: `null` means the session is
  over, a thrown `ApiError` means the refresh could not be determined and the
  session survives. `ApiError.isTransient` names the distinction once, and
  `restoreSession`/`useSession` retry on it.
- **Staff file uploads were dead and are now fixed** (PR 0) — a bug nothing had
  flagged. `staff_management.services` called `assert_file_usable` with
  `staff.photo`, `staff.qualification` and `staff.document`, but
  `settings.FILE_UPLOAD_RULES` only ever listed the student/guardian purposes,
  so `POST /api/v1/files` answered 422 ("Unknown upload purpose") for every
  staff photo, qualification certificate and staff document since PR #30 — the
  dashboard tabs existed and could not upload anything. Fixed structurally
  rather than by lengthening the dict: upload purposes now live in a registry
  (`core/files/purposes.py`) that each module populates from its own
  `uploads.py`, exactly as it declares permission keys and feature flags, and
  services reference the registered spec's `key` instead of retyping the string.
  `settings.FILE_UPLOAD_RULES` is gone.
- **Celery beat now has a schedule** (PR 0). The `celery-beat` service has
  shipped in compose and Terraform since the infra PR but no
  `CELERY_BEAT_SCHEDULE` was ever declared, so it started up and ran nothing.
  Two prunes are wired (`core.idempotency`, `core.jobs`), both sweeping tenant
  by tenant via `core.tenancy.maintenance.for_each_tenant` — an unbound
  cross-tenant delete does not raise under RLS, it silently matches zero rows,
  which is why the sweep shape matters. A static dict, not `django-celery-beat`,
  also for the schedules a school edits: `report_schedules` rows, which a static
  15-minute sweep reads (ADR-0053).
- **RLS is exercised in CI now** (found in PR 0, fixed in PR #34 — see
  "Deliberately NOT done" above for the full account). CI creates a
  `NOSUPERUSER NOCREATEROLE NOBYPASSRLS` `schoolhub_app` role and connects as
  it, and `apps/api/tests/test_rls_enforcement.py` asserts both that the
  connecting role cannot bypass and that the policy actually hides rows.
  **The parity is on RLS enforcement only, not on the role generally** — the
  workflow's own comment says so and this doc should too. CI's role still holds
  `CREATEDB`, and it owns the tables it creates, because one role both creates
  the test database and runs against it. Production splits that across
  `schoolhub_migrator` (owns everything) and `schoolhub_app` (owns nothing,
  `NOCREATEDB`, `USAGE` only on schema public). `FORCE ROW LEVEL SECURITY` is
  what makes the ownership difference stop mattering for isolation — an owner
  would otherwise bypass its own policies — which is why the enforcement claim
  holds while the general parity claim does not.
  `core/tenancy/tests/test_maintenance.py` asserts the unbound case through
  `all_tenants` — the assertion it had been carrying as a code comment because
  a superuser connection could not have demonstrated it.
- **Campus record scope was a 500 on every tenant-wide table.**
  `TenantScopedViewSetMixin` defaults `scope_campus_field` to `"campus_id"`, and
  seven viewsets serve tables that have no such column — `/classes`,
  `/subjects`, `/houses`, `/academic-sessions`, `/terms`, `/designations` and
  `/campuses` itself. `scope_queryset` filtered on the missing column and raised
  `FieldError`. Nothing caught it because it needs a campus-scoped caller _with_
  a campus reference, and every test in the suite used an `all`-scoped user,
  which returns before the campus branch is reached. `scope_campus_field = None`
  is now the explicit opt-out meaning "this table has no campus dimension", and
  such a scope passes through rather than narrowing to nothing — a campus admin
  who cannot see "Grade 6" cannot create a section in it. `/campuses` scopes on
  its own `id` instead. `tests/test_endpoint_contracts.py` walks the URL conf and
  fails on any viewset whose scope field does not resolve, so the next
  tenant-wide table is enrolled without anyone remembering to.
  **A second, quieter half followed**: `departments.campus_id` and
  `class_subjects.campus_id` are nullable and mean "every campus", and
  `IN (...)` drops NULL — so a campus-scoped principal lost exactly the shared
  rows that applied to them, with no error to report it.
  `scope_campus_allows_null` is the shared opt-in for both, and the tests assert
  the row is visible rather than that the query merely does not crash — the
  distinction the first round missed, since `.none()` is also a 200. Asking for
  it _and_ a `filter_by_campus` hook now raises: the hook owns the whole campus
  predicate, so the widening would have been silently dropped, which is the same
  short-list-and-no-error failure again one level up.
  `periods` is the third table with this shape and is **not** converted here —
  it lives on the unmerged `feat/timetable` branch, where `PeriodViewSet` still
  carries a bespoke `get_queryset` union. Moving it onto the shared flag is that
  branch's job once this lands.
- **`core.notifications` now exists** (PR 0) — the machinery every module doc's
  §12 table needs: the `notifications`/`delivery_logs` tables, the
  `ChannelAdapter` interface with working in-app and email adapters, a
  code-declared trigger catalog and platform template registry, and `notify()`,
  which persists a row per recipient per channel _before_ enqueuing. **Ownership
  decision:** `entities/communication.md` lists both tables under the
  communication module, but `notifications.md` §1/§10 puts the machinery in
  `core/notifications/`; core owns the tables and delivery, communication (Tier 4) later adds announcements/notices/threads, tenant template overrides,
  preferences, the delivery dashboard and the SMS/push/WhatsApp adapters — which
  are registered here but raise, naming the module that will implement them.
  Deliberately absent, all communication scope: preferences, quiet hours,
  suppression lists, SMS quotas, provider status webhooks, the SSE badge stream,
  and §6's full five-stage retry schedule.
- **Communication PR C left these out** (`docs/03-modules/communication.md` §20, "Built (PR C)"):
  - **A per-broadcast live delivery board** (§7). The delivery dashboard can filter by
    `notification_id` and date, not by broadcast; the job's result carries only the counts.
  - **MFA step-up on `:emergency`** (§4's "MFA-recommended"). Staff can turn on
    TOTP (ADR-0085), but no action asks for a fresh code. The digest
    proves the audience, not that a person read the confirmation (ADR-0029).
  - **Quiet hours.** No quiet-hours setting exists, so there is nothing for the emergency
    category to bypass yet.
  - **A read-receipt tenant toggle** (§19: on by default, tenant-disableable). Receipts are
    always on.
  - **Message soft delete.** The entity doc lists it, but `messages` is append-only
    (`AppendOnlyTenantModel`), so a soft delete (an UPDATE) is refused and the table has no
    `updated_at`/`updated_by`/`deleted_at`. Retracting a message needs a design (a tombstone
    message, or a granted `deleted_at` column) and a decision on what guardians see.
  - **The `message_participants` join table** (§19). Participants are a JSON array fixed at
    creation; adding or removing someone, or per-participant state beyond `read_by`, needs it.
  - **§10's webhook events** (`broadcast.sent`, `message.created`). No webhook machinery exists.
  - **`AI-COM-03`** emergency drafting (§14). The AI gateway has merged (#182); the feature is not built.
  - **Parent-portal §7's topic category** when a guardian starts a thread. Threads carry a
    subject only; routing does not vary by topic.
  - **§13's thread SLA report** (first-response and resolution times).
  - **Campus-narrowed oversight.** `communication.thread.oversee` reads every thread in the
    tenant whatever the overseer's scope (ADR-0030); a campus-scoped principal sees every
    campus's threads.
  - **Staff thread attachments are not checked against the uploader.** `post_message` checks
    that a guardian or student sends only a file they uploaded, but a staff sender needs only a
    ready `communication.thread-attachment` file of the tenant, so a staff participant could
    attach another user's upload if they had its id. The id is an
    unguessable UUID, and the purpose is module-gated, so `GET /files` does not list it to other
    staff; but every participant of a thread it was sent in sees the id, and could re-send it
    into another thread. `created_by == sender` is the full check.
  - **Staff cannot attach a file to a thread from the dashboard yet.** The API takes attachments
    (ready `communication.thread-attachment` files, uploaded and confirmed through `/files`);
    attachments render and download through the thread's own route and the oversight twin. The
    portal composer and new-conversation form have the upload control since parent-portal PR B
    (`allowAttachments`, the shared `AttachmentUploader`). The staff composer is the same
    component with the prop on: a dashboard follow-up that needs no backend change.
  - **Replies and `:mark-read` are not audited.** A message is itself an immutable, attributed
    record, and a receipt is the caller's own state; thread create, close and reopen, oversight
    reads and broadcasts are audited.
  - **`audience._resolve_staff` includes a user who holds both a staff role and a guardian
    role.** That is deliberate: a teacher who is also a parent still gets staff broadcasts and
    announcements. It differs from `thread_staff_users`, which leaves out anyone holding a live
    restricted role, because a thread's staff side sees internal notes about other families.
  - **A staff-only "last activity" ordering for threads.** An internal note leaves
    `last_message_at` alone, because a bumped timestamp on a guardian's thread with no message
    the guardian can see would leak that a note exists. So a note does not move a thread up a
    staff inbox either; the staff `unread_count` still counts it. A separate staff-visible
    activity column (bumped by every message, notes included, and never serialized to a
    guardian or student) would let notes surface in staff inboxes without the leak.
  - **An `Idempotency-Key` longer than 64 characters is a 500.** `BackgroundJob.idempotency_key`
    is `max_length=64` and nothing checks the header's length first; shared with
    `fee-invoices:generate`. Reusing a key after its 24-hour replay window is a generic 409 from
    the job's unique index rather than a replay. A length check in `core.idempotency` closes the
    first for every endpoint.

- **Check `fees_finance.Expense`'s approval gate for the notice resubmit hole (L57).**
  `expenses_approver_is_not_the_submitter` compares `approved_by` with `created_by`, as the
  notice CHECK did until the communication staff-screens PR 0 (`fix/communication-publish-rules`)
  moved it to a `submitted_by` stamped on every `:submit`. If an expense can be sent back and
  resubmitted by someone other than its creator, the same hole exists there: the resubmitter
  could approve their own submission. Check whether such a path exists; if it does, stamp the
  submitter on every submit and compare with it in the service and the CHECK, as notices now do.

- **Delivery-log export (G9).** `communication.delivery-log.export` is registered, but no
  endpoint exports the log, so the Delivery logs tab has no export button. Needs a job and a
  file, through the shared `useJobFileDownload`.

- **Recipient names in the delivery log (G10).** A row names only the masked address and the
  `notification` id. Naming the recipient needs a join through `notifications.user_id` to the
  user's name without an N+1.

- **Template overrides in other languages (G13).** `NotificationTemplateOverride.locale` exists,
  but the Templates tab edits `en` overrides only and says so; an `ur` row would render nowhere
  the screen shows.

- **Previewing unsaved template text (G14).** `:preview` renders a saved override only, so the
  editor offers Preview after saving. A write-free preview of a request body would let an author
  check text before saving.

- **Which channels can deliver yet.** The My notifications matrix shows every channel; SMS, push
  and WhatsApp have no adapter, so a switch on them changes nothing today. No endpoint lists the
  channels with an adapter (`core.notifications.adapters.available_channels`) outside the
  broadcast preview, and a client copy would go stale when one ships. An endpoint, or a field on
  `/notification-preferences`, would let the matrix mark them.

- **Announcement scheduling (G3).** `publish_at` is stored but `:publish` publishes at once and
  nothing moves `draft → scheduled → published`; there is no Beat sweep. The form does not offer
  `publish_at`. Needs a status transition, an at-most-once sweep and its tests.

- **Archiving announcements and notices (G4).** Both status enums have `archived` and the status
  filters list it, but nothing writes it. Who may archive, and whether it hides a row from the
  website feed, is undefined in the spec.

- **A comment on a notice's return to draft (G7).** §7 and the docstring say "with comments";
  `:return-to-draft` takes no body. Needs a column, a migration and the audit; the dialog then
  gains a comment field.

- **Rich text for announcement and notice bodies (G15).** The model calls the body sanitized
  HTML/Markdown, but nothing sanitizes it. The dashboard writes and renders plain text
  (`whitespace-pre-wrap`, never `dangerouslySetInnerHTML`) until a server sanitizer and an
  editor exist.

- **More audiences on announcements and notices (U5).** `custom` (no endpoint lists guardians,
  students and staff together by name), `staff` narrowed by `role_slugs` (no tenant role list
  endpoint) and `students`/`guardians` narrowed by `house_ids` are not offered. A saved `custom`
  audience opens in the form with no type chosen.

- **Attachments on announcements and notices.** Both models take `attachments`; the forms do
  not offer an upload.

- **Counts on the announcements and notices screens.** The plan's stat chips (drafts,
  published) and "Waiting for approval: N" need a total, and both lists use the default
  `CursorPagination`, which reports none. Moving them to `CountedCursorPagination` (both are
  bounded by one school's size) would add `total_count`; until then the toolbars show no counts.

- **Parent portal PR B (guardian uploads, leave, vouchers, change password) left these out**
  (`docs/03-modules/parent-portal.md` §20).
  - **A guardian cannot withdraw an approved request.** The API allows `:cancel` on an approved
    request before it starts (attendance.md §6); the portal offers Cancel on a pending one only,
    as the brief asked. Offering it on an approved one before its start date is a portal-only
    change.
  - **A request cannot be edited.** `/leave-requests` has no `PATCH` (a decided date would move
    under an approver): a guardian cancels and submits again.
  - **The portal lists only `issued` vouchers.** A voided, expired or paid slip is no use to a
    parent, so the list asks for `status=issued`; a parent who wants an older one asks the office.

- **Parent portal PR 1 (backend) left these out** (`docs/03-modules/parent-portal.md` §20;
  plan `docs/superpowers/plans/2026-11-04-parent-portal.md`). The summary, the inbox, guardian
  notice browsing and the per-child timetable are built; the dashboard screens follow in PR 2.
  - **Pay now.** `POST /fee-invoices/{id}:initiate-payment` under `fees.payment.create`, a
    payment-gateway adapter and its webhook. The portal is read-only for fees (user decision):
    there is no gateway in `core/integrations` to hand off to.
  - **`platform.notification.view` for custom tenant roles.** The key's default roles are
    `ALL_TENANT_ROLES`; a role a tenant defines later does not get it, so its holders get a 403
    on the inbox until someone grants it. Role management has to grant it by default.
  - **Portal users can create unlimited pending upload slots.** Only the per-user throttle
    caps `POST /files` for a guardian or student; nothing expires or counts unconfirmed slots.
  - **Renewing a loan online, and a library card on the portal home.** The Library page is
    read-only; `:renew` needs a staff key, and `/parent-portal/dashboard` carries only the
    `modules.library` flag, no loan count.
  - **Announcement browse** for guardians and students. Announcements reach them only as inbox
    notifications.
  - **Notice attachments** in the portal shape (agent-lessons L29: no attachment field ships
    without its upload and download routes).
  - **A results trend chart** (§5.4's term-over-term view).
  - **Attendance percentage for months other than the current one.** The summary computes the
    current month only.
  - **The combined calendar** (§6: exams, holidays, fee due dates).
  - **Contact-field edits** (§11: request plus staff approval).
  - **Locale selection** for a guardian (no `User.locale` field yet).
  - **A guardian profile view** (§6).
  - **A class-threshold comparison** on the attendance card (§6).
  - **§13's guardian PDF summaries** (attendance summary, fee statement, result history).
  - **An office-hours auto-notice** on a guardian's thread.
  - **The SSE badge stream** for the unread count (api-architecture §3). The client polls
    `GET /notifications:unread-count`.
  - **AI-PAR-01, AI-PAR-02 and AI-PAR-03** (§14). The AI gateway has merged (#182); the features are not built.
  - **Message response times in the parent-engagement report** (§13). The report has sign-ins and
    notice reads only.
  - **Opening a notice on the portal's Notices page does not mark it read**, so the
    parent-engagement report misses it unless the guardian also acknowledges it. The page should
    mark the notice's notification read when it is opened.
  - **Per-panel tenant toggles** (§19). A panel shows when its module flag is on and the caller
    holds its key; there is no separate portal toggle per panel.
  - **Expired notices are still listed.** The portal, and My notices for staff, list every published
    notice the reader received, including one whose `valid_until` has passed: it is their received history, and
    the spec is silent. Hiding expired notices (a `valid_until__gte=today` default in
    `notices/services/received.py`) is deferred.
  - **The "all staff" role tuple is duplicated nine times.** An identical `ALL_STAFF` tuple
    (17 staff slugs) is declared in `core/files/permissions.py`, `core/jobs/permissions.py` and
    the `permissions.py` of `attendance`, `academics`, `examinations`, `student_management`,
    `staff_management`, `timetable` and `school_organization`. It should be declared once in
    `core/rbac/roles.py` beside the portal role tuples and imported from there.
  - **The outstanding-invoice rule is stated twice.** `fees_finance.services.outstanding_invoices`
    is the rule the list filter and the summary share, but the aging report
    (`fees_finance/reports.py`, around line 156) still restates `balance_due > 0` and not
    canceled, because `reports` is imported by `services` and cannot import back without a
    cycle. Move the rule to one `FeeInvoice` QuerySet method that reports, services and filters
    all import.
  - **The hand-written `AuthenticatedUser` drifts from the contract.** `packages/types`'
    `AuthenticatedUser` is hand-written, not generated (ADR-0005 wants the generated `User`),
    and the portal had to extend it with an optional `is_restricted_principal` because the
    dashboard's auth store is typed by it (ADR-0017). Replace it with the generated type.

- **Parent portal PR 2 (dashboard) left these out** (`docs/03-modules/parent-portal.md` §20 "Built
  (dashboard, PR 2)"). The portal screens are built; the live lane needs no new journey.
  - **Urdu review.** The `portal` namespace in `apps/dashboard/messages/ur.json` was written
    without a native speaker and needs their review.
  - **Grants: no edit.** Discounts, scholarships and fines can be created and moved along their
    lifecycle, but a typo in a name, value or reason cannot be edited from the screen (the
    `PATCH` services exist). Add edit dialogs if an accountant asks.
  - **Urdu review (fees).** The `fees` namespace in `apps/dashboard/messages/ur.json` was
    written without a native speaker and needs their review.
  - **Inbox mark-all-read scope.** On page 2 and later, Mark all read sends that page's newest
    `created_at` as `before`. Derive `before` from page 1 instead, so it covers everything
    that was on screen.
  - **Attendance legend.** The legend badges carry the status name but no colour swatch.

- **`eslint-plugin-playwright` for `e2e/`** (planned in the engineering-standards spec, PR 4) was
  deferred: adding a dependency means `pnpm install`, which runs PR 3's `prepare` script and
  turns the hooks on mid-PR, so pre-commit would reject the rule commit before its baseline
  existed. The `@playwright/test` import ban in `e2e/tests/**` shipped without it. Add the plugin
  in its own PR (`pnpm --filter @schoolhub/e2e add -D eslint-plugin-playwright`, then its
  `flat/recommended` config for `tests/**`, then regenerate the e2e baseline).

- **Build-time `NEXT_PUBLIC_*` exposure in `apps/dashboard`.** Next.js inlines `NEXT_PUBLIC_*` at
  `next build`, and `apps/dashboard/src/lib/env.ts` _requires_ several of them, but
  `apps/dashboard/Dockerfile` sets none at build time. An image built from it would throw when the
  env module loads in the browser. (The website's public env was made all-optional for this
  reason.) Fix by passing the values as Docker build args, or make the client-side ones optional.
- **`import "server-only"`** in `apps/website/src/lib/env.ts` and `src/lib/api.ts` (and the
  dashboard's server-only modules) would make an accidental client import a build error instead of
  a leaked secret. Suggested by the PR 4 review; not a regression.
- **Lint selector gaps accepted in PR 4:** `react/jsx-no-literals` (with `noStrings: false`) flags
  bare JSX text only — `{"Untranslated"}` and user-facing props (`aria-label`, `placeholder`) pass.
  The `process.env` ban misses `const { env } = process` and `globalThis.process.env`. Tighten
  these once the existing JSX-text baseline has burned down.

- **True streaming upload for `build_staff_export_csv`/`build_student_export_csv`.** The
  `fix/stream-bulk-exports` change made the DB read side stream via `.iterator()`, but the CSV is
  still assembled entirely in memory (`io.StringIO` → `.getvalue()` → `.encode()`) before
  `core.files.create_ready_file()`/`S3Presigner.put()` hands it to `put_object(Body=...)` as one
  `bytes` payload — up to three full in-memory copies exist at once. True streaming needs
  `core.files`' upload path to accept a file-like object (e.g. a `SpooledTemporaryFile`, uploaded
  via boto3's `upload_fileobj`) instead of `bytes`, which is a `core/files` change affecting every
  caller of `create_ready_file()`, not just these two exports — out of scope for that fix.


- **Staff/student exports hold a pooled DB connection for the whole export.**
  `build_staff_export_csv`/`build_student_export_csv` keep one `tenant_atomic` transaction open
  across both the `.iterator()` read and the per-row `csv.writer` loop, so each running export
  pins one of PgBouncer's `default_pool_size = 25` server connections for its full duration — a
  pool the API and every Celery worker share (one app role, one `DATABASE_URL`). A few concurrent
  very-large-tenant exports can leave unrelated requests, in every tenant, queuing for a connection
  until `query_wait_timeout = 30` fails them; and the server-side cursor pins one snapshot for the
  whole iteration, holding Postgres's vacuum horizon back database-wide while it runs. The
  connection hold is partly pre-existing (the old `list(...)` already spanned the full fetch), but
  `fix/stream-bulk-exports` widens it to cover serialization and moves the snapshot from one
  statement to the whole export. It can't simply close the transaction sooner: the lazy
  `.iterator()` needs `SET LOCAL app.tenant_id` live when its first query runs, and a server-side
  cursor does not survive its transaction under transaction pooling. `DISABLE_SERVER_SIDE_CURSORS`
  would fall back to a client-side cursor that buffers the whole result set — the memory problem
  that fix removed. Today's only cap is the `bulk` Celery lane's concurrency (`export_staff_task`/
  `export_students_task` route there; compose runs one worker at `--concurrency 2`, shared with
  every lane). Fix: keyset pagination, one short `tenant_atomic` per chunk — `WHERE (last_name,
first_name, id) > (<previous chunk's last row>) ORDER BY last_name, first_name, id LIMIT 2000` —
  which releases the connection and the snapshot between chunks, at the price of the export no
  longer being one point-in-time snapshot (a row renamed mid-export can be skipped or repeated;
  likely tolerable for an admin CSV, but a call for that change's own review). Routing both tasks to
  a dedicated `exports` queue with a fixed low worker concurrency is a cheaper interim cap, but it
  bounds how many connections exports pin, not for how long; a direct non-PgBouncer connection only
  moves the pressure onto Postgres's `max_connections`. Neither helps the vacuum horizon. Flagged by
  `fix/stream-bulk-exports`'s review as a trade-off the fix widens, not a bug it introduces.

- **Backend baselines to burn down** (frozen by PR 5, shrink-only — ADR-0014):
  - 15 `# noqa: BLE001` broad `except Exception` blocks (academics 1, attendance 2, examinations 6,
    staff_management 2, student_management 3, core/api/views 1) — catch the specific exceptions.
  - 1 `# noqa: TID251` — the `os.environ` read in `core/rbac/management/commands/seed_e2e_data.py`.
  - `KNOWN_VIOLATIONS` in `apps/api/tests/test_import_boundaries.py`: the two cross-app imports and
    the seed commands (moving the seeds into a top-level seeding package clears eleven entries).
  - mypy `disallow_untyped_defs` covers only `core.common`, `core.documents` and `core.money`; the
    other nine `core` packages join the override as they are typed (generate-baselines reports which).
  - Coverage floors to raise toward the 90% target: `apps/fees_finance` 85, `core/rbac` 80.

- **A 422 duplicate-admission create response has no field for the override reason its own
  message promises.** `student_management`'s duplicate-admission check (same name + DOB)
  returns a `non_field` message ending "Pass an override reason to create anyway" — but no
  `override_reason`/equivalent field exists on `POST /students` for a caller to actually supply
  one, so no control on the client could actually act on it. `/students`' create dialog
  (`StudentFormDialog`, `students-dashboard-phase1` Task 5) deliberately shows the server's
  message plainly rather than adding a button that can't do anything. Not scheduled in
  `docs/superpowers/plans/2026-09-30-students-dashboard-phase-1.md`'s Phases 2-4 Roadmap — its
  own small follow-up (a backend field plus a client "create anyway" affordance).


- **`incoming` transfers have no request UI.** A deliberate Phase 3 scope decision, not an
  oversight: `request_transfer` requires the student to already be `active`, a precondition
  that fits `inter_campus`/`outgoing` naturally but not "a student incoming from another
  school" — which more plausibly belongs to a future admission-time flow this module doesn't
  have yet — and the backend's completion workflow for `incoming` is itself undefined. If a
  future phase builds a genuine incoming-transfer-student admission flow, design `incoming`'s
  request UI and its completion workflow together then, not before.

- **`enroll_student` and `change_section` don't check that a chosen section's campus matches
  the student's own campus.** A real, pre-existing backend gap — neither `services
.enroll_student` nor `services.change_section` has such a check. Closed client-side only
  in Phase 3: `ClassSectionFields` always scopes its section picker by the student's own
  `campusId` in both of this shared component's modes (unlocked, used by enroll; locked,
  used by change-section), so reaching this gap needs deliberately working around the UI. A
  real fix belongs in `enroll_student`/`change_section` themselves.

- **`request_transfer` has no idempotency key**, unlike `approve`/`reject`/`complete`, which
  all go through `replay_or_execute` — confirmed, a deliberate Phase 3 decision (the server's
  `perform_create` for a transfer request doesn't call it). `StudentTransfer` also has no DB
  constraint preventing two `requested` rows for the same student. A lost or timed-out
  response followed by a dashboard retry can therefore create a duplicate pending transfer
  request. Closing this needs either wiring `request_transfer` through the idempotency
  framework or adding a uniqueness constraint (partial, on `status = requested`) — a real
  backend change, not a client-side mitigation, since a lost response gives the client no
  identifier to retry against.

- **`request_transfer` doesn't check that `from_campus_id`/`to_campus_id` actually differ, or
  that `from_campus_id` matches the student's real current campus.** Phase 3's
  `request-transfer-dialog.tsx` closes this client-side only: `from_campus_id` always renders
  read-only (the student's own campus, never user-typed), and the `to_campus_id` picker
  excludes the student's current campus from its own options. A real fix belongs in
  `services.request_transfer`/`assert_transfer_campus_fields`.

- **Module doc §11's "a transfer's effective date must fall within the active session" rule
  has no enforcement, client or server.** Phase 3's request-transfer schema doesn't mirror it —
  doing so needs the dialog to also fetch the relevant session's date range, a dependency not
  otherwise needed. Recorded rather than engineered around for this one narrow, low-stakes gap.

- **`enroll-dialog.tsx`, `change-section-dialog.tsx` and `request-transfer-dialog.tsx` repeat
  an identical ~85-line form/guard/mutation/error-handling skeleton** (the `useForm` +
  `useSubmitGuard`/`useGuardedSubmit` + `useMutation` + `applyServerFieldErrors` wiring)
  instead of sharing one hook. A real "wait for the third-plus copy" extraction candidate —
  not done in Phase 3 to avoid re-touching three already-reviewed dialogs late in the phase;
  worth a small, dedicated follow-up once a fourth dialog would otherwise repeat it again.

- **`complete-transfer-dialog.tsx` is the one new Phase 3 dialog that doesn't use the shared
  `useGuardedSubmit`/`useSubmitGuard` hook** — its section-picker branch instead guards
  double-submit with `disabled={!form.watch("section_id") || mutation.isPending}`, and its
  confirm-only branch relies on `ResponsiveAlertDialog`'s own `isPending`-disables-both-buttons
  behavior. Neither is currently exploitable (both genuinely block a second submit while the
  mutation is in flight), but it's an inconsistency worth closing for the same reason the
  other four dialogs standardized on the shared hook.

- **`enroll`/`change_section`'s view actions build an identical `audit_extra`
  capacity-override dict independently** (`apps/api/apps/student_management/views.py`)
  instead of sharing a small helper. Same "worth extracting, not urgent" shape as the
  dashboard dialog skeleton above.

- **`exit-staff-dialog.tsx` and `student-documents-tab.tsx`'s delete confirmation use the wrong
  responsive breakpoint hook.** Both switch on `useIsMobile()` (768px) instead of this app's
  real convention, `useIsDesktopShell()` (1024px) — confirmed in Phase 3
  (`docs/superpowers/plans/2026-10-07-students-phase3-enrollment.md`), which built the correct,
  shared `ResponsiveAlertDialog` on the right hook (`withdraw-student-dialog.tsx` already used
  it correctly) but deliberately did not migrate these two pre-existing copies onto it —
  migrating them is an unrelated bug fix outside that phase's own goal. Root cause: `6c16a87`
  introduced `student-documents-tab.tsx`'s copy on the wrong hook; `exit-staff-dialog.tsx`'s
  predates it. Follow-up: migrate both onto `apps/dashboard/src/components/responsive-alert-dialog.tsx`
  in their own small `fix` PR, with the real root cause in the `Root cause:` line.

- **`/students`' detail sheet shows no address.** `StudentFormDialog` captures and edits all
  six address sub-fields (`student-address-fields.tsx`), but `StudentDetailSheet`
  (`students-dashboard-phase1` Task 6) renders only its Personal, Academic and Medical
  sections, so a stored address is visible only by opening Edit. The branch's final review
  caught the module doc and `project-status.md` claiming the sheet showed address fields;
  the docs were corrected to match what shipped rather than growing the sheet in that last
  fix pass. Follow-up: an Address section in the sheet reading `StudentRecord.address`
  (`line1`/`line2`/`city`/`state`/`postal_code`/`country`), labelled with the existing
  `students.address.*` keys.

- **`seed_dev_data` enables every `module.*` flag for the demo tenant but seeds no
  school-organization/student sample data (no campus, no houses, no students).** A first
  attempt added that seeding directly in `core.rbac.management.commands.seed_dev_data`, which
  `test_no_new_cross_app_import_violations` (ADR-0013) correctly rejected — `core` imports no
  app, full stop, and `KNOWN_VIOLATIONS` is shrink-only (`check_baselines_shrink.py`), so a new
  entry isn't an option either. The real fix is the one `test_import_boundaries.py`'s own
  comment names: move the seed commands (`seed_dev_data`, `seed_e2e_data`, `seed_all_roles`,
  all currently under `core.rbac.management.commands` on inherited, grandfathered violations)
  into a dedicated, non-`core` app — app-to-app model imports are fine, so
  `apps.<new-app>.management.commands.seed_dev_data` importing `Campus`/`House`/`Student` would
  need no baseline entry at all. That relocation touches three existing commands' location and
  whatever references it, so it's its own change, not a one-line add. Until then, a developer
  who wants demo students has to add them by hand (or re-run the one-off shell snippet this
  session used) after `seed-dev.sh`.

- **`staff-form-dialog.tsx` has the identical stale-refetch race `student-form-dialog.tsx`
  was fixed for (PR #96 review).** Its edit-prefill effect (`useEffect` guarding
  `form.reset(detailToFormValues(staffDetailQuery.data))`) keys only off
  `staffDetailQuery.data` itself, with no `populatedStaffId !== staffDetailQuery.data.id`
  check — so a background refetch of the same staff member (TanStack Query can hand back a
  new object reference for an unchanged record, e.g. the photo URL's signature rotating)
  silently calls `form.reset()` over whatever the user is mid-typing, discarding unsaved
  edits. Not fixed here: this bug is pre-existing and unrelated to anything this PR changed
  in `/staff` (unlike the import dialog's scroll-region fix, which addressed a real
  regression this PR's own shared `DialogContent` change introduced; that dialog is now the
  shared `BulkImportDialog`). The fix is the same
  guard students' own version now has: add `populatedStaffId !== staffDetailQuery.data.id`
  to the `if`, and add `populatedStaffId` to the effect's dependency array.

- **File access: what [ADR-0060](decisions/0060-file-purposes-closed-by-default.md) left open.**
  - **The bank's settlement file cannot be downloaded after its import.** A route needs a rule for
    campus scope first: the file lists every campus's payments, and `/payments` is narrowed by campus.
  - **The PDF stored for each fee receipt has no route.** `/receipts/{id}/download` renders a new one
    every time. Either serve the stored copy or stop writing it (`render_receipt_task`).
  - **`useJobFileDownload` still falls back to the generic `/files` link.** Every job file is gated now,
    so a screen that omits `fetchDownloadUrl` gets a 404. Make the prop required and drop the fallback.
  - **Attaching a student or guardian photo does not check who uploaded the file (L142).**
  - **`Staff.photo_url` signs the photo without checking its purpose**
    (`staff/serializers.py`; the student and guardian ones check). New photos are checked when
    attached, so only a row older than that check could show another kind of file.
  - **The library, admissions, certificates, inventory and transport job downloads are separate copies.**
    Move them onto `core/jobs/downloads.py`.
  - **The student and staff exports ignore campus scope:** a campus-scoped holder of the export
    key gets the whole school. This is older than ADR-0060, and the download only hands back
    the file the caller's own job wrote.
  - **`/staff`'s export gets its download route from the started job** (`triggerStaffExport`),
    because another branch was changing `features/staff`. Pass `fetchDownloadUrl` in
    `staff-toolbar.tsx` like the other screens, then drop it from `StartedFileJob`.

- **The students Phase 2 branch's final pre-PR review (`change-reviewer`, round 8) found
  eleven gaps** — two Medium-severity bugs (`guardian-picker-dialog.tsx`'s retry-safety
  gap around an abandoned guardian creation, and `formatDate`'s date-only timezone/locale
  bug) plus nine smaller, independent ones. The following gaps were found during the
  students Phase 2 final review; two were partially closed (see the two new entries below
  for what remains), the rest are recorded as-is. None blocks the PR:
  - **No automated test proves `GuardianViewSet`'s `select_related("photo_file")`
    actually avoids an N+1.** The analogous student test,
    `test_listing_photos_costs_no_query_per_row`
    (`apps/api/apps/student_management/tests/test_api.py:565`), was never mirrored for
    guardians.
  - **The `:download` action's response (`{download_url}`) isn't typed via
    drf-spectacular's `inline_serializer` in the generated OpenAPI contract** — the
    dashboard client hand-types it, contrary to
    [ADR-0017](decisions/0017-generated-wire-types-for-new-domains.md)'s convention for a
    new response shape.
  - **Nine call sites build user-facing accessible-name/display strings via JS template
    literals (or chained JSX interpolations) instead of one parameterized i18n message**,
    so Urdu can't control word order or separator choice for any of them — e.g.
    `` `${t("documents.download")} — ${document.title}` `` in
    `student-documents-tab.tsx:202` (and the identical pattern at lines 215/226/239 for
    verify/reject/delete), `` `${t("guardians.editLinkTitle")} — ${guardian.first_name}
${guardian.last_name}` `` in `student-guardians-tab.tsx:237` (and the identical
    pattern at lines 210/250 for makePrimary/editGuardian), the hardcoded `" / "`
    separator in `` ` / ${contact.alt_phone}` `` (`student-emergency-contacts-tab.tsx:111`),
    and the hardcoded `"·"` separator in `{g.first_name} {g.last_name} · {g.phone}`
    (`guardian-picker-body.tsx:348`). Distinct from, and in addition to, the
    template-literal cases this plan already fixed elsewhere in earlier rounds.
  - **`student-guardians-tab.tsx`'s `staleTime: 5 * 60 * 1000`** (line 104, the guardian
    lookup's `useQueries`) **is an inline magic number** rather than a named constant in
    `guardians-constant.ts`.
  - **`fetchGuardianLinks`/`fetchEmergencyContacts`/`fetchDocuments` each fetch only one
    page of up to 50 rows and discard pagination metadata** — a student with more than 50
    guardians, contacts, or documents silently sees a truncated list, with no "showing
    first N" indication that anything was cut off.
  - **`applyServerFieldErrors`'s fallback swallows a genuinely new server message.** A 422
    on a field outside a dialog's own `knownFields` (e.g. `file_id`, `guardian_id`) falls
    through to the generic "Please correct the highlighted fields" copy even though
    nothing is actually highlighted, rather than surfacing that specific unmatched
    field's real server message. `foldUnknownFieldErrors` (`lib/error-message.ts`) now
    fixes this for the curriculum dialogs only, by re-keying such a field as `non_field`
    before the helper runs; every other dialog still has the gap. Its sibling, the
    "known and unknown" entry under the curriculum items below, is not fixed by it.
  - **Tenants can extend the set of valid document types**
    (`TenantSettings.academic["student_document_types"]`, read by
    `_document_type_allowed` in `apps/api/apps/student_management/services.py:443-447`),
    **but no endpoint lists a tenant's custom types for the dashboard to use** — the
    upload dialog only offers the 6 seeded defaults (the dashboard's own
    `DOCUMENT_TYPES` constant, `apps/dashboard/src/services/modules/students/students-constant.ts`,
    mirroring the backend's `DEFAULT_DOCUMENT_TYPES`) plus "other".
  - **`student-emergency-contacts-tab.tsx` and `students-service.ts`
    (`addEmergencyContact`/`uploadDocumentRecord`) build request bodies by hand,
    field-by-field,** while the guardians domain (`Services.guardians`) uses
    `copyMappedFields`-based helper functions with a `*_BODY_FIELDS` constant — an
    inconsistency with this plan's own established convention, worth closing the next
    time either file is touched.
  - **The `:download` action's own test,
    `test_downloading_a_document_returns_a_signed_url`
    (`apps/api/apps/student_management/tests/test_guardians_documents.py:451`), only
    asserts `assertTrue(response.json()["data"]["download_url"])`** — truthy, which can't
    catch a regression that signs the wrong underlying file. The test environment's
    `NullPresigner` returns a predictable `https://null-presigner.invalid/<storage_key>`
    shape (`apps/api/core/files/storage.py`), so asserting the real file's storage key
    appears in the URL is straightforward whenever this is picked up.
  - **The guardian-picker "just-created guardian" gap is narrowed, not closed.** A fix
    (lifting the just-created guardian's id into `StudentGuardiansTab`'s own state) now
    correctly preserves it across a Cancel-and-reopen within the same tab session. But the
    guardian is still permanently lost if the user switches to a different tab and back
    (Radix unmounts inactive tab panels, discarding the state), closes the whole detail
    sheet, navigates to a different student, or reloads the page — any of these still
    leaves an orphaned, unlinked, PII-holding guardian record that a campus-scoped search
    can never find again (guardians have no delete endpoint). There's also a narrow race:
    cancelling while the create request is still in flight, then reopening before it
    resolves, can still produce a duplicate. Closing this fully needs either a backend
    create-and-link-in-one-request endpoint, or a way for guardian search to surface a
    caller's own zero-link guardians — both are real backend changes outside this phase's
    deliberately dashboard-only scope. A cheaper partial improvement worth considering
    later: hold the pending guardian in a longer-lived store (e.g. keyed by student id in
    TanStack Query's cache, not component state) so it survives a tab switch or the sheet
    closing, without needing a backend change.
  - **`formatDate`'s locale parameter has no visible effect today.** The function now
    accepts and threads through a date-fns `Locale` object correctly (verified against
    date-fns 4.4.0's real `parseISO`/`format` behavior), but this app currently only
    supports `en` and `ur`, and both map to date-fns' `enUS` locale — so passing a locale
    changes nothing observable yet; Urdu-locale screens still render month names in
    English. This was already true of the pre-existing `formatLastUpdated`-style helpers
    before this phase touched them, and it holds for `formatLastUpdated` itself
    (`lib/helpers.ts`): the promotion batch list's "Started" column uses it, so under `ur` its
    relative times ("3 days ago") read in English, as the students and staff lists' do.
    Closing this properly means either sourcing a real
    Urdu date-fns locale (if one exists and this repo wants to adopt it) or switching date
    formatting to next-intl's own `useFormatter().dateTime(...)`, which formats through
    `Intl` using the active locale directly (relative times want `Intl.RelativeTimeFormat`,
    in one pass over every caller) — a larger change than this phase's scope.

- **Only the student import has a template to download.** `BulkImportDialog` lists the other
  importers' column names and nothing more, so a clerk builds the heading row by hand.
  `student_imports/template.py` is the example to follow: build the file from the columns the
  importer already declares.

- **A campus user keeps seeing a guardian whose link at that campus was removed.** The campus scope
  of guardians (`GUARDIAN_SCOPE`) joins every link, removed ones and deleted students included, so
  the guardian's contact details stay readable while another child is at another campus. It affects
  `GET /guardians`, `:invite`, the import and `/guardian-invitations`. Fix it once, in the scope.

- **A student or staff edit can erase an account linked while the form was open.** Their `PATCH`
  saves every column of a row read before the invitation. Guardians re-read it under a lock
  (`GuardianViewSet.perform_update`); the other two need the same.

- **An invitation whose worker stops before queueing the email looks sent.** It shows "Invited" for
  up to 72 hours, and a bulk send skips it. `sent_at` is empty on such a row, so a sweep could mark
  it not delivered. A single resend works today.

- **Bulk portal invitations: what is left out** (ADR-0073).
  - **Students are still invited one at a time.** A student has no email on file, so a bulk send
    first needs somewhere to keep and check one.
  - **A parent with no email can only be counted.** Reaching them needs SMS invitations.
  - **A link works for 72 hours.** A school that invites before a holiday has to send again.
  - **No test opens an emailed link.** The live journey stops at "invited"; it can go on to accept
    one once the live lane can read Mailpit.

- **A person with one name cannot be imported or registered.** `first_name` and `last_name` are both
  required for students and guardians. Allowing one name touches every screen and document that
  prints the two together.

- **Only imports check for a repeated guardian.** The guardian form and the admissions handoff
  create a new guardian even when one with the same national ID exists. The import's matching rules
  (`student_imports/guardian_matching.py`) are the ones to reuse.

- **The `students.import-result` notification (§12) is not emitted.** The module doc lists
  "Import completed/failed" to the importing user, in-app. Nothing calls `notify()` from
  `save_student_import_task`, so the importer learns the outcome only by keeping the dialog (or its
  background job) open — the dashboard's "Run in background" reconnects, but nothing pushes.

- **No live-lane journey for import, export or ID cards.** Students Phase 4's coverage is
  mocked Playwright (`e2e/tests/dashboard/students-bulk.spec.ts`) plus backend tests that run the
  Celery tasks eagerly; nothing drives a real worker, real storage and a real download in the
  compose stack. The path where a file lands in storage with its `Content-Disposition` and a
  browser downloads it is exercised only by hand.

- **The fees settlement CSV adapter numbers rows by position.** `GenericCsvAdapter.parse`
  (`apps/api/apps/fees_finance/adapters/generic_csv.py`) keeps its own reader and numbers rows
  with `enumerate(reader, start=2)`, so a blank line in a settlement file shifts every later
  row number — the drift `core/imports` fixed for the four import tasks (ADR-0023). Fix: use
  `reader.line_num` there, or move the adapter onto `core.imports.tabular`.

- **`core/imports` reads CSV row numbers through a `DictReader` side effect.**
  `_parse_csv` takes `reader.line_num` after each row; it is only right after a blank line
  because the next `reader.fieldnames` access re-syncs it, which is an implementation detail
  of CPython's `csv` module. `test_csv_row_numbers_survive_a_blank_line` pins it today.
  Reading the underlying reader's counter (`reader.reader.line_num`) needs no side effect.

- **The ID-card button loses its job when the students directory query fails.**
  `StudentIdCardsButton` keeps an in-flight job across selection changes and paging, but the
  table returns its error card early when the directory query fails, which unmounts the button
  and drops the pending download. It is the same per-mount job state as navigating away.

- **A stale section is sent to the students API until the class's sections load.**
  `/students?class=X&section=Y` where Y isn't in X's sections sends `section=Y` on the first
  request. Once the sections list loads, the filters component clears the section and the
  directory reloads without it, so the first result set can be filtered by an invalid
  section. Fixing it needs the table to know the valid section ids before its own request;
  a hand-edited URL is the only way to reach this.

- **The curriculum screen has no term-plan editor.** `class_subjects.term_plans` (a per-term
  topic list, academics.md §5 "Academic planning") is in the contract and the API validates it,
  but the dashboard neither shows nor edits it: an edit sends only `is_elective`,
  `elective_group`, `weekly_periods` and `notes`, so an existing plan is never touched. An
  editor needs a term picker for the session (school-organization owns terms), a topic list
  per term, and §11's "terms of the same session" rule shown as a field error. The teacher-side
  coverage ticks §5 recommends build on it.

- **No syllabus attachment on a curriculum row.** `class_subjects.syllabus_file_id` and the
  `academics.syllabus` upload purpose (`apps/academics/uploads.py`: PDF or .docx, 20 MB) exist,
  but the screen has no upload or download control. It is api-architecture.md §2.8's two-step
  upload plus a per-row link; the students Documents tab already does both.

- **No curriculum import or export.** academics.md §9 and §16 declare `POST /curriculum-imports`,
  and `academics.curriculum.import` / `.export` are registered keys, but the module doc's §16
  notes record the endpoint as not built and nothing serves an export. The screen therefore has
  no Import or Export button; when they land they should reuse `BulkImportDialog` and
  `useJobFileDownload` as `/students` and `/staff` do.

- **Curriculum approval has a key and no workflow.** `academics.curriculum.approve` is
  registered (and marked a recommendation in §4), but there is no approve endpoint and no
  pending state on a session's curriculum, so nothing fires §12's
  `academics.curriculum-approved` notification and the dashboard shows no sign-off control.
  Small schools may want the gate off, so it also needs the workflow configuration §19
  mentions.

- **No coverage or completeness reports.** §13's class × subject coverage matrix per
  session and campus, with syllabus and plan completeness, and the `coverage-gap` sweep
  (already deferred backend-side in `apps/academics/notifications.py`), have no endpoint and
  no screen. Both depend on the term-plan editor and syllabus attachment above to have
  anything to measure.

- **Per-campus curriculum overrides are only editable through the campus select.** A row can be
  created for one campus or for all campuses, and the list filters by campus, but there is no
  view that shows a class's tenant-wide row beside its campus overrides, no warning that adding
  an override leaves the tenant-wide row in place, and the identity fields (campus included) are
  read-only on edit, so moving a row between campuses means removing and re-adding it.
  academics.md §19 still lists whether per-campus differences are a real requirement as open.

- **The Academics sidebar group stays collapsed after the `/academics` redirect on a hard load.**
  `AccordionMenu` (`packages/ui`) reads which group is open from the route once, on mount, and
  `/academics` sends the viewer on to `/academics/curriculum` after that read, so loading
  `/academics` directly leaves the group closed with its child highlighted out of sight. The
  sidebar remounts once the user loads (a permission-gated group is not in the first render),
  which covers `/academics/curriculum` itself but not the redirect. Fixing it means making the
  menu's nested open state follow the route, which is a `packages/ui` change, not an
  Academics one.

- **The sidebar's titles are untranslated English.** The Academics group and its child read
  `menuTitle` in `features/academics/academics-sections.ts` and the group title in
  `config/menu-config.ts`, as every other sidebar entry does; the tab bar and the screens are
  translated (`academics.nav.*`), so under `ur` the sidebar and the tabs disagree. It is the
  same gap as the rest of `MENU_SIDEBAR`, whose titles are all literals, so it wants one pass
  over the menu, not a per-section fix.

- **`applyServerFieldErrors` drops a reason it cannot place when a known field also errors.**
  A 422 naming an unknown or hidden field (the elective group while the switch is off, say)
  is folded to a form-level message only when no known field matched; if the same response also
  names a known field, that field's error shows and the other reason is silently dropped. The
  curriculum form can reach it (say, an elective-group refusal beside a periods error);
  showing the form-level message whenever any reason found no input fixes it for every form
  dialog that uses the helper.
  `foldUnknownFieldErrors` (see the "fallback swallows a genuinely new server message" entry
  above) does not reach this case: it re-keys the unknown field as `non_field`, but the helper
  still skips `non_field` once a known field matched, so that reason is dropped all the same.

- **Six call sites in the students module pass the literal `"non_field"`** to
  `resolveErrorMessage` (or compare a field against it) instead of the exported `NON_FIELD`
  from `lib/error-message.ts`: `guardian-picker-body.tsx`, `transfer-decision-dialog.tsx`,
  `student-create-profile-step.tsx` (two), `withdraw-student-dialog.tsx` and
  `complete-transfer-dialog.tsx`. The curriculum dialogs use the constant; the students ones
  predate it, and a rename of the API's key would miss them.

- **`academics.curriculum.view` is also granted to `student` and `guardian` by default, but the
  curriculum screen needs lists those roles cannot read.** The screen loads the session, class
  and campus lists next to the rows; a viewer holding only the curriculum key is refused those
  and so sees a permanent load-error card instead of the table. Low impact: students and
  guardians use the parent portal, not the dashboard. Fixing it means either not granting the
  key to those roles by default or letting the screen degrade when a reference list is refused.

- **The curriculum search box matches only the elective group and the notes.** The list's
  `search_fields` (`apps/api/apps/academics/curriculum/viewset.py`) are `elective_group` and
  `notes`, so typing a subject or class name finds nothing, though the box sits above a table
  of exactly those names. Matching the related subject and class names needs those joined
  fields added to `search_fields`.

- **The clone toast reads "1 mappings created".** `academics.curriculum.clone.result` is
  `"{created} mappings created, {skipped} skipped (already in the target, or for an inactive class
or subject)."` in English, with no plural form, so a count of one is ungrammatical. It needs an
  ICU `plural` for each count in `en.json` and `ur.json`, and the e2e assertion on "1 mappings
  created, 1 skipped (…)." (`e2e/tests/dashboard/academics-curriculum.spec.ts`) updated with it.

- **The clone endpoint's OpenAPI response lost its prose description.** When
  `POST /class-subjects:clone` gained a typed serializer for its `{created, skipped}` result
  (`CloneCurriculumResultSerializer`, `apps/api/apps/academics/curriculum/serializers.py`), the `200`
  response's description went from "Row counts created and skipped." to an empty string in
  `openapi.yaml`. The schema now carries the shape, but nothing says what the counts mean (a
  skipped row is one the target already had). Restoring it is a description on the viewset
  action's `extend_schema` response, then a regenerate.

- **The list-screen pieces hoisted out of the Academics screens are not yet used everywhere they
  fit.** `toOrdering` (`apps/dashboard/src/lib/helpers.ts`) replaced the inline sort expression in
  the students, staff, curriculum and allocations tables. `LoadErrorCard`, `SearchInput`,
  `FilterSelect` and `FormSelectField` (`apps/dashboard/src/components/`) and the
  `use-reference-data` hooks (`apps/dashboard/src/hooks/use-reference-data.ts`) are used by the
  curriculum and allocations screens only. These places still repeat the inline version, each
  moving onto its shared piece the next time its file is touched, with no change in behaviour:
  the search box with its clear button in `student-directory-filters.tsx` and
  `staff-directory-table.tsx` (the staff box also has fixed English text and a fixed width, so it
  wants its translation pass at the same time); the five "`Select` with an All option" blocks in
  `student-directory-filters.tsx`, which `FilterSelect` covers; the two `FormField` + `Select`
  blocks in `class-section-fields.tsx`, which `FormSelectField` covers; the campus, class and
  section queries in `student-directory-filters.tsx`, `class-section-fields.tsx`,
  `student-enrollment-tab.tsx`, `request-transfer-dialog.tsx`, `student-create-profile-step.tsx`
  and `staff-form-dialog.tsx` (campuses only in the last four; only `student-directory-filters.tsx`
  and `class-section-fields.tsx` also query classes and sections), whose campus and class keys
  already match the hooks' (the sections query in `class-section-fields.tsx` also takes
  `campusId`, which `useSections` does not); and the inline retry blocks in the students module
  (`guardian-picker-body.tsx`, `student-guardians-tab.tsx`, `student-documents-tab.tsx`,
  `student-emergency-contacts-tab.tsx`, `student-enrollment-tab.tsx`).

- **The students and staff dialogs still inline what the allocation dialogs share.**
  `FormDialogLayout` (the dialog or drawer, scrolling body and Cancel/Save), `useFormDialogSubmit`
  (the guarded submit and its inline server error) and `useConfirmAction` (the same for a dialog
  with no inputs) cover the curriculum and allocation dialogs. These still write their own shell,
  `useMutation` and error handling, and move onto the shared pieces the next time each is
  touched: `staff-form-dialog.tsx`, `exit-staff-dialog.tsx`, and in `features/students/` the
  `enroll`, `change-section`, `request-transfer`, `complete-transfer`, `transfer-decision`,
  `withdraw-student`, `guardian-form`, `guardian-link-flags` and `document-upload` dialogs.

- **The load-panel and earnings-chart tests hand-build a provider tree only to reach the
  `QueryClient`.** `teacher-load-panel.test.tsx` and `earnings-chart.test.tsx` each read the
  shared `teacher-allocations` load-summary entry back out of the cache, and `renderWithProviders`
  (`apps/dashboard/src/test-utils.tsx`) builds its own client and returns none, so each wraps
  `QueryClientProvider` by hand. `renderWithClient` in the same file now returns the client (the
  promotions tests use it); moving these two onto it would remove both copies.

- **The teacher allocation screen is a list and a dialog, not the §9 drag-and-drop grid.**
  [`academics.md`](03-modules/academics.md) §6, §8 and §9 describe an allocation grid: a section ×
  subject matrix where a vice principal drags teachers onto cells while watching load counters, and
  copies the previous session's allocations forward. `/academics/allocations` covers every rule
  through Allocate, Edit, End, Reinstate and Remove, with the load panel above the list, so nothing
  on the server is missing; what is missing is the matrix, the drag gesture and the copy-forward.
  No backend change is needed: the grid would call the same `POST` and `PATCH`.

- **The load norm is the constant 30, not a tenant setting.** §11 says load warnings fire "at
  tenant-configured norm, hard cap optional", but the API uses
  `DEFAULT_WEEKLY_PERIOD_NORM = 30` (`apps/api/apps/academics/teacher_allocations/services.py`),
  so every `load-summary` row's `norm` is that constant and so is the `meta.warnings` ceiling. A
  tenant-configured norm needs a settings home (and the optional hard cap), then `load_warnings`
  and `load-summary` read it; the dashboard already shows the `norm` each row carries, so it needs
  no change.

- **There is no "My allocations" view for a teacher.** §8 has the `teacher` checking "My
  Allocations". The API already narrows the list to the viewer's own rows for an `own`-scope role
  (`scope_own_field = "staff__user_id"`), but the dashboard has only the management screen: it also
  reads the teaching-staff and reference lists, which a teacher may not hold keys for. A read-only
  self-view needs its own route and a sidebar entry for staff, and the §8 link on to the term plan
  once those exist.

- **Nothing warns that a curriculum subject has no teacher.** §12's `coverage-gap` (the T-7
  sweep, "unallocated pairs at T-7 before session start") is already deferred backend-side in
  `apps/academics/notifications.py`, and the allocations screen has no "unallocated" view either:
  nothing lists the section and subject pairs the session's curriculum maps but no current
  allocation covers. It is the allocation-side half of the coverage report in the curriculum
  entries above, and needs the same sweep.

- **`load-summary`'s `allocations` count includes allocations that have not started, its
  `weekly_periods` does not.** `weekly_load_by_staff` adds a row's periods only while it is in
  force today (`effective_from` null or on or before today, and no `effective_to`), but the
  `allocations` count beside it (`load_summary` in `teacher_allocations/viewset.py`) is every
  allocation with no end date, started or not. A teacher lined up for next term therefore reads
  "1 allocation, 0 periods", within the norm. Either count only the in-force rows, matching the
  periods, or return the not-yet-started ones as a figure of their own; both change the
  `TeacherLoadRow` contract, so the dashboard changes in the same commit.

- **The Effective column sorts by `effective_from`, but its cell shows the end date, "Starts …"
  or "Current".** `ALLOCATION_SORT_FIELD` maps the column to `?ordering=effective_from` (the plan's
  choice: a column has one sort key), so the order is not the order of the text it displays: an
  ended row sorts by when it began and reads when it ended, and a row with no start date sorts as
  null. The API also orders by `effective_to`. Sorting on what the cell shows needs an annotated
  field (end date, else start date) on the API, or two columns (Starts, Ends).

- **The icon-only row buttons have an accessible name but no tooltip.** Edit, End, Reinstate and
  Remove on the allocations table (`allocation-columns.tsx`), and Edit and Remove on the
  curriculum table (`curriculum-columns.tsx`), are glyphs with an `aria-label` such as "End Ayesha
  Khan, English, Grade 1 · A"; a sighted user sees a bare pencil, calendar, arrow or bin with
  nothing to hover for its meaning. A `Tooltip` showing the action's short name ("End", "Reinstate")
  on each, shared by both tables, closes the gap without changing the accessible name.

- **The teacher filter loads every teacher the moment the screen opens, and the allocate dialog
  needs the same list.** `useTeachingStaffOptions()` runs in `AllocationFilters`, which is always
  mounted, so every viewer of `/academics/allocations` walks up to 20 pages of `GET /staff`
  (`STAFF_OPTIONS_MAX_PAGES`, 100 rows each) on load. A role without `staff.staff.view` gets a
  silent `403` and an empty teacher filter, and the allocate dialog's teacher picker, which reads
  the same cache entry, is empty for it too. Loading lazily on the first open of either control,
  or a narrower endpoint that returns just `{id, name}` for active teachers and needs only the
  allocation keys, fixes both.

- **`fetchTeachingStaffOptions` hand-rolls a page-number loop.** It walks `GET /staff` by
  `?page=` until `total_pages`, bounded by `STAFF_OPTIONS_MAX_PAGES = 20`
  (`services/modules/staff/staff-service.ts`), because `collectPages` in `packages/api-client`
  follows cursors only. A shared `collectNumberedPages` there would remove this copy and serve the
  next picker that needs every row of a page-numbered list.

- **`fetchCurriculumForClass` reads one page.** The allocate dialog's subject picker takes the
  first `MAX_PAGE_SIZE` (100) rows of `GET /class-subjects` for the class and session, with no
  loop, on the argument that one class's curriculum is never that long. A class with more than 100
  mappings (one per subject per campus override) would silently offer only the first hundred
  subjects; the limit is unchecked.

- **A displaced future-start row reads "Ended <future date>".** A primary lined up to start next
  term and then displaced by a newer one is end-dated at its own start, so its `effective_to` is in
  the future. The Effective column (`allocation-columns.tsx`) shows any `effective_to` as "Ended …",
  so the row says it ended on a date that has not arrived, sits under the Ended filter, and offers
  Reinstate. It wants its own copy when `effective_to` is later than `todayIsoDate()` (for example
  "Replaced before it started"), and probably its own place in the state filter.

- **Displaced primaries leave no audit row.** `_end_date_current_primary`
  (`teacher_allocations/services.py`) end-dates the outgoing primary with a queryset `.update()`,
  which writes no audit entry for it, only for the row the request touched. That was already true
  on create; PATCH now reaches it too (a co-teacher made primary, a slot move) and so does
  Reinstate. Fetching the outgoing rows and recording each through `record_audit` closes it, at the
  cost of a read before the write.

- **A displaced primary teacher is never told.** When a new, reinstated, promoted or reassigned
  primary end-dates the current one (`_end_date_current_primary`,
  `teacher_allocations/services.py`), only the teacher on the row the request wrote is notified
  (`notify_allocation_changed`); the teacher who just lost the slot gets nothing. It is not fixed
  because `academics.allocation-changed`'s copy speaks to the assignee only: both templates read
  "{{ teacher.first_name }}, you are now teaching {{ subject.name }} to {{ section.name }} for
  {{ session.name }}." (subject "Your teaching allocation changed"), so sending it to the displaced
  teacher would tell someone who just lost the slot that they are now teaching it. The catalog
  description says "assigned to, or removed from", which the copy does not do yet. Closing it needs
  wording for the removed teacher (a second template under the same trigger, which §12's "affected
  teacher" covers) and `_end_date_current_primary` returning the rows it end-dates, which means
  fetching them before the `.update()` as the audit entry above also wants; every caller (create,
  Reinstate, promote, slot move, teacher reassignment) then notifies each displaced teacher through
  `notify_allocation_changed`.

- **A future-start replacement primary ends today's primary today.** Allocating, or reinstating, a
  primary that starts next term end-dates the current primary immediately, so nobody is in force
  between now and the start date. A reassignment (changing a current primary's teacher) does not
  have this gap: it takes effect at once and refuses a later start. `tsa_one_primary_per_section_subject` only counts rows with
  `effective_to IS NULL`, so the model cannot say "current until the new one starts". Expressing it
  needs either a constraint over the date range (an exclusion constraint on the section and
  subject with a date range) or holding the replacement in a pending state until its start.

- **The generated `POST` schema for allocations still lists `effective_to`.** Create accepts only a
  `null` there (a date is a `400`), but the request body is the same `TeacherAllocation` serializer
  `PATCH` uses, so the contract shows the field as writable. A typed create-request serializer
  named in `@extend_schema(request=...)` would let the schema say it is `PATCH` only, and the
  generated client types follow.

- **The teacher filter and the teacher picker list active teaching staff only.** Both read
  `fetchTeachingStaffOptions`, which asks `GET /staff` for `employment_status=active`. A teacher
  who has since left cannot be picked in the filter while looking at a closed session whose rows
  still name them; `search` still finds those rows by name. Offering the teachers present in the
  session's own rows (or all employment statuses for the filter alone, keeping the allocate
  picker active-only) closes it.

- **Promotion targets are set one student at a time.** A new batch proposes a class and no
  section, and the decision dialog sets one student's section; there is no "assign this section
  to every selected student" action. A class of forty with two sections is forty dialogs before
  `:execute` can enrol everyone, and the review screen's advisory only counts the gap. A bulk
  action needs a row selection on the decision table and a `PATCH` per selected student (the API
  has no bulk decision endpoint), or one new endpoint taking a student list and a section.

- **One student's graduation cannot be undone in the year they left.** `:revert` undoes a whole
  batch, and refuses once any student in it has a next-session enrolment, which a retained
  student gets when the batch executes. `:enroll` cannot reopen that year either: a student has one
  enrolment per session. The student can only be enrolled in another session. Fixing it needs an
  action that undoes one executed row: reopen its enrolment, with `undo_graduations`'s checks, and
  a status for a batch that is only partly reverted.

- **The promotion proposal is still level-only.** `create_promotion_batch` proposes `promoted`
  one `level` up, or `graduated` at the top, and records `results_available: false` and
  `attendance_available: false`. The examinations and attendance modules are done, but nothing
  reads their published results or attendance percentages, so `retained` and `promoted_on_trial`
  are never proposed, only chosen. The recorded `proposed_decision` and `proposed_to_class_id`
  are where a rule engine's output would land, and the §11 override check already compares
  against them, so building it needs no screen change.

- **There are no per-tenant promotion rule templates.** academics.md §19 recommends a default
  template (pass all core subjects, at least 75% attendance) that a tenant adjusts, and never
  hard-coded criteria. Nothing stores or evaluates one; it is the settings home the results- and
  attendance-based proposal above would read from.

- **A class teacher cannot see only their own section's promotions.** §4 grants
  `academics.promotion.view` to `class_teacher` for "own section", but the batch viewsets set no
  `scope_own_field` (the allocations list does, as `staff__user_id`), so a holder of the key sees
  every batch and every student in it, and the dashboard shows whatever the API sends. Narrowing
  it needs a scope rule over the section each student was enrolled in, in the API first.

- **Two promotion notifications are not sent.** `promotion-input-request` (§7.2 step D: asking the
  class teacher for remarks and borderline flags) needs a task or inbox surface for teachers that
  does not exist. The guardian-facing `promotion-outcome` (§12's per-student note) is not sent
  either: the trigger that exists tells the preparer the approval decision, and nothing tells a
  guardian that a student was promoted, retained or graduated once the batch executes, because
  this module owns no rule for resolving a student's guardians. Both are noted in
  `apps/academics/notifications.py`.

- **A partly failed execute leaves a batch with no status.** A batch whose students did not all
  succeed has mixed row statuses (the enrolled ones `executed`, the failed ones still `approved`)
  and no status of its own, and `retrieve` reports the first row's (rows are ordered by
  `student_id`). So the header reads Executed whenever the lowest-id student succeeded, and
  Execute is never offered again; when that student failed it reads Approved, and the review
  screen holds Execute disabled once a job has succeeded (`hasSucceeded`), which a reload undoes
  only while that first row is still approved. A reload is therefore not a reliable way back to
  §11's re-execute retry. The backend needs a defined status for a mixed batch (or per-row
  state in the detail); the list already shows such a batch as one row per status.

- **A student who fails execute for a missing section cannot be recovered inside the promotion
  workflow.** Decision edits are draft-only (`viewset.py`), a partly executed batch cannot be
  rejected (`reject_batch` needs every row `pending_approval`) or reverted once next-session
  enrollments exist, and a new batch for the same class and sessions is refused while one is not
  reverted, so the failed student's section can never be set and re-running execute cannot fix
  them. The review screen says so in `approved` (sections can no longer be set; revert and
  create a new batch), which is only possible before anyone was enrolled. It needs a design: a
  per-row retry or edit after a partial execute, or enrolling the student directly in
  student-management.

- **Reloading mid-execute loses the job.** The job id lives in `usePromotionExecution`'s state, so
  a reload (or opening the batch in another tab) while the run is in progress offers Execute
  again. A second run is safe, but it reports most students as skipped ("already executed") and
  hides the first run's report. Keeping the job id per batch in `sessionStorage`, and resuming the
  poll on mount, would bring the report back.

- **The execute report's `reason` and `error` are English in every locale.** `execute_batch`
  now sends an API error's plain message (and a generic line for anything unexpected, logged
  server-side), and a skipped row's `reason` is a plain server string too, but both are written
  in English whatever the viewer's language. A backend that sends a code and a message per
  failure would let the report translate the code and keep the message as detail.

- **The promotion screens repeat a few things the allocation screens already have.**
  `PROMOTION_EMPTY_CELL` and `EmptyCell` (`promotion-decision-columns.tsx`) duplicate
  `ALLOCATION_EMPTY_CELL` and its markup in `allocation-columns.tsx`: one shared cell would serve
  both. The `permissionsUnknownTitle` ternary in the toolbars is now in five copies (curriculum,
  allocations, promotions, students, staff) and the Card, `ScrollArea` and `CardTable` shell around
  a `DataGrid` in six. `HTTP_STATUS_CONFLICT` plus an `instanceof` check (`use-promotion-batch-cache.ts`)
  could be an `isConflict` getter on `ApiError` beside `isNotFound`. Each moves onto its shared
  piece the next time its file is touched.

- **The promotion screens' Urdu strings were written without a native reader.** The
  `academics.promotions.*` keys in `apps/dashboard/messages/ur.json` have been checked for parity
  and ICU syntax, not for wording; the transition confirmations, the report lines and the
  missing-section advisories (draft and approved) in particular need a review by a native
  speaker. The curriculum clone result (`academics.curriculum.clone.result`) was written the same
  way.

- **The job-poll "refused / stalled / active" logic is in three copies.** `isPollRefused` (a
  non-transient poll error) and the active/stalled derivation sit in `use-promotion-execution.ts`,
  `hooks/use-job-file-download.ts` and `components/bulk-import-dialog.tsx`. Hoist them into
  `useJobPolling` so a fourth job screen does not copy them again.

- **Three promotions test files are over 400 lines.** `promotion-batch-table.test.tsx`,
  `promotions-helper.test.ts` and `promotion-batch-actions.test.tsx` want splitting at their
  `describe` seams (rows, URL and filters, New batch for the table; one file per helper group
  for the helpers; the matrix, the advisory and the execution report for the actions). Tests
  are not size-linted, so it waits for a calmer moment than a review round.

- **Submit does not re-check a recorded promotion target.** `:submit` compares a row against the
  proposal recorded at creation without checking that the recorded target class is still active: a
  class deactivated between creation and execution is first caught when `:execute` fails that
  student. (`next_class_for` stepping over a deactivated level is fixed: ADR-0064.)

- **An undecided class is decided one student at a time.** When the next level's class is switched
  off or missing, every student of the batch needs a decision and a reason of their own; a bulk
  "same decision for all" action would help a school that retired its top class.

- **Reading a promotion batch costs a handful of small queries, unguarded.** The decision
  `PATCH` (`/student-promotions/{id}/decisions/{student_id}`) answers the full decision row, which
  lazy-loads about eight small relation reads for its name fields (one row, so not an N+1), and no
  promotions test counts queries, so `retrieve`'s cost can grow unnoticed. The submit check's
  legacy fallback costs two queries per distinct from-class for a draft created before the
  proposal was recorded. A `select_related` on the PATCH queryset and an `assertNumQueries` on
  `retrieve` close the first two; the fallback goes away with the last pre-recording draft.

- **Nothing pins that a whole sidebar row is clickable.** Jest runs in jsdom, which has no layout,
  so it cannot measure a click area; the child-row fix (the link stretches over its row) was
  checked in a browser only. A Playwright spec that clicks the empty end of a child row, such as
  the space beside "Curriculum", and expects the route to change would pin it. Top-level items
  (Students, Staff) grow their link but leave the row's side padding as a dead strip of a few
  pixels; the same stretched link would close it.

- **Two dropdowns still open blank when their list is empty.** `SelectContent` now takes an
  `emptyMessage` (translated by the caller; `packages/ui` has no i18n), and the form select field,
  the session picker and the student enroll, class and section, transfer and create-profile
  dropdowns pass `common.noOptions`. The guardian picker's search-result list and the campus
  select in the staff form dialog do not yet: the staff dialog gets its text through a different
  path than the others, so it needs its own wiring. Selects with a fixed list (gender, status)
  can never be empty and need nothing.

- **No shared status-badge primitive yet.** `AttendanceStatusBadge`
  (`apps/dashboard/src/features/attendance/attendance-status.tsx`) and academics'
  `PromotionStatusBadge` (`apps/dashboard/src/features/academics/promotions/promotion-status-badge.tsx`)
  repeat one pattern: a status maps to a `Badge` variant, a mark (an icon; a dot for promotions)
  and a translated label, so a status is never told by colour alone. A shared primitive (a status
  → `{ variant, icon, label }` map rendered by one badge) would serve both and the next module's
  statuses, but it changes two modules' screens and their tests at once, so it belongs in its own
  PR rather than in attendance PR A's review fixes.

## Fees dashboard (staff screens)

- **A refund's ledger entry ignores the method it was paid out by (known defect).** `process_refund`
  posts to the original payment's account, so a bank payment refunded in cash is taken off the bank
  account and the cash account stays too high. The collection report shows it under cash
  ([ADR-0075](decisions/0075-fee-reports-today-and-refunds.md)). The fix posts the credit to the
  method's own account, and needs a decision on refunds already posted.
- **No aging report for a past date.** Balances are kept only as they are now. Working out a past one
  needs a dated history of cancelled invoices and waived fines. The trial balance reads dated ledger
  entries and serves the year end.
- **Expenses approved without a payment method before ADR-0076 stay credited to the bank.** Those paid
  in cash leave the ledger with too much cash and too little in the bank. No screen lists them; the
  follow-up is a one-off list of approved and paid expenses with no `payment_method`, for finance to
  reverse. Finance then records a hand-entered one again. One that a module sent is sent again from
  that module with `:post-expense`, and the approver chooses the method; recording it in finance too
  would count the bill twice ([ADR-0076](decisions/0076-expense-payment-method-at-approval.md)).
- **Portal money shows `formatDecimal` (no fixed decimals).** The portal fees screens print
  "1,500" for "1500.00"; switch them to `formatMoney` (`src/lib/format-decimal.ts`), which the
  staff Fees screens use.
- **A `school_admin` authors structures but cannot pick an income account.** `school_admin` holds
  `fees.fee-structure.create|update` but not `fees.ledger.view`, so New and Edit fee head are
  hidden for it (the income-account picker reads the ledger). A narrow income-account read for
  structure authors is the follow-up.
- **A student who leaves during an invoice run can still be invoiced.** `generate_invoices` locks the
  students and reads their enrollments again only when a charge source applies (transport today).
  Without one, a student deleted or withdrawn after the first read still gets that run's invoice.
  Fix: take the locks and read again in every run. Until then, cancel that invoice.
- **No currency symbol.** Staff amounts show the number only. Put `currency` on the tenant in
  `/auth/me`, then show it beside the amounts.
- **No client feature-flag gating.** The dashboard does not read `module.fees_finance`; a tenant
  with it off gets the API's `module_disabled` 403, whose message the load-error card shows.
- **Structure clone (§6).** An active structure is fixed and §6's answer is "clone and edit the
  copy", but there is no clone endpoint, so the dashboard offers none.
- **`PATCH /fee-invoices/{id}` can rewrite an issued invoice's header.** It accepts the student, the
  session, the dates and the label, so an invoice can move to another student, and a one-off
  invoice's title, which stops a second bill, can change. No screen calls it. It should refuse all of
  that once the invoice is issued.
- **A one-off invoice's title is not on the reminder, the receipt or the voucher.** The family sees it
  on the invoice page in the portal, and the staff in the invoice list.
- **One-off invoices are for one student at a time.** Billing a trip to a class means one each, or a
  fee structure for it.
- **The invoice page reads discounts and fines from the invoice's own lines.** It does not link a
  line to the grant or fine behind it. The `discounts` and `fines` services now exist (PR B's
  Grants screens), but linking is deferred: `/discounts` and `/fines` filter by student, not by
  invoice, so the page cannot ask for just this invoice's records.
- **The invoice's receipts are shown as numbers on its payments.** `GET /receipts` filters by
  payment, not invoice, so the page lists each payment's `receipt_no` and offers no receipt
  download; receipts download from the Payments page's Receipts tab (PR C).
- **A settlement import lists its exceptions, not the rows it matched.** The API keeps matched rows
  in `voucher_settlement_rows` but exposes no endpoint for them, so the import sheet shows the
  matched count and the exception rows. A `GET /voucher-collection-imports/{id}/rows` would let
  it list the payments each import posted.
- **The settlement import accepts one CSV layout.** The server's only adapter is the neutral
  `GenericCsvAdapter` (`consumer_number,transaction_reference,amount,paid_on`), registered for
  all three providers, so the upload dialog does not name a provider-specific layout; it hints
  "a CSV file from the provider". A real per-provider layout replaces one registration line
  server-side and the hint here.
- **A voucher run has no thermal layout and is one period and one provider at a time.** The A4 PDF
  suits a period's printing; a single voucher still prints at 80 mm. A run over 500 invoices is
  split by class or section by hand. The section list does not name the campus, so a class with a
  section "A" at two campuses shows "A" twice. When the download itself fails, the result has no
  "Download again": printing the period again gives the same vouchers.
- **An expense's receipt attachment has no screen.** `Expense.receipt_file` is on the wire, but
  the Expenses form takes no file: attaching one needs a `/files` upload with the purpose
  `fees.expense-receipt` wired into the form (and a download link on the row), as the student documents do. Expenses are recorded
  without a receipt until then. The server half of the link exists: `GET /expenses/{id}/receipt`
  returns the download URL, for receipts another module attached too (ADR-0046).
- **An approved budget is not editable from the dashboard.** The server allows it; the screen offers
  Edit only on a draft (ruling in the module doc §20), so a change to an approved figure has no
  path. A "revise" flow (a new draft that supersedes the approved one) would be the follow-up.
- **Refunds are requested only from an invoice's payment row.** The Refunds tab lists and decides;
  a request needs its payment, which the invoice page lists. There is no payment detail page to
  request from.
- **`finance-summary`'s `meta` is untyped in the contract.** `GET /reports/finance-summary`
  returns `meta` (`kind`, `row_count`, `date_from`, `date_to`) from `ReportMetaSerializer`, but its
  OpenAPI response is the polymorphic row list alone, which a serializer envelope cannot wrap, so
  the client reads `meta` as untyped (a 422's `meta.row_limit` is read the same way). The student
  statement's envelope is typed (`StudentLedgerEnvelope`). A custom response schema for the
  polymorphic list plus `meta` would close it.
- **CAPTCHA follow-ups** ([ADR-0041](decisions/0041-captcha-verifier.md)).
  - **The contact form does not require a CAPTCHA.** It keeps its throttles, honeypot and `Origin` check; opting in is `require_captcha` plus the widget on the renderer's form.
  - **Provisioning each school's hostname through Cloudflare's widget API.** One widget on the platform apex covers every `<slug>.<PLATFORM_DOMAIN>` host, and custom-domain schools apply on that subdomain, so nothing needs it yet.
- **Public-upload content checks** ([ADR-0043](decisions/0043-public-uploads-presigned-post.md)). `:confirm` checks that the object exists and its size, not its content.
  - **Magic-byte check on `:confirm`.** Read the first bytes and compare them with the declared MIME type; until then a file named `.pdf` may be anything.
  - **AV scanning.** No scanner is in the stack, so `quarantined` stays unreachable and `files.av_scanned_at` stays null. Public uploads are the first files with no signed-in owner, which makes this more pressing.
  - **Swept pending uploads keep their bytes for 90 days.** The uploads bucket is versioned, so the sweep's `delete_object` only adds a delete marker and the object stays as a noncurrent version until the noncurrent lifecycle rule (90 days in production, 30 in staging) expires it. Accepted over granting the app role `s3:DeleteObjectVersion`, which would let it destroy version history. The public upload caps count live pending slots (PR D).
  - **`copy_file` does not check the `storage_gb` quota.** It is server-side work during enrolment, as `create_ready_file` is; refusing it would block an enrolment on a storage limit.
- **Admissions, what PRs B and C leave out** (plan `docs/superpowers/plans/2026-12-09-admissions.md`). Each item is written here by the PR that skips it, and deleted by the one that ships it.
  - **One phone region for every school.** `core/contacts/phones.py` normalises to E.164 with `settings.PHONE_DEFAULT_REGION` (`PK`), because tenants have no country field. A school outside Pakistan gets local numbers read as Pakistani. The follow-up is a per-tenant country, read by `normalize_phone`, before onboarding a school elsewhere.
  - **Admissions still has its own number-pattern helper.** Admissions and certificates each extracted one. `core/tenancy/number_patterns.py` is the shared one ([ADR-0047](decisions/0047-shared-approval-chains-and-number-patterns.md)); students, staff, fees, notices and certificates use it. `core/tenancy/numbering.py` is left for `admissions/numbering.py` and `admissions/public/services.py`. Move those two over with their numbering tests unchanged, since live counters are stored under the series strings, then delete it.
  - **No applicant notice when an interview is cancelled.** §12 has no template for it, so `:cancel` (and the cancel a `:withdraw` makes) tells nobody; the interviewer and the applicant learn it from the dashboard or the school. The interview reminder (C5) did not add one: a template and trigger for it are the follow-up.
  - **An interviewer needs a portal login.** `schedule_interview` books only a staff member with an active user account (`staff.user_id`), so the interviewer can be told in-app. A school whose interviewers have no login cannot book them; the follow-up is an email-only interviewer through `staff.email`.
  - **A return's comment lives only on the audit entry.** `admission_decisions` has no column for it, so the drafter reads why a decision came back from the audit trail, and nobody is notified of a return (§12 has no trigger). A `return_comment` column and a drafter notice are the follow-up, with the dashboard's decision screens (PR F).
  - **Withdrawing leaves a pending decision open.** `:withdraw` does not touch a `pending_approval` decision; it can no longer be approved (409, the application left `decision_pending`), and an approver closes it with `:return`, which then leaves the application withdrawn.
  - **The decision-outcome email's next step is built in Python.** `notifications._next_step` writes the offer deadline or waitlist place as one English sentence into `decision.next_step`, because templates have no conditionals; a school override cannot reword that sentence or translate it.
  - **A `seats_target` PATCH races an approval.** `approve_decision` reads the campaign's `seats_target` under `lock_campaign_seats`, but `update_campaign` does not take that lock, so a PATCH lowering the target while an approval is in flight is last-write-wins: the approval can pass against the old target. The fix is for campaign update to take `lock_campaign_seats` before writing `seats_target`.
  - **Staff notices follow role slugs, not permissions.** `core.notifications.services.role_recipients` matches role slugs (`permissions.APPROVERS`, `APPLICATION_STAFF_ROLES`), so a custom role granted `admissions.decision.approve` gets no `admissions.decision-pending`, and a default role stripped of the key still does. The follow-up is a recipient resolver over permission holders (key plus record scope).
  - **An enrollment rolled back after it returns can orphan its copied documents.** `enroll_applicant` deletes the objects `copy_file` made when anything inside it fails, but under `ATOMIC_REQUESTS` the request's own transaction can still roll back after the service returns (the response failing to render, an idempotency record failing to write), and then the copied `student.document` objects stay in the bucket with no row. The follow-up is an orphan sweep comparing stored keys with `files` rows, or `transaction.on_commit`-driven promotion of copies written as pending (ADR-0043 §7).
  - **Guardian phones are stored as typed.** `create_guardian` and `POST /guardians` keep the phone as entered, so `/guardian-candidates` narrows on the last seven digits in SQL and normalises each match in Python. Storing guardian phones in E.164 (with a backfill) would make the match an indexed equality.
  - **`:enroll` checks one student-management key.** D11 runs the handoff under `admissions.application.enroll` plus `students.student.create`. It does not also check `students.guardian.create`, `students.enrollment.enroll` or `students.document.create`, although it creates a guardian, an enrollment and documents in the caller's name. A role holding the two keys but not those can therefore create them through `:enroll`. The follow-up is to list those keys in `also_required_permissions["enroll"]` once the default roles are checked to hold them.
  - **The dashboard copies the D12 form limits by hand.** `form_schema` is a `JSONField`, so the generated contract types it `unknown`, and `apps/dashboard/src/services/shared/admissions-form.ts` restates the field types, the 30-field cap, the byte budgets and the label, option and key lengths from `apps/api/apps/admissions/form_schema.py`. A change on one side alone is caught only by a server 400 at save. The fix is to type `form_schema` with a nested DRF serializer (`fields` a list capped by `max_length`, each `type` a `ChoiceField`, each string bounded by `max_length`), so OpenAPI carries the enum and the bounds, and the dashboard reads them from `ApiSchemas` instead.
  - **The convert dialog lists every active campus.** A school-wide campaign asks for the application's campus, and the dashboard cannot narrow the list to the caller's reach under `admissions.lead.convert`: `/auth/me` returns roles with their scopes, not the campuses each key reaches. The API refuses an outside campus with a 400 on `campus_id`, shown under the picker. A per-key reach in `/auth/me` (or a `campuses?reachable_for=<key>` filter) would let the picker show only what will be accepted.
  - **The application form, what it leaves out** (`application-create-dialog.tsx`, `application-edit-dialog.tsx`).
    - It lists every active campus, as the convert dialog does; the API refuses one outside the caller's reach.
    - A campaign manager cannot enter an application outside the campaign's dates from it, though the API allows that (without a reason; `:submit` asks for one).
    - Changing the guardian's email does not send the tracking link to the new address. The form says to reissue it.
    - An answer to a question since removed from the campaign is dropped the next time an answer is edited, because the API refuses an unknown key.
    - Its Urdu text needs a native reader.
  - **An application edit's audit entry can hold an out-of-date `before`.** `perform_update` (`applications/viewset.py`) serializes the row before `update_application` locks it, so an edit that commits in between is missing from `before`. Read it inside the lock. The entries also hold the applicant's and guardian's personal data in full; decide what they should keep.
  - **No "New lead" form.** Leads come from converting an enquiry or from the import; `POST /leads` has no dashboard form yet, so a lead with no enquiry behind it is entered through the import.
  - **The handoff's student-management rows have no audit entries of their own.** The student, guardian, guardian link, emergency contact, enrollment and document rows `enroll_applicant` creates are written through services that leave auditing to their views, so the only trail is the decision's `enroll` entry (with `student_id` and `guardian_created`). The follow-up is a `record_audit` call per created row (or a service-level audit hook in student-management), so the student's own history shows how it was created.
  - **A campus-scoped enroller cannot pick an unlinked guardian.** Guardians reach a campus scope only through their students' campuses (`GUARDIAN_SCOPE`), so a guardian with no student yet is visible only to a school-wide `students.guardian.view`; a campus-scoped enroller sends `new_guardian` instead, which can duplicate that guardian.
  - **Campaign performance does not group by source.** §13.2 gives one row per campaign, and `source` only filters it. A per-(campaign, source) grouping is the follow-up, with seat target and seat fill staying per campaign, since seats have no source.
  - **An export download does not re-check record scope.** `/reports/admissions-exports/{job_id}:download` authorizes on the job's `created_by` and `admissions.report.export`, not on the campus scope the file was built under, so a user whose scope was narrowed since can still download the older, wider file. A ready export file never expires, so this lasts as long as the file does. The follow-up is to store the scope on the job and refuse a download the current scope no longer covers, or to give export files a retention limit.
  - **The application fee (D1).** `admission_campaigns.application_fee` is stored and shown, but nothing invoices it: no fee-finance invoice on submit, no payment gate before a decision (§11), `applications.application_fee_invoice_id` stays null, and campaign performance has no fee income (§13.2). The module doc marks §5.4, §7.1's fee branch, §11 and §13.2 deferred. The follow-up is the fee work: an invoice through fees-finance's services on submit, the gate in `draft_decision`, and an income column read from fees-finance.
  - **No lead score band in the lead pipeline (D4).** `leads.lead_score` stays null until AI-ADM-01 ships, so §13.3's score band is left out of the report and lists sort by follow-up date. It is a grouping column to add with the scorer.
  - **Campaign seat fill in the reports is campaign-wide.** A campus-scoped reader sees a school-wide campaign's `seats_filled` across every campus, as the campaign list shows it, because seats belong to the campaign. A per-campus seat target would need a per-campus split of `seats_target` first.
  - **No job enforces the 12-month `notifications`/`delivery_logs` retention** (`database-architecture.md` §5). Applicant notifications have no working cleanup either: `soft_delete_application` would soft-delete their rows with the application (ADR-0042 §8), but no route or job calls it yet, so that cleanup never runs today. When a caller exists, the `delivery_logs` rows under them will still stay until a retention purge, or a hard delete's `ON DELETE CASCADE`, removes them.
  - **Two concurrent public writes with one `Idempotency-Key` can both run.** `replay_or_execute` is check-then-store, so two requests carrying the same key that arrive together each miss the record and each run `execute()`: the enquiry form (admissions PR D) can store the same enquiry twice. The same holds for every endpoint behind it, not only admissions. A client retry after a timeout still replays. The follow-up is to reserve the key before executing (insert it first, under its unique constraint) in `core/idempotency/services.py`.
  - **The interviewer picker can offer a disabled account.** `/staff` carries `user_id` but not whether the account is active, so such a person is listed and `schedule_interview` refuses them. The follow-up is an account-state field or filter on `/staff`.
  - **A chunked or length-less public body is a 400, not a 413.** `json_body` refuses a declared `Content-Length` over the cap with 413, but a request with no `Content-Length` (chunked transfer) is answered 400 instead, so a client cannot tell an oversized body from a malformed one. The browser forms always send a length. The follow-up is to bound the read the same way when the length is absent and answer 413.
  - **The public apply form does not take a campus.** `POST applications` places the application on the campaign's campus, or on none when the campaign spans campuses; staff set it later. A school whose campaigns span campuses may want the parent to choose, which needs a public campus list.
  - **The tracking page reads a 400 on an emailed link as a passing failure.** A `#l=` value the API rejects as malformed (400) shows "could not load" with "Try again", which can never succeed. The follow-up is to treat that 400 like a missing link and show the `noLink` state with its request-link form. Deferred with the reviewer's agreement.
  - **`:request-link` has no per-school or per-application bucket.** It is bounded by the CAPTCHA and 5/min per IP. Each matching request mints a new link and so voids the previous one, so someone who knows both the application number and the guardian's email can keep a parent's emailed link from working; the parent can still recover at the desk (`:reissue-token`). The follow-up is a per-application cool-down in `tasks.send_tracking_link`.
  - **Enroll cannot override a full section.** The dashboard always sends `capacity_override_reason` as `""`. When the section is full, `school_organization/services.py` raises a plain `DomainRuleViolation` with no error code, so the dialog shows the message but cannot know to reveal an override field. The follow-up is a distinct code (like `seat_target_exceeded`) the dialog can key on.
  - **The enroll success link is a name search.** It opens `/students?search=<name>` because there is no per-student route yet; the decision's `enrolled_student_id` is not shown. A per-student route would let the link and the queue row point at the student.
  - **The interviews list is latest first, not "upcoming first".** `/interviews` has no "from now" filter, so the screen orders by `-scheduled_at` and pages. A `scheduled_from` filter (with a regenerated contract) would let a day-by-day agenda start at today.
  - **The interview pickers hold one page.** `use-interview-options.ts` reads the first 100 staff and the first 100 applications under review, and the bookable status (`under_review`) is a constant checked against the generated enum, not a server filter. The staff list is not narrowed to people with an active portal account, which the API requires. A searchable, paged picker and a server-side "bookable" filter on `/applications` and `/staff` are the follow-up.
  - **The interviewer picker is empty when `/staff` fails.** `use-interview-options.ts` reads `/staff`, which a custom role without `staff.staff.view` cannot, and the schedule dialog then offers nothing and says nothing. The follow-up is a load error on the picker, or an interviewer list served under the interview permissions.
  - **The decisions and interviews lists repeat the same scaffolding.** `decisions-list.tsx` and `interviews-list.tsx` each wire the status filter, paging, loading, error and empty states and the row-action dialogs. A shared queue-list component is the follow-up.
  - **The interviews, decisions and reports Urdu strings need native review.** The `ur.json` text for these three screens was written without a native reader, and the `grandparent` relationship label is ambiguous. The reports' column headers (`admissions.reports.columns`) and the funnel stage names were translated word for word.
  - **Tabular imports have no row-count cap.** `core/imports/tabular.py` caps the file at 5 MB but not the number of rows, and the bulk-import dialog renders every per-row error unpaginated. The follow-up is a row cap in `core/imports` and a paginated or truncated error list.
  - **A finished import job keeps the raw file.** The lead import stores the upload, with its personal data, as `content_base64` in `BackgroundJob.payload`, and it stays there until the daily sweep after it turns 24 hours old (`clear_stale_import_files`; a failed job drops it at once). Only the student import removes it as the job starts. The attendance, staff, leads, marks and settlement imports also start with `mark_running`, so one delivered after the sweep has failed its job runs again and fails without its file. A settlement import whose worker died has a failed job but a `VoucherCollectionImport` still `processing`. The follow-up is to move the other importers to `claim_import_job`, and to fail that record with its job.
  - **The dashboard copies the lead stage and convert rules.** `services/modules/admissions/leads/leads-constant.ts` and `leads-helper.ts` restate which stages a PATCH may set and which rows may be edited or converted, so a server rule change leaves a button that is refused, or hides one that would work. The fix is server-side: a read-only `allowed_actions` on each lead, as admission decisions carry, kept out of the audit serializer (`LeadAuditSerializer`).
  - **`expire_pending_uploads` takes the oldest 500 per run.** `core/files/tasks.py` reads the oldest `SWEEP_BATCH_SIZE` (500) expired pending uploads per tenant per tick, and a row whose storage delete fails rolls back to pending and stays among the oldest, so 500 rows whose delete keeps failing starve newer rows of the sweep. The follow-up is to skip or back off rows that failed recently (an attempt count or last-attempt column), or to page past them within a run.
  - **The reports screen offers the register to users who cannot read it.** `GET /reports/admissions-application-register` also needs `admissions.application.view`, but `features/admissions/reports/report-form.tsx` lists all six kinds to every holder of `admissions.report.view`, so a user without the application key (only a custom role, since every default report reader holds it) picks the register and gets the 403 as a load error. The follow-up is to leave the kind out of the picker without that key.
- **Reports show a cashier or approver as an 8-character user id.** The collection by cashier, the
  expense register's approver and the grant register's approver print the id prefix (the full id
  in a tooltip) because the fees screens have no read path that returns a staff member's name.
  A name on those rows, or a staff lookup the screens may call, is the follow-up.
- **Fee postings and statement lines are dated in UTC.** A payment, refund or reversal posts to the
  ledger with `entry_date=timezone.localdate()` (`services.py`), and `reports.student_ledger` dates
  payment and refund lines with `.date()`. Before 05:00 in Karachi both fall on the day before, so
  income and expense and the trial balance can put a payment or a refund in another day, or month,
  than the collection report does ([ADR-0075](decisions/0075-fee-reports-today-and-refunds.md)). Posted entries are never edited, so the follow-up can only correct new ones.
  A voucher's last day, the nightly expiry and a voucher run read the same UTC date; move all three together.
- **The generate dialog has its own job hook.** `use-generate-invoices.ts` exists because
  `features/exams/use-exam-job.ts` keeps one idempotency key across form edits; a generic `hooks/`
  job-start hook would serve both.

## hr-leave

Deliberately not built in the hr-leave plan (decision 16; [`03-modules/hr-leave.md`](03-modules/hr-leave.md) §19 and §20).

- **Negative balance.** Paid leave without enough balance is refused; borrowing against future accrual is not offered.
- **Probation rules.** No per-policy probation period before leave accrues or may be taken.
- **Delegation.** No out-of-office routing of approvals; HR's `:reassign` is the way out when an assignee is away or gone.
- **Encashment.** No paying out unused leave.
- **Compensatory off.** Not automated; HR credits it with `:adjust`.
- **The "certificate beyond N days" threshold.** A medical certificate is not required automatically after a number of days.
- **Partial approval.** An approver cannot trim a request's dates.
- **Editing a pending request.** The requester cancels and resubmits.
- **Opening-balance CSV import.** HR sets opening balances with `:adjust`.
- **AI-HRL-02 forecasting.** The high-absence-day forecast is deferred; only the per-request coverage warning ships.
- **`hr.lop-notice` and the LOP freeze.** Freezing at the payroll run and the LOP notice wait for payroll.
- **Per-school run times for the hr-leave beat.** The beat runs at fixed UTC times (accrual 04:30, year close 04:50, escalation reminders 05:00, coverage notices 05:10). Each run reads "today" as the school's date, so it acts on the right day, but at the wrong local hour for a school far from UTC: for a UTC-6 to UTC-10 school the 05:10 coverage run lands at 21:00-23:00 on the previous local evening, and year close and accrual lag the local midnight by hours. The standard fix is an hourly sweep that processes a school only when its local hour equals the target hour. Launch is Pakistan-only (UTC+5, so the runs land at 09:30-10:10 local), so it is deferred.
- **Year close beyond 800 days.** The daily sweep looks back 800 days; an older unclosed year is closed by hand with `POST /leave-balances:year-close`.
- **Guarding a session date edit that moves a leave year.** On the `session` basis, editing an academic session's dates after balances exist moves the leave year; the next accrual then opens a second balance for the new `period_start` with the full quota, and the carries of the two periods overwrite each other. `PATCH /hr-settings` refuses a leave year rule change once any balance exists, but a session edit is not guarded: that guard belongs in academics (refuse moving a session's start or end while `leave_balances` hold its period), through a hook hr_leave registers, as the attendance disable guard does.
- **Effective-dated leave-year switch.** The leave year rule is set once, before the first balance opens; after that `PATCH /hr-settings` refuses a change (422) and support changes it by hand. A switch that takes effect from the next year start (stored with its effective date, the current year closing under the old rule) is not built.
- **The first-balance race on the leave year lock (out of scope).** The lock checks that no balance exists without locking against accrual, so a `PATCH /hr-settings` that changes the rule can commit in the same moment the first accrual opens a balance under the old rule. The window is one accrual run on the day a school is set up; closing it would mean taking the settings row lock in accrual too.
- Pre-existing (attendance): the student leave submit path passes `uploaded_by=None` for callers other than students and guardians, so a staff account linked to a child can attach another family's `attendance.leave-attachment` file by UUID (L142).
- **Staff history: changes made outside `PATCH /staff/{id}`.** Designation and department events come from that endpoint's audit rows; a change by import, or before auditing, is not on the timeline.
- **Concurrent `/hr-settings` saves (PR F).** The settings screen PATCHes the whole object and the route has no ETag / `If-Match` (or `expected_updated_at`) check, so two admins saving at once overwrite each other: the last save wins. A 409 on a stale version would fix it.
- **A separate confirmation step for year close (PR F).** "Close leave year" starts the job on submit of its one dialog (the last day of the year); there is no second "are you sure" step. The close is idempotent per year and the server refuses a date that is not a leave year's end.

### PR B (staff leave requests and approval)

Left out of PR B's final review fix wave, each named so it is not rediscovered.

- **Per-approver queries in the step rule.** `steps.eligible_user_ids` calls `approver_for` once per candidate, and `decision_recipients` / `hr_recipients` call `scopes_for` once per `.manage` holder. `:bulk-approve` repeats both per request. Batching them needs one roles-and-scopes read for a set of users, which `core.rbac` does not offer yet.
- **`decidable_request_ids` runs twice with `?awaiting_me`.** Once for the visible set and once for the filter. Passing the first result through to the filter is a small refactor of the filter set.
- **"Step N of M" counts skipped steps.** The intermediate `hr.leave-decided` notice numbers steps by level, so a skipped step still counts in M.
- **No test of the `IntegrityError` retry in `_apply_approved_staff_leave`.** It needs a real conflicting insert between the read and the write (L140), which a `TestCase` cannot stage without a second connection.
- **No test of an `on_step_current` callback that writes with `.update()`.** `move_to_next_pending_step` re-reads `decision` after the callback, so it would work, but nothing proves it.
- **The student submit path reads `days_count` twice.** Harmless; folding the two reads is a cleanup.

### PR C (reminders, LOP, staff history and reports)

- **Designation and department names with `module.staff` off.** The staff history still shows designation and department change events, with their names, while staff-management is off; the names come from the staff record's own audit rows, not from staff-management's endpoints. Kept by ruling.
- **§13 item 5's payslip reconciliation.** The `lop` report gives the per-period unpaid days; reconciling them against payslips waits for payroll.
- **C1: the reminder dedupe is check-then-insert.** Two workers running the same sweep at once can both pass the "already notified" check and both send. A missed beat day is not caught up. `days_waiting` in the escalation notice is untested, and so is a subject with no `reports_to` (coverage then goes to HR only).
- **C2: LOP and history dates use the server time zone,** not the school's. The view-level query count of `GET /lop-summary` and `GET /staff/{id}/history` has no test.
- **Sweep N+1 (extends the PR B "Per-approver queries in the step rule" item).** The escalation sweep calls `eligible_user_ids` per due step and `hr_recipients` per request; the coverage sweep calls `manager_user_id` and `hr_recipients` per request.
- **Report filter ids.** An unknown or other-school `campus`, `department`, `designation`, `leave_type` or `staff` id returns 200 `[]`, not 404. Kept: the empty answer reveals nothing about whether a record exists, and attendance's reports do the same. The reason is consistency with attendance only.
- **Staff-history `detail` is untyped in the client.** The `staff-history` report row's `detail` is a plain `JSONField`, so the generated client types it as an open object; `GET /staff/{id}/history` types each event's detail per kind (ADR-0022).

### PR D (AI-HRL-03 report summaries)

- **SQL per-kind aggregation for summaries.** The summary facts are built in Python from every report row, so `:summarize` refuses more than `SYNCHRONOUS_ROW_LIMIT` (2000) rows with a 422 asking for narrower filters. Aggregating each kind's facts and per-person table in SQL would let a large school summarise a whole term without narrowing.
- **Anomaly-threshold overrides cannot be cleared through `PATCH /hr-settings`.** `anomaly_rules` merges the keys it is sent, and a null is refused, so a school that set `lateness_min_marks` cannot return it to the named default except by setting the default's value. Revisit when a school asks to reset a threshold, or when the settings screen gets a "reset to default" control.
- **`LATENESS_MIN_PEER_MARKS` is also the write bound of `lateness_min_marks`.** The statistical minimum (a standard deviation needs two values) and the lowest threshold a school may set are one constant (`settings/services.LATENESS_MIN_MARKS_MIN`). Revisit when either needs to change without the other.
- **AI-HRL-02 coverage counts approved leave only.** A pending request for the same day does not lower the ratio, so two pending requests in one department each look safe on their own. Revisit when an approver reports approving into a gap that pending leave already made, or when the high-absence-day forecast is built.
- **The `lateness_min_peers` floor is 2.** A school may set 2, where the comparison is against two colleagues' own lateness; the default of 3 is the privacy line §14 states. Revisit when a school asks for 2, or before AI-HRL-01 leaves default-off.
- **`core/ai/context.py` has no direct tests.** `downsample`, `input_digest` and `report_context` are covered only through `fees` and `hr_leave` summaries. Revisit when a third AI feature uses them, or when any of the three changes.
- **Coverage head-count and calendar can disagree across campuses (M5).** The department head-count spans every campus, but the working days come from the subject's campus calendar, so a holiday on another campus counts its staff as present. Revisit when a department spans campuses with different calendars at a real school.
- **Lateness peers include exited staff (M6).** The AI-HRL-01 peer group reads every late mark in the window, so a colleague who has since left still shapes the department norm. Revisit when a school with high staff turnover turns AI-HRL-01 on, or with any change to the peer query.

### PR E (dashboard, My leave)

- **`Services.hrSettings` has no screen yet.** The read is in place for the configuration screens (PR F).
- **`useFormDialogSubmit` hides a `non_field` refusal when a field error also matched.** `applyServerFieldErrors` sets the form message only when no field matched, so a 422 carrying both shows the field error alone. Showing both is a change to the shared hook and every form dialog's tests, not to My leave.

### PR G (dashboard: reports, LOP, staff history, AI panels)

- **No flag read for the AI panels.** The API does not tell the dashboard whether `ai.hr-report-summary` or the anomaly detector is on, so each panel hides when its endpoint answers 403 `module_disabled`. The anomaly panel learns this on load. The summary panel offers "Summarize report" once and hides after the first refusal. Revisit when `/auth/me` or `/hr-settings` exposes the school's AI flags: then hide both before any request.
- **Other job screens still show a raw `job.error` (L153).** PR G fixed the shared `ReportJobPanel` and `useJobFileDownload`. `bulk-import-dialog.tsx`, `broadcast-job-panel.tsx`, the fees settlement and invoice-generation results, `tenant-export-panel.tsx`, and the exams admit-card and process-results buttons still render `job.error ?? <fixed>`. Some producers write a sentence on purpose (`examinations/tasks._job_error` for an API error), but each falls back to `str(exc)` for any other exception. Revisit with a typed error code on the job that the dashboard maps to a translated message.
- **A report card published while a second generation runs is skipped without saying so.** If two generation runs overlap and the first one's PDF is published before the second reaches it, the second leaves it alone (ADR-0070), and a remark saved between the two is on the row but not in the PDF. The job counts that card as neither rendered nor failed. Add a `skipped` count to the job result and the toast, or refuse a second run while one is going.
- **The paper dialog lost its shortfall sentence.** `useJobFileDownload` now toasts `questionBanks.paper.failed` for every failed paper job, so the rare "the bank changed after the blueprint was accepted" case reads as a generic failure. The typed error code above would bring the specific message back.
- **Hoist `RemovableChip` into `components/`.** It lives in `features/communication/messages/`, and `student-picker.tsx`, `staff-picker.tsx` and `staff-account-picker.tsx` in `components/` import it from there. Move it beside `picker-popover.tsx` and update the importers.

### Review follow-ups (PR #224, ADR-0051)

- **Policy applicability options are one page of 100.** The leave-policy editor reads campuses, departments and designations with a single `MAX_PAGE_SIZE` page (`services/modules/dashboard/dashboard-service.ts`), so a stored id past the first 100 shows as "Not found (deleted, or not in the first 100)". Fetch every page, or switch these three lists to a searchable picker, when a school has more than 100 of any of them.
- **What the staff document and qualification tabs leave out.**
  - A school's own document types (`staff_document_types`) are accepted by the API but no endpoint
    lists them, so the upload form offers the six built-in ones.
  - Expiry reminders, and telling a person that a document was verified or rejected
    (staff-management.md §12).
  - The students' and admissions' document lists do not use the shared `RecordCard` yet.

## transport

What the module leaves out. The first items were decided in the plan (`docs/superpowers/plans/2026-12-25-transport.md`); the rest came up while building:

- **AI-TRN-01, 02 and 03.** Route optimisation, predictive maintenance and delay notices need months of route and service history first.
- **GPS and RFID tracking.** `vehicles.gps_device_id` reserves the slot. Revisit when a school names a device.
- **Waitlist for a full route.** Capacity is a hard block. Revisit when a school asks to queue riders.
- **Dated driver substitutions and the duty roster.** Allocation will change the standing driver only.
- **Automatic credit when a ride stops after invoicing.** Invoice lines cannot be negative, so the reconciliation report shows the amount instead.
- **Assignment `suspended` status, bulk assign by area, sibling grouping, printable route sheet and km-based service schedules.**
- **Ending a ride automatically on an inter-campus transfer.** Changing a route's campus does not check its riders either; both leave a rider whose campus the route no longer serves.
- **Telling approvers about a new ride request.** They find it in the queue on `/transport/assignments`. Families hear only of an approval, not of a request or a rejection.
- **Importing riders for a school's first set-up.** `:copy-riders` needs last session's rides, so a new school still uses Bulk assign, one stop at a time. Needs a spreadsheet import (student, route, stops), as students have.
- **Who already rides, in the bulk assign list.** `/students` cannot say, so such a student can be ticked and is refused in the results. Needs a filter on `/students`.
- **More than 100 requests in the approval queue.** It shows the oldest 100; deciding those brings in the rest.
- **What became of the ride a request replaces.** "Change route" on such a request says that the current ride continues or ends the day before, even when that ride has since ended or been deleted: the row carries `replaces_id` only. Needs the replaced ride's state on `/student-transport-assignments`.
- **Webhooks for the §10 events.** There is no event bus yet; notices carry them.
- **A route change tells every family on the route, whether or not their own stop changed.** The notice shows their current stops and times, not what they were. Telling only the affected ones needs the stops as they were at the last notice.
- **Refusing a vehicle with expired papers.** It is warned about, not refused ([ADR-0077](decisions/0077-grouped-route-notices-and-expired-papers.md)). Revisit as a setting when a school asks for a block.
- **Assigning a ride waits for an invoice run.** Assign, bulk assign and approve wait until a run in progress commits. So does an edit to a student the run bills, in a school that bills transport, and so does a second invoice run. A run longer than the database's 60-second `statement_timeout` would fail whichever is waiting: the user has to try again, or start the second run again. Revisit when a real run takes that long.
- **A deleted ride can leave its month under-billed.** After a route change, the first ride's charge may hold part of what the second one owes. If the first invoice is cancelled and that ride is then deleted, only the second ride's invoiced charge is left, and it is not edited. Workaround: cancel the invoice that holds it and run it again. With `full_month` pricing the whole month can be missed, because a later ride owes nothing while the first one stands, so it gets no covered charge. September is invoiced, ride A is caught up on October's invoice, the student changes to ride B, a second structure is run for September or the normal run for November, October's invoice is cancelled, A is deleted and October is run again: 0 is billed for September where B's full 3000.00 is owed. Workaround: `POST /students/{id}:invoice-charges` with `through` in that month.
- **A run judges an earlier month by its invoices, not by a record of its own.** A run counts as having looked at a month when a newer invoice exists. Two rare cases go wrong (review of PR D):
  - Transport was off, or its fee head inactive, when a later month was invoiced for tuition. A ride assigned between the two invoices is then never caught up for the earlier month. The reconciliation report shows it. Workaround: `POST /students/{id}:invoice-charges` with `through` in each month missed.
  - A run found no price and had nothing else to bill, so it left no invoice. If a price is set before the next run, that run bills the earlier month too. Workaround: cancel that invoice, `:waive` the charge it releases, and run again.

  Fix for both: store when the source last settled each student's month, and say what cancelling that run's invoice does to it. Revisit if a school reports either case.
- **A new part-month rule can reopen a covered ride's month.** It needs a waived charge on a ride that was then deleted, a second ride covered by it, and a change from `daily` to `full_month`. Workaround: the same.
- **Moving `billing_starts_on` back does not catch up every ride.** The next run bills the earlier months only for rides newer than every invoice of those months and later ones. Workaround: Bill now for each month, in bulk from the billing reconciliation report, bills the rest.
- **A fee head chosen in a later month hides the earlier months.** Choosing the first head sets `billing_starts_on` to the current month, so a month invoiced before that has no warning on a repeated run, and the reconciliation report shows nothing owed for it. The run cannot tell this from a school that started billing transport mid-session on purpose. Workaround: move `billing_starts_on` back to the first month missed, then use Bill now for each month, in bulk from the billing reconciliation report. The no-fee-head warning tells the user to check the date.
- **Bill now charges a ride that was free when its month was invoiced.** A free ride leaves no charge, so nothing records that the month was free. If the route gets a price later, the ride counts as passed over, and Bill now, in bulk or for one student, bills that month at today's price. The bulk dialog says so. Workaround: `:waive` the charge after cancelling its invoice. Fix: store the price a run settled each ride at.
- **An old export keeps the scope it was made with.** Someone whose role was later narrowed to one campus can still download a wider transport report they exported before, while they hold `transport.report.view`. Admissions exports behave the same way. Checking the scope again at download would fix both.
- **A deleted student's unbilled ride cannot be billed.** This holds for any deleted student, withdrawn first or not: deletion removes the active enrollment, so no later invoice run covers them, `POST /students/{id}:invoice-charges` answers 404 and the bulk Bill now leaves them out, because both find only students who are not deleted. The reconciliation report can still show the month as `needs_bill_now`. Unbilled months do not block the deletion. Bill the student before deleting the record.
- **Finance staff cannot open Student charges.** They hold `fees.invoice.create` but not `fees.charge.view`, so only accountants and owners bill a student now from the dashboard. Revisit if a school wants its cashiers to.
- **`:invoice-charges` leaves pending fines out.** It bills charges only, so a leaver's fine is still never billed (see the library entry on invoicing a single fine).
- **`/transport-settings` checks the key, not its scope.** A manager whose role covers one campus can change the school-wide settings, as `/hr-settings` allows today. Revisit both together.
- **A vehicle document's file name.** `/vehicles` returns the file ids only, so the form shows "Document on file" and not the name. Needs a field on the serializer.
- **Sorting `/drivers` by name.** The API has no such ordering, so the list opens in the server's order and the name column does not sort.
- **Retired vehicles in the "due or expired" filters.** `/vehicles` has no "not retired" filter, so the insurance and fitness filters also list retired vehicles, whose dates carry no badge. Needs a filter on `/vehicles`. `/drivers` has no such gap: its filter sends `status=active`.
- **The website gallery's move buttons lose the keyboard focus.** `gallery-item-tile.tsx` sets `disabled` on the button that made the move, so the browser drops focus. Use `aria-disabled` with a guard, as `transport/routes/route-stop-row.tsx` does.
- **A disabled Edit on a record shared by every campus.** `/auth/me` does not expose a role's campuses, so a campus-scoped manager learns of the rule from the 403.

## certificates-documents

- **LAUNCH BLOCKER: the CDN forwards no cookies to the dashboard.** Every path of the `app.` hosts
  except `/api/*` and `/media/*` falls to the distribution's default behaviour
  (`infra/terraform/modules/cdn/main.tf`), whose cache policy and origin request policy both have
  `cookie_behavior = "none"`. The dashboard reads two cookies on the server. Without the session
  cookie `src/proxy.ts` sends every signed-in user back to the sign-in page, and without the
  language cookie every page renders in the default language, so the switch on `/verify` does
  nothing. This affects the whole dashboard. Fix: serve the `app.` hosts uncached, with viewer
  headers and cookies forwarded (`Managed-CachingDisabled` and `Managed-AllViewer`, as `/api/*`
  has). A behaviour matches a path, not a host, so this needs a distribution of its own for those
  hosts. Then sign in and switch the language through CloudFront before launch.
- **LAUNCH BLOCKER: the CDN replaces the check page's referrer policy.** The app sends
  `Referrer-Policy: no-referrer` for `/verify`, but the CDN's response headers policy sets
  `strict-origin-when-cross-origin` with `override = true`, so CloudFront replaces it. Other sites
  still get the origin only, but a request to our own host can carry the full address, code
  included. The page's `<meta name="referrer">` asks for `no-referrer` too, but does not cover a
  request the browser starts before reading it. Fix: `override = false` on `referrer_policy`, which
  keeps a policy the app sent and adds the default where there is none. Every page that sets its own
  policy needs this, the admissions tracking page included.
- **Certificate codes in WAF request samples.** The web ACL has `sampled_requests_enabled = true` on
  every rule, and the WAF is on in production. A sample shows a request's address, query string
  included, for about three hours to anyone who can read samples in the AWS account. Before the
  first school issues certificates, limit who has `wafv2:GetSampledRequests`, or turn samples off.
- **Certificate codes in the CDN's access log.** CloudFront's standard log records query strings, so
  it would hold the codes of checked certificates
  ([ADR-0050](decisions/0050-public-certificate-check.md)). It is off until
  `cloudfront_log_bucket_domain_name` is set. Before setting it, give the bucket a short retention
  and few readers, or use a log format without the query string.
- **Certificate codes in PostgreSQL's slow-statement log.** A code lookup slower than
  `log_min_duration_statement` is logged with its code. The lookup uses a unique index, so this
  should be rare. The code is part of the logged statement's text, so limit who can read the
  database log before the first school issues certificates.
- **Certificate codes in gunicorn's error log.** When a worker is stopped for running past its
  timeout, gunicorn logs the full URL of the request it was serving, query string included. A code
  check is short, so this should be rare. Before the first school issues certificates, limit who can
  read the API's log, or remove the query string with a `logger_class` of our own.
- **The public check refuses a suspended school's own session.** A browser with a Django session for
  a suspended school's user gets 403 `tenant_suspended` on every code, because `TenantMiddleware`
  runs first. Its `EXEMPT_PREFIXES` lists `/api/v1/public/` but nothing reads it. The list also
  names `/api/v1/auth/`, so using it as it stands would change sign-in for suspended schools. Decide
  what sign-in should do, then use the list or delete it. The `/verify` page sends no cookies, so its
  readers are not affected; only someone who opens the API address itself is.
- **A signature lost after issue.** The template's signature file is read when the template is saved
  and activated, and again at issue. If it is lost between the issue and the render, the PDF cannot
  be made, `:render` fails each time, and a duplicate is refused. An issued certificate keeps its
  template version, so a new version does not help. The only way out is to revoke it and issue a new
  document from a corrected template. Add a way to replace the file when a school reports one.
- **Birthday cards** ([`03-modules/certificates-documents.md`](03-modules/certificates-documents.md) §7.3).
  The module doc marks them a recommendation, not a confirmed requirement. The `birthday_card`
  template category and the `delivered` document status are left out of the tables, because
  nothing would set them. Building the cards means adding both, with a migration, and settling
  the open questions in that doc's §19 first.
- **Certificate footer in the template's language.** The serial number, issue date and "Duplicate
  of" labels print in English, and dates print as `2026-12-22`, in every language. Revisit when a
  school issues certificates in Urdu or Arabic: the labels then need translations per language.
- **Opening a stored signature image.** `certificates.signature` files are module-gated, so
  `/files/{id}` refuses them, and this module has no download route of its own. The image shows
  only in `:preview`, to a holder of `certificates.template.update`. Add a route when the template
  editor needs a thumbnail.
- **A time limit of its own for a certificate preview.** Sizes in a template's styles are limited on
  save, and the job that makes issued PDFs has a time limit
  ([ADR-0049](decisions/0049-school-written-templates-are-untrusted-html.md)). A `:preview` still
  renders inside the request, stopped only by gunicorn's default 30-second worker timeout, which
  kills one of three workers. Move it to a job when a preview timeout appears in the logs.
- **Restarting a bulk certificate job.** Nothing restarts a job. One that breaks part-way fails and
  says how many drafts it made; a worker killed outright leaves it `running` and says nothing.
  Sending `:bulk-generate` again is a new job, which makes a second draft for anyone who already
  has one. The code would let the same job run again without second drafts, so add a restart, or a
  sweep for lost jobs, in `core/jobs`, where every module needs it.
- **One notice for a bulk submission.** Submitting 100 certificates sends their approver 100
  notices, because `core.notifications` has one source record per notice. Group them when it can.
- **An "issued" notice lost while the queue is down.** If the broker cannot be reached just after a
  certificate's PDF is stored, the PDF is kept but nobody is told, and `:render` refuses because
  the PDF exists. Add a sweep that queues `notify_certificate_issued` for stored PDFs without a
  notice when a school reports a missing one.
- **HR leave looks up each possible approver separately.** `hr_leave/leave_requests/eligibility.py`
  reads one candidate's roles and scopes at a time, so its cost grows with the number of approvers.
  Certificates load them together with `core.approvals.approvers.approvers_for`; use it in HR leave
  when a school has dozens of approvers.
- **Bulk approve holds its row locks until the request ends.** Each certificate is decided in a
  savepoint, but the request is one transaction, so the first of 100 documents stays locked until
  the last is decided, and another decision on it waits. Move it to a job if that wait shows in the
  request times.
- **A report export outlives a narrower scope for up to 24 hours.** The file keeps the rows its
  requester could read when it was made. If their campus or section changes within the 24 hours it
  can be downloaded, they can still get those rows; losing the report's key closes it at once.
  Compare the scope at download with the scope at export if a school needs it closed sooner.
- **Deleting old report exports from storage.** After 24 hours nobody can download an export, but
  its stored file and its `files` row stay for good. Add a retention sweep in `core/files` that
  deletes the files of a purpose after its period.
- **Limits for large report exports.** A CSV or Excel export has no row cap, its task has no time
  limit, and the pending-ageing report takes no date range, so one large school can hold a `bulk`
  worker and its memory for a long time. HR, attendance, fees and exam reports export the same way,
  so add the cap and the time limit in one shared place (`core/exports`), not in each module.
- **A lower limit for one slow certificate.** A template within the style limits can still take a
  `bulk` worker up to the whole 30-minute limit of a render job for a single certificate, and
  `:render` can ask for it again. Give jobs with one certificate a lower limit, or cap the pages of
  a certificate.
- **The dashboard cannot read a feature flag.** "Draft with AI" shows until the first
  `module_disabled` refusal, even at a school that has it switched off. Add the school's resolved
  features to an endpoint the dashboard already reads, such as `/auth/me`, and hide the control from
  the start.
- **No warning before leaving with unsaved changes.** No dashboard screen warns, so a link or a
  reload drops what was typed in the template editor. Add one shared guard for every long form.
  The same text is dropped without a word when a colleague activates, deactivates or removes the
  draft while it is being edited; say why, and let the user copy what they typed.
- **Two saves of one draft at the same moment.** The editor notices a colleague's change only when it
  reads the draft again, so a save made before that still replaces it. Send the `updated_at` the form
  was filled from with the `PATCH`, and refuse it when the stored one is later.
- **Reading documents with AI (AI-CRT-01 and AI-CRT-03).** Summarising an uploaded document and
  extracting the fields of a scanned certificate both need a file in the prompt, and the AI gateway
  accepts text only. Build them once it accepts files.
- **A fee for a certificate request.** Whether a school may charge one is still an open question (§19
  of the module doc). It would be an invoice through fees-finance.
- **Cryptographic signing of the PDF.** A certificate is proved by its public check, not by a
  signature inside the file. Add signing when an authority asks for a signed PDF.
- **Webhooks for `certificate.*` events.** The spec names `certificate.requested`,
  `certificate.issued` and `certificate.revoked`, but the platform has nothing that sends webhooks.
  Add them with the first emitter.
- **One print file for a bulk issue.** `:bulk-issue` makes a PDF per certificate, and each is
  downloaded alone. Add a merged file when an office prints a whole class at a time.
- **Staff downloading their own letters.** HR hands a staff letter over. The portal serves students
  and guardians only, and notices carry no attachments.
- **Certificates for a leaver whose portal account is closed.** They cannot sign in to download, so
  the office hands the PDF over.
- **Exam results on a certificate.** Grades and conduct are typed as manual fields. If a school wants
  them filled in, read examinations' `visible_results` (published and not withheld).
- **A rich-text template editor.** The wording is edited as HTML, because `packages/ui` has no
  rich-text editor. Starter templates cover the common certificates.
- **Certificate PDFs in a school's storage quota.** `create_ready_file` skips `check_quota` for every
  module, so files the platform makes are not counted before they are stored. Fix it in
  `core/files`, not here.
- **A live test of a portal certificate request.** `e2e/tests/live/certificates.spec.ts` starts from
  the office. A request made by a guardian or student is covered by the backend tests and the mocked
  browser tests only. Add a live journey: request in the portal, complete in the office, issue, then
  download in the portal.
- **An expiry date when issuing several certificates.** `:bulk-issue` takes `ids` only, so each
  certificate it issues never expires. The dialog says so and points to issuing one document by
  itself. Add an optional `expires_at` to the endpoint, refused per document where the template is
  `one_per_session`, then offer the date in the dialog.
- **An "Expired" filter in the certificate registry.** The API stores `issued` and `revoked` only, so
  the status filter offers those two and an expired certificate is listed under "Issued" with an
  "Expired" badge. Add a filter on `expires_at` to `/issued-certificates`, then the option.
- **An expired certificate in the issuance report.** The report sends the stored status only, so an
  expired certificate says "Issued" there, on screen and in the exported file. The dashboard shows
  that badge in grey, not green. Send `expires_at` (or the status in effect) from
  `reports/builders.py`, then show "Expired" as the registry does.
- **Large attendance, exam and HR reports are built again by a reconnect.** Their `GET` starts a job
  when the report is too large to show, and React Query repeats a stale read. The certificate
  reports keep a job's answer until "Run report" (`staleTime` in `certificate-report.tsx`). Do the
  same on the other three screens.
- **Attendance, exam, fee and admission reports still offer a PDF that can't be made.** A PDF holds
  2,000 rows, but these reports become a file, or are refused, from 1,000 rows, and the answer
  doesn't say how many rows there are. So the dashboard can't tell when Export PDF will fail. Send
  the row count (or an "over the PDF limit" flag) with that answer, then pass `exceedsPdfLimit`.

- **A maintenance cost cannot be sent to finance again.** If finance rejects the expense, or was off when the work was completed, an accountant enters the expense by hand, because completed work is final. Revisit when a school asks to correct a completed job.
- **No bill attached to a maintenance cost.** The expense reaches finance without a receipt file. Add an upload to the completion form when approvers ask to see the workshop's bill.

## Inventory & assets

- **Invoice OCR (`AI-INV-02`).** The AI gateway accepts text only. Reading a supplier invoice needs
  a document-intake path that other modules can share, so it gets its own pull request.
- **Emailing purchase orders to suppliers.** The PDF is downloadable; the school sends it.
- **Depreciation.** `asset_categories.depreciation_rate` is stored, but nothing computes or posts it.
  The specification puts this in fees-finance phase 2.
- **Stock expiry dates.** Quantities are tracked per item, not per batch, so there is no date to warn on.
- **Turning a stock request into a purchase order.** The store keeper drafts the order by hand.
- **Barcodes.** Asset labels will carry a QR code only.
- **Printed handover and receipt slips.** The assignment and receipt records hold the same facts.
- **More than one document per asset.** An asset holds one photo.
- **Who reported a fault.** The maintenance API returns the reporter's id and no name, so the screen
  shows the description alone.
- **The supplier while completing maintenance.** `:complete` takes no supplier. The keeper sets it with
  "Edit" first, because finance gets the expense in the supplier's name.
- **Outgoing webhooks for inventory events.** `inventory.stock.low`, `inventory.po-decision` and
  `inventory.asset.assigned` will be sent as notifications only.
- **The academic calendar in the reorder insight.** `AI-INV-01` uses movement history alone.
- **One shared `detector_enabled`.** Inventory's `features.py` holds its own copy of HR leave's check
  that the gateway flag and a detector's flag are both on. Move it to `core/ai/features.py` once both
  modules are on `main`.
- **Blocking a room's removal while assets are assigned to it.** Needs a check in the timetable
  module, which owns room deletion.
- **Moving HR's callers to the shared scope helper.** `scope_reaches_campus` in
  `core/rbac/permissions.py` follows the rule in HR leave's `leave_requests/eligibility.py`. HR's
  own copy moves over once both are on `main`.
- **HR leave on the shared own-or-campus reader.** `own_or_wider_scope` in `core/rbac/permissions.py`
  gives stock requests the rule HR leave's `leave_balances/viewset.py` writes by hand. HR can adopt
  it once both are on `main`.
- **Declining a stock request without an approver.** While a school has approval off, a store keeper
  cannot decline a request. An approver can reject it, or the requester can cancel it.
- **Closing a partly issued stock request.** One that nobody will complete stays `partially_issued`.
  Purchase orders have `closed_short` for the same case. An approved request whose requester
  has left is stuck the same way: nothing can be issued to them, and only they could cancel it.
- **Correcting a purchase receipt.** A receipt cannot be changed or reversed. A wrong quantity is put
  right with a stock adjustment or an asset disposal, and the order keeps the quantity as received.
- **Correcting an order's date.** Once an order is marked as ordered, no route changes `order_date`. A
  wrong date stays on the order and the PDF, counts in the procurement report's lead time, and no
  delivery can be dated before it. An order without a delivery can be canceled and written again.
- **Removing a supplier invoice.** No route deletes one entered by mistake. It can be corrected while
  finance has no live expense for it, but its order stays as it is and its amount still counts as billed.
- **A rename behind an open order page.** Renaming a supplier or a stock item does not change the
  version of an order that names it, so a user with an old page is not told: an approver for the
  supplier, a keeper for an item of a draft. A submitted order keeps its own copy of the item names.
- **Two keepers editing one draft order.** The edit sends no version, so the last save wins. It can
  follow ADR-0051 as the order's actions do.
- **An expense category only a purchase order names.** Finance can delete it, because
  `assert_expense_category_may_be_deleted` (`fees_finance/services.py`) looks at expenses and budgets
  only. A draft then needs another category before it is submitted, and a later order
  one on each of its invoices.
- **Invoice lines.** A supplier invoice bills an order as a whole. The three-way match shows billing as
  a total, not per order line.
- **An Idempotency-Key on `POST /stock-requests` and `POST /stock-adjustments`.** Neither takes one,
  so a retry after a lost answer can create a second one. Both wait for a person before stock moves,
  and the lists are read again after a failure, so the first one shows.
- **A stock move that arrives very late.** After a lost answer the user may close the dialog, and the
  next one starts from a new read of the balance. If the first request reaches the server only after
  that read, an issue, a return or a transfer can be stored twice. Keeping the key across dialogs
  would close this. The issue of a stock request is safe: it names the version it was typed over, so
  the later of the two is refused.
- **An `Idempotency-Key` on `POST /stock-items`, `POST /assets` and `POST /asset-maintenance`.** After
  a lost answer, saving again can add a second record: an item with its opening stock (only a SKU stops
  it, in the form and in an import run twice), an asset (only a typed tag stops it) or a scheduled maintenance record. Each form warns and the
  lists are read again.
- **Dialogs that still close from `onSuccess`.** `useFormDialogSubmit` and `useConfirmAction` take a
  `close` that a late answer cannot reach. The inventory dialogs and the fees `ReasonDialog` use it.
  The others across the dashboard still close from `onSuccess`, so a late answer can close a dialog
  opened since. `SectionToolbar` guards its own; screens that hold their own open state (for
  example curriculum, campaigns, enquiries, website pages, exams) do not.
- **Focus after a dialog closes.** The desktop `Dialog` in `packages/ui` gives focus back to its trigger,
  and dialogs opened by state have none, so focus falls to the page. This follows from the code of
  `@radix-ui/react-dialog`; it was not tried in a browser. It concerns every such dialog in the
  dashboard: fix it once in `packages/ui/src/components/dialog.tsx`, through `onCloseAutoFocus`.
- **Names made only of zero-width characters.** Python's `strip()` keeps U+200B, so a supplier, an asset
  or a stock item can be saved with a name nobody can see, and "Pens" with one added counts as another
  name. Refuse or remove such characters in one shared serializer field.
- **Fonts for Urdu, Arabic and emoji in PDFs (not verified).** `apps/api/Dockerfile` installs the
  WeasyPrint libraries and no font package, and the PDFs ask for `sans-serif`. Such text may print as
  empty boxes in order PDFs, asset labels, report exports and other modules' PDFs (ID cards). To check:
  render one PDF with an Urdu name inside the built production image. If it fails, add a font package.
- **A version check on stock counts.** `PATCH /inventory-stock-audits/{id}/items` replaces a count whatever it
  was. The dashboard reads the sheet just before it saves and asks when a count has changed, so only
  two saves within the same moment can still replace each other. The API would need the count that
  each line was typed over.
- **The signed-in user's staff id.** `GET /auth/me` does not return it, so the requests screen reads
  it from the user's latest request to hide Approve on their own.
- **Stock counts of more than 2,000 items.** The sheet lists the first 2,000 and tells the user to
  count by category.
- **A shrinkage trend.** The stock count differences report covers one period at a time. Nothing charts
  it across audits.
- **Other pending adjustments on the approver's screen.** An adjustment requested between a count
  and the audit's close can remove the same loss twice. The approval screen, in the dashboard stock
  PR, shows the other pending adjustments on the item.
- **Who entered a count.** It is not recorded, and that person is not barred from approving the
  difference when a custom role holds both keys. No default role holds both.
- **Updating stock items by import.** The import only creates items; a SKU the campus already has is
  refused. Reorder levels and shelves of existing items are edited one by one.
- **Correcting an opening quantity.** `:correct-opening-cost` changes the cost only. A wrong quantity
  still needs an approved adjustment, and a wrong cost is fixed for good once other stock has moved.
- **Suppliers in the asset import.** The file has no supplier column; the supplier is chosen on the
  asset afterwards.
- **A unit edited while a form is open.** A request, adjustment or count typed against `box` is
  stored as `pcs` when the keeper changes the unit before it is sent. The body would have to name
  the unit or the version of the item.
- **Hidden campus and class relations in other modules.** `student_management` and `examinations`
  have foreign keys with `related_name="+"`, so the delete guard of a campus, class, section or
  subject misses their rows (lesson L212).
- **NUL characters in the other CSV imports.** Only the inventory imports refuse them on the cell. The
  students, staff, admissions, attendance and examinations imports are unchecked.
- **Typed report totals.** `meta.totals` has no type in the contract, for these reports as for the
  admissions ones. Type it for all report modules together.
- **The insight rules in the dashboard.** The API does not send the numbers its insights use (90 days of
  use, 30 days of supply, 3 repairs in 12 months), so the dashboard's explanation repeats them in
  `inventory-insights-constant.ts`. Send them in `meta`.
- **A lost answer to an export.** A repeated `Idempotency-Key` answers 409 without the first job's id.
  When the server had accepted the first request, the retry shows a conflict and the next click starts
  a new export. Return the first job instead.
- **Starting an order from the reorder insight.** It only advises; the store keeper drafts the order.
- **The reorder insight on a large school.** It sorts by calculated values before it takes a page, so
  the figures of every active item are worked out for each request. Measure it with a large catalog.
- **Negative numbers in the platform export.** `apps/platform_admin/export/services.py` still puts an
  apostrophe before a negative number. `core/exports` leaves numbers as they are.
- **Decimal columns stored as text in XLSX exports.** `core/exports` writes whole numbers and `Decimal`
  values as numbers and everything else as text. Floating-point columns stay text, so a spreadsheet
  SUM skips them: attendance's average late minutes and examinations' average uses.
- **An unchecked key in the admissions export.** `apps/api/apps/admissions/reports/viewset.py` stores an
  optional `Idempotency-Key` without a length check, and the column holds 64 characters. Inventory's
  `optional_request_key` has the check.
- **Who recorded a stock movement.** The ledger names who received or returned the stock. The API sends
  `created_by` as an id alone, so showing the recorder needs a name on `GET /stock-movements`.
- **An exact SKU filter on stock items.** The transfer dialog searches by SKU text, reads one page of
  100 and keeps the exact matches. An exact `sku` filter on `GET /stock-items` would replace that and
  the notice that the search was cut short.
- **An asset's purchase order number and who disposed of it.** The API sends only their ids, so the
  asset page says "Received on a purchase order" and shows a disposal's date and reason. The
  sentence links to the order for a user who can open it.
- **`RemovableChip` in a feature folder.** The staff picker uses it from
  `features/communication/messages`. Move it to `components/` with `RowIconButton`.
- **`ReasonDialog` belongs in `components/`.** The asset actions, the fault report and the purchase
  order page import it from `features/fees/shared`. Move it with the shared pickers. The order page
  also imports the expense labels from fees and `PortalDownloadButton` from the portal.
- **Expense categories on purchase orders need `fees.expense.view`.** A store keeper without it cannot
  choose a category, so an invoice is refused when neither the order nor the settings has one. A
  names-only category list under an inventory key would fix it.
- **An idempotency key for order drafts and supplier invoices.** Neither create route takes one. A
  second Save after a lost answer can write a second draft. An invoice is found by its number instead,
  but only while its form stays open.
- **A version check on order drafts.** `PATCH /purchase-orders/{id}` replaces every line whatever they
  were. The form holds Save once it has read another user's lines, but a change it never read is
  undone. Send the draft's `updated_at` (or an `If-Match` header) and refuse the update when the
  order has changed since.
- **The warning about a lost delivery ends when the user leaves the order page.** The page reads the
  order again, so its form starts from what is still owed, and the server refuses a late first
  delivery once another one is in. Only the hint to check Deliveries is lost.
- **Three checkbox lists.** `features/inventory/shared/checklist-field.tsx` does what the private
  copies in `features/admissions/campaigns/campaign-target-fields.tsx` and
  `features/communication/audience/audience-fields.tsx` do. Move one to `components/` and use it in all.
- **A grid column title sorts and also opens the column menu.** `DataGridColumnHeader`
  (`packages/ui`) gives its menu trigger a click handler of its own. In a browser the opening menu
  swallows that click; where it does not (jsdom), "Sort ascending" then clears the sort. The trigger
  should only open the menu, for every table at once.
- **`RowIconButton` belongs in `components/`.** The inventory lists import it from
  `features/admissions/row-icon-button.tsx`. Move it once no admissions branch is open.

## Reporting & analytics

- **AI-RPT-01 has no eval baseline.** Its 28 golden cases exist, but nothing has been scored. Run the
  `ai-evals` workflow by hand on the branch with `feature` set to `reports.question` and
  `write_baseline` on, then commit the uploaded `baseline.json`: the `ai-evals:write-baseline` label
  alone scores the fees suite. It needs the `ai-evals` environment's key. No school's
  `ai.report_question` may be turned on before that and the governance §10 checklist.
- **The cost of a report question is an estimate.** For a person who can run every module's reports,
  one prompt is estimated at 5,000 to 8,000 input tokens, from before the 11 inventory and transport
  reports joined the other 43. The default allowances are 50,000 tokens a day for a person
  (`AI_USER_DAILY_TOKEN_CAP`) and 1,000,000 a month for a school
  (`AI_MONTHLY_TOKEN_BUDGET_DEFAULT`), so that is about 6 to 10 questions a day, and 125 to 200 a
  month for the whole school. The first eval run should measure the real figure. If it holds, send
  fewer reports or names, or raise the allowances, before a school's flag is turned on.
- **A question cannot fill every filter.** Section, lesson period, campaign, department, designation,
  leave type, book category and asset category names are not sent to the provider, so the person picks
  those. Sections matter most, because four attendance reports filter by section and not by class.
  Add them to `OFFERED_LISTS` in `apps/reporting_analytics/ai.py` after a review of what a prompt may hold.
- **The catalog's asset register has no holder filter.** `/inventory/reports/asset-register` takes
  `holder_staff_id`. The catalog needs a list of people to choose from first, which the issued-by
  filter of certificates waits for too.
- **Names past the 50th of a list are not sent.** Sending the names nearest to the question's words
  instead of the first 50 would help a school with more exams or classes.
- **Names typed into a report question reach the provider,** as for the library's AI search.
- **A finished export keeps the record scope it was made with.** The download checks the person's
  keys again, not whether their campus or sections became narrower since, so they can still fetch
  their own older, wider file. Admissions' exports do the same. Storing the scope with the job and
  comparing it at the download would close it for both.
- **`library.overdue` is dated when the export job runs.** It has no period, so an export asked for
  just before midnight can list the next day's overdue books. A date in `ReportContext` for reports
  without a period is the fix.
- **A worker killed while it makes an export leaves the job `running`.** The page keeps polling it,
  although the export's place in the limits is free again after an hour. Every export job in the
  platform shares this. A periodic task that fails jobs running longer than their time limit would
  fix it for all of them.
- **A refused filter always reads as the recipient's own limit.** A scheduled delivery whose filter
  is refused is `skipped` with `filter_out_of_reach`. That is also what every recipient gets when the
  campus itself was deleted between the sweep and the build, and the run then closes as
  `skipped` with `nobody_received`. Checking the filter again as the schedule's owner would tell the
  two apart.
- **A scheduled file does not notice a change of someone's sections.** The download compares record
  scopes, and an `assigned` scope names no sections, so a teacher moved to other sections can still
  fetch the old file for its 30 days. Storing the sections with the delivery would close it.
- **A stored report file can be left without a `File` row.** `create_ready_file` uploads first and
  inserts the row second, so a worker that dies between the two leaves an object that no prune finds.
  Every module that makes files has this gap. Inserting a `pending` row before the upload, for
  `expire_pending_uploads` to clean up, would close it.
- **Urdu review.** The `reporting` namespace in `apps/dashboard/messages/ur.json` (report titles,
  columns, values, the saved report and schedule screens, the home-page figures, the question panel,
  and the four new entries in `errors`) was written without a native reader and needs their review.
- **Other tables still say "Rows per page" in English.** The home page's staff table takes its words
  from `useDataGridLabels`; every other `DataGrid` uses the English `DASHBOARD_DATA_GRID_LABELS`.
  Moving each to the hook, then deleting the constant, would finish it.
- **The home page's Urdu.** The widgets' text (`dashboard.*` in `ur.json`) was written without a native
  reader and needs their review. The "Today" row's dates still name months in English, because
  `formatDate` does.
- **Unused home page messages.** `dashboard.nowBand`, `capacity`, `pending`, `actions` and parts of
  `teacherLoad` and `shape` belong to widgets no page shows. They can be deleted.
- **The Reports menu entry shows while `module.reports` is off.** The dashboard is not told which
  modules a school has on, so no menu group can hide for it; the page explains the refusal.
  Sending the module flags with the signed-in user would fix it for every module.
- **Some English shows in an Urdu report page.** The API's 422 sentence for one filter, and the
  text of the `approvals` column of `hr.leave-register`, are written by the server in English.
  Codes in place of sentences would let the dashboard translate them.
- **A PDF of a cut-off list can fail after it was asked for.** The run does not say how many rows
  there are, so the page cannot turn Export PDF off above 2,000 rows as the older report screens
  do; the job fails instead. A row count in the run's answer would allow it.
- **A saved report's filters cannot be changed.** The dashboard changes only its name and sharing, so
  other filters mean saving a new report, making a new schedule with its recipients chosen again,
  and deleting the old schedule and then the old report. The API already takes a new `config`; an
  "Update the saved report" action on the report page would use it.
- **A leaver's schedule cannot be taken over, only deleted.** It runs a person's own saved report with
  their access, so a take-over would have to copy the report to the new owner first. Until then a
  colleague saves the report and schedules it again.
- **A schedule's recipients are counted only by the API.** The form states the limit of 50 people but
  cannot say how many a role holds, so a list that is too long is refused on saving. A people count
  in `/report-schedules/recipient-options` would let the form show the total.
- **Comparing a report whose rows can share a name.** The page pairs the two periods' rows on the
  `compare_on` column, so that column must name each row once, as the three reports that have one
  do. A report with repeating names (a section, a person) needs a stable row id in its rows, and the
  page has to pair on it, before the report gets a `compare_on`.
