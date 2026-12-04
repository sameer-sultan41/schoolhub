# Communication staff screens — implementation plan

**Work tier:** 2

## Goal

The `communication` module is full-stack complete for beta. Staff can draft, target and
publish announcements; draft notices, send them for approval, and approve, return or publish
them; override notification templates per channel; set their own channel preferences; and
read the delivery logs. The work ships as three stacked PRs (D2): **PR 0**, a backend
`fix(communication)` PR for G2, G5 and G6 cut from `main`; **PR A**, announcements and notices;
**PR B**, templates, preferences and delivery logs. It closes the "Communication PR D built only
the threads, oversight and broadcast screens" entry in `docs/deferred-work.md` (lines
1734-1745), fixes the backend gaps the screens depend on (Context, "Backend gaps"), and records
the larger ones in `deferred-work.md`.

## Context

Verified in this worktree (`feat/communication-staff-screens`, cut from `origin/main` at
`99685f4d`).

**The brief's list, checked against the code**

| # | Screen | Backend (`apps/api/apps/communication/`) | Dashboard today | Verdict |
|---|---|---|---|---|
| 1 | Announcements | `announcements/viewset.py`: list, create, `PATCH`, `DELETE`, `:publish`. Filters `status`, `audience_type`, `campus_id`, `is_emergency`, `show_on_website`; search `title`, `body`; ordering `publish_at`, `created_at`; `scope_campus_field = "campus_id"` (nullable) | Nothing | **Build.** No scheduling and no archive exist (gaps G3, G4) |
| 2 | Notices | `notices/viewset.py`: list, create, `PATCH` (draft only, `NoticeSerializer.validate`), `:submit`, `:publish`, `:return-to-draft`, `:acknowledge`, `/download` (PDF). No `DELETE`. Filters `status`, `notice_type`, `audience_type`, `requires_acknowledgment` | Guardian side only: `services/modules/notices/` (`listNotices`, `fetchNotice`, `acknowledgeNotice`) and `features/portal/notices` | **Build the staff screen**, extending the existing service |
| 3 | Template overrides | `template_overrides/viewset.py`: list, create, `PATCH`, `DELETE`, `:preview` (saved row only, sample values `[variable]`). Filters `code`, `channel`, `is_active`, `is_system` | Nothing | **Build, after gap G1.** Nothing seeds `is_system` rows (no writer anywhere), so a tenant's list starts empty and no endpoint names the platform templates that can be overridden |
| 4 | Preferences | `preferences/view.py`: `GET/PATCH /notification-preferences`, the caller's own matrix only (no user id in the path). `emergency` cannot be disabled (`preferences/services/save.py`) | **Built for the portal:** `services/modules/notification-preferences/` and `features/portal/preferences/portal-preferences.tsx` at `/portal/settings` | **Partly built.** Staff have no route to it; reuse, do not rebuild |
| 5 | Delivery logs | `delivery/viewset.py`: list, retrieve, `:summary?group_by=channel\|status\|provider`. Filters `channel`, `status`, `notification_id`, `provider`, `created_at__gte/__lte`; ordering `created_at`, `last_attempt_at`; cursor pagination, 25 a page | Nothing (the live lane reads `/delivery-logs` in `communication-threads-broadcast.spec.ts`) | **Build**, read-only |

None is blocked. Item 4 is mostly done.

**Permission keys** (`apps/api/apps/communication/permissions.py`, module doc §4)

| Key | Roles | Gates |
|---|---|---|
| `communication.announcement.view` | `school_admin`, `principal`, `teacher`, `reception` | Announcements tab, list, detail |
| `communication.announcement.create` / `.update` / `.delete` | `school_admin`, `teacher` | New, Edit, Delete |
| `communication.announcement.publish` | `school_admin`, `principal` | Publish |
| `communication.notice.view` | staff above + `school_owner`, plus `guardian`, `student` | Notices tab (staff), list, detail, PDF |
| `communication.notice.create` / `.update` | `school_admin` | New, Edit, Submit for approval (`:submit` maps to `.update`) |
| `communication.notice.publish` | `principal`, `school_owner` | Approve and publish, Return to draft |
| `communication.template.view` / `.update` | `school_admin`, `it_admin` | Templates tab / create, edit, deactivate, reset |
| `communication.notification-preference.update` | every tenant role | My notifications tab |
| `communication.delivery-log.view` | `school_admin`, `it_admin` | Delivery logs tab, summary |
| `communication.delivery-log.export` | `school_admin`, `it_admin` | Nothing: no export endpoint exists (G9) |

All staff writes use `STAFF_PERMISSIONS` (`DenyRestrictedPrincipals`), so the UI gating is
UX only.

**Backend gaps found** (each with where it is decided)

| # | Gap | Evidence | Size | Decision |
|---|---|---|---|---|
| G1 | No endpoint lists the platform default templates (code, channel, subject, body, declared variables). The screen cannot offer "override this", show the default text, or list placeholders | `core/notifications/templates.py` `TemplateRegistry.all()` exists in memory only; `template_overrides/` has no reader of it; no `is_system` seeding | Small: one read-only action | **Fix in PR B** (Task B1) |
| G2 | A published announcement can still be edited and deleted. The registry says "Edit a draft or scheduled announcement" and "Delete a draft announcement", but nothing enforces it | `AnnouncementSerializer` has no `validate`; `AnnouncementViewSet` has no `perform_destroy` guard. `NoticeSerializer.validate` is the model | Small | **Fix in PR 0** (Task 0.1): `DomainRuleViolation` (422) on `PATCH` and `DELETE`; a `fix` commit with a `Root cause:` line |
| G3 | No scheduling. `publish_at` is stored but `:publish` publishes at once; nothing moves `draft → scheduled → published`; no Beat task | `grep SCHEDULED` finds only the enum; `announcements/services/publish.py` | Medium: a status transition, a Beat sweep, tests | **Defer** (`deferred-work.md`). The form does not offer `publish_at` |
| G4 | No archive action for announcements or notices, though both enums have `archived` | No writer of `ARCHIVED` | Small-medium, but it is new behaviour the spec leaves undefined (who may archive, does it hide from the website feed) | **Defer.** The status filter still lists `archived` |
| G5 | `audience_filter` on announcements and notices is untyped JSON, and its ids are not checked against the tenant at write. A foreign class id resolves to nobody at publish, so it fails as "empty audience" (422) instead of §11's 404 | `openapi.yaml:19537` (`audience_filter`, no schema); compare `broadcasts/serializers.py`'s `BroadcastAudienceFilterSerializer` and `_assert_all_found` | Small: reuse the broadcast serializer; the typed `audience_filter` is a contract change that ships with it | **Fix in PR 0** (Task 0.2), a `fix` commit with a `Root cause:` line |
| G6 | **The approval gate compares the approver with `created_by`, which `:submit` never rewrites (lesson L57).** After a return to draft and a resubmit by someone else, the new submitter can approve their own submission and the original drafter is refused. The CHECK constraint has the same hole. The staff shape also exposes no submitter, so the dashboard cannot pre-empt the refusal | `notices/services/publish.py` (`locked.created_by == actor_id`); `models.py` `notices_approver_not_drafter` (`0005_notice_approver_constraint.py`); `submit.py` writes only `status`/`updated_by` | Small: a nullable column, a backfill, a swapped constraint, two service lines, one read-only field | **Fix in PR 0** (Task 0.3): stamp `submitted_by` on `:submit`, compare with it in `publish.py` and the CHECK, expose it (not `created_by`) |
| G7 | `:return-to-draft` takes no comment, though §7 and the docstring say "with comments" | `notices/viewset.py` `@extend_schema(request=None)` | Medium: a model column, a migration, audit | **Defer** |
| G8 | Delivery logs cannot be filtered by template code (§13's "event category") | `delivery/filters.py` | Trivial | **Fix in PR B** (Task B1) |
| G9 | No delivery-log export, though `communication.delivery-log.export` is registered | No route | Medium (a job + file) | **Defer** |
| G10 | A delivery log row names no recipient (only `recipient_address` and the `notification` id) | `DeliveryLogSerializer` | Medium (join through `notifications.user_id` to names, N+1 care) | **Defer** |
| G11 | `recipient_address` (email or phone) and the rendered `body` are returned unmasked on every list row to `communication.delivery-log.view` (SEC-17.3: minimise children's and guardians' PII) | `DeliveryLogSerializer` | Small | **Fix in PR B** (Task B1, user decision 2026-12-01): the list returns a masked address and no `body`; `retrieve` returns everything to the same key |
| G12 | No acknowledgment-progress aggregate for a notice | §20 PR B "Deferred" | — | Already deferred; the detail sheet shows "requires acknowledgment" only |
| G13 | No locale variants (`ur`) for template overrides | `NotificationTemplateOverride.locale`, §20 PR A "Deferred" | — | Already deferred; the screen edits `en` only and says so |
| G14 | `:preview` renders a saved override only, not unsaved text | `template_overrides/viewset.py` `preview` | Small, but a second write-free endpoint | **Defer.** The editor previews after save |
| G15 | `body` on announcements is "Rich text (sanitized HTML/Markdown)" per the model, but nothing sanitizes it | No sanitizer in `apps/communication` | — | The dashboard writes and renders **plain text** only (D9); a rich-text editor and server sanitizing are deferred |

**Patterns to reuse**

- Section tabs and sidebar: `features/communication/communication-sections.ts`,
  `app/(app)/communication/layout.tsx`, `config/menu-config.ts:101-107` (`sectionMenuItems`).
- Audience pickers: `features/communication/broadcast/audience-step.tsx` (audience type radio,
  class checklist, section-by-class checklist, `useClasses`/`useSections`) and
  `broadcast-form-schema.ts` (`buildBroadcastRequest` sends only the keys a type reads).
- Approval actions: `features/fees/expenses/expense-action-dialog.tsx`,
  `approve-budget-dialog.tsx`; confirm-only actions: `hooks/use-confirm-action.ts`.
- Screen shape: the `schoolhub-dashboard-screen` skill (students and staff directories,
  `useDataGridUrlState`, `FormDialogLayout`, `useFormDialogSubmit`, `ResponsiveSheet`).
- Service shape: `schoolhub-api-services`; existing `notices`, `notification-preferences`,
  `broadcasts` modules.
- The website-cms dashboard named in the brief is **not on `main`** (only its API and renderer
  merged); it is not a reference here. Expenses and promotions are the approval references.

Library mechanics checked in Context7 on 2026-11-30: `/tfranzel/drf-spectacular` (an
unpaginated list response on a custom action needs `pagination_class=None` and
`filter_backends=[]`, which this repo already does in `core/notifications/urls.py` for
`:unread-count`). No new frontend library is introduced.

## Decisions

| # | Decision | Choice |
|---|---|---|
| D1 | Placement | Four new tabs in `COMMUNICATION_SECTIONS`, so tabs, sidebar and the `/communication` landing all follow (one list, ADR-0014). Order: Messages, Announcements, Notices, Broadcast, Oversight, Delivery logs, Templates, My notifications. Each gated on its view key from the Context table; My notifications on `communication.notification-preference.update`. Landing effect: staff with `thread.view` still land on Messages; `school_owner` (no `thread.view`) now lands on Notices, its approval queue, instead of Oversight. `communication-sections.test.tsx` asserts both |
| D2 | **Three stacked PRs** (user decision 2026-12-01) | **PR 0** (`fix/communication-publish-rules`, from `main`): backend only, G2, G5, G6 with the migration and the regenerated contract. **PR A** (`feat/communication-staff-screens`, on PR 0): announcements + notices + the shared audience fields. **PR B** (`feat/communication-admin-screens`, on A): templates + preferences tab + delivery logs + backend fixes G1, G8, G11. **Why G6 is in PR 0, not A:** it is a segregation-of-duties fix to an invariant-adjacent rule with a migration, it is wrong on `main` today with or without a screen, and a backend-only PR gets a focused review and can merge before the UI; PR A only reads the new `submitted_by` field |
| D3 | Paths | `Paths.COMMUNICATION_ANNOUNCEMENTS = "/communication/announcements"`, `COMMUNICATION_NOTICES`, `COMMUNICATION_TEMPLATES`, `COMMUNICATION_DELIVERY = "/communication/delivery-logs"`, `COMMUNICATION_PREFERENCES = "/communication/preferences"`. No detail routes: detail is a `ResponsiveSheet` opened by `?id=` in the URL (ADR-0024, as `?thread=` in Messages), so a link to one record works |
| D4 | Announcements screen | Directory (`DataGrid`, cursor pagination, `useDataGridUrlState`): search, status filter (`draft`, `scheduled`, `published`, `archived`, all), audience-type filter, campus filter; columns title, audience, campus, status badge, published at, created at; sort `created_at` (default desc) and `publish_at`. Row actions gated on key **and** state: Edit and Delete on `draft`/`scheduled` only (G2 makes the server agree), Publish on non-published rows. Publish is a confirm dialog restating the audience in words ("Guardians of Class 6, Class 7 · Main campus"); the server's empty-audience 422 shows its own sentence. Toolbar: stat chips (drafts, published) with `pageSize: 1`, "New announcement" |
| D5 | Announcement form | Fields: `title` (required, ≤ 200), `body` (required, plain text, D9), audience (D7), `campus_id` (optional; "All campuses" = `null`; options from `useCampuses`), `expires_at` (optional, after now), `show_on_website`, `is_emergency` (shown only to holders of `communication.announcement.publish`, with a hint that it bypasses preferences). Not shown: `publish_at` (G3), `attachments` (deferred, as for thread composer staff uploads). Validation mirrors the model and §11; server field errors map through `useFormDialogSubmit`; a `campus_id` the author's scope does not reach comes back as the server's error under that field |
| D6 | Notices screen and the approval gate | Directory like D4, with filters status (`draft`, `pending_approval`, `published`, `archived`), `notice_type`, `requires_acknowledgment`; columns notice no. (blank until published), title, type, status, acknowledgment, published at. Lifecycle in the detail sheet footer, each gated on key + state: **Edit** (`notice.update`, draft), **Submit for approval** (`notice.update`, draft), **Approve and publish** (`notice.publish`, `pending_approval`, and `submitted_by !== me`; when equal the button is disabled with "You submitted this notice; another approver must publish it", G6). In the default role matrix no role holds both `notice.update` and `notice.publish` (§4: authors `school_admin`, publishers `principal`, `school_owner`), so this case arises only for a user with a custom role or two roles; the live test seeds one (Task 0.4), **Return to draft** (`notice.publish`, `pending_approval`), **Download PDF** (any viewer, `downloadBlob`). A "Waiting for my approval" quick filter (`status=pending_approval`) is the default for a viewer who holds `notice.publish` and not `notice.create`. A 422 on `approved_by` (the submitter rule, raced) shows the server's sentence. Drafts versus published: status badge (draft neutral, pending warning, published success, archived muted); published rows are read-only everywhere |
| D7 | Audience targeting | What the API resolves (`audience.py`): `all`, `staff`, `students`, `guardians`, `class` (guardians of the classes' students), `section` (guardians of the sections' students). `custom` is not offered: no endpoint lists arbitrary tenant users to pick from (`/message-threads/recipients` is staff only, 20 rows), the same call broadcast made. `staff` with `role_slugs` and `students`/`guardians` narrowed by `house_ids` are also left out of v1: no role list endpoint exists for tenants, and houses add a fourth picker for a rare case; both are listed as deferred. The pickers move out of `broadcast/audience-step.tsx` into a shared `features/communication/audience/audience-fields.tsx` (type radio, class checklist, class-then-section checklist), and `buildAudience(values)` in `audience/audience-schema.ts` builds `{audience_type, audience_filter}` with only the keys the type reads. Broadcast keeps its own campus picker (scope-driven) and imports the shared fields; its tests must stay green unchanged. Labels name the resolved recipients ("Guardians of the selected classes") because §8's worked example surprised readers |
| D8 | Notice form | Fields: `title`, `body` (plain text), `notice_type` (`general`, `circular`, `event`, `urgent`), audience (D7, no campus: `Notice` has no `campus_id`), `requires_acknowledgment`, `valid_until` (date, optional, not in the past), `show_on_website`. Not shown: `publish_at` (G3), `attachments` |
| D9 | Body text | Plain `Textarea` and `whitespace-pre-wrap` rendering; never `dangerouslySetInnerHTML`. `public.py` already reduces bodies to plain text for the website. Rich text waits for G15 |
| D10 | Templates screen (PR B) | Two views on one tab. **Catalog**: the platform defaults from `GET /notification-templates:defaults` (G1) grouped by code, a row per channel, each marked "Default" or "Overridden" (joined with `GET /notification-templates?page_size=100`, following `next`), filters channel and "overridden only". **Editor** (a `ResponsiveDialog`): subject (hidden for `sms`/`whatsapp`, required otherwise, ≤ 200), body, `is_active`, `name` (prefilled from the code's trigger description, ≤ 150). The declared variables are listed as insertable chips (`{{ notice.title }}`), and the client rejects a `{{ x }}` not in the declared set with the same rule as `assert_override_is_valid` (the server's 422 with `meta.undeclared_variables` maps under `body`). For `sms`, a character and segment counter (160 GSM-7 / 70 otherwise; a warning, not a block, per §11). **Preview** after save (`:preview`; G14). **Reset to default** = `DELETE` the override (confirm dialog; the platform default applies again, `resolve.py`). **Deactivate** toggles `is_active` (keeps the text, uses the default). `code`/`channel` are fixed after creation, as the server enforces. Locale fixed to `en`, stated on screen (G13) |
| D11 | Preferences (PR B) | Move `PortalPreferences`' matrix into `features/communication/preferences/preference-matrix.tsx` (namespace `communication.preferences`, the shared category and channel labels moved with it) and render it from both `/portal/settings` (unchanged behaviour, its test moves and stays green) and the new staff tab. Own matrix only: the spec's key is scope `own` and the endpoint has no user parameter, so **no admin view of other users**. `emergency` row locked on every channel (server-enforced). Channels without an adapter (`sms`, `push`, `whatsapp`) stay editable, with a note that they are not delivered yet, as the broadcast screen labels them |
| D12 | Delivery logs (PR B) | Read-only directory: filters channel, status, provider, template code (G8), date range (`created_at__gte/__lte` from a date-range picker, the school's local day boundaries via the existing date helpers); columns created at, channel, template code, recipient (D13), status badge, attempts, last attempt; cursor pagination, 25 a page, sort `created_at`/`last_attempt_at`. Summary chips above the table from `:summary?group_by=status` with the same filters. Detail sheet (fetched with `retrieve`, D13): full address, subject, body, provider, provider message id, error message, delivered at, and `notification_id` with a "Show all deliveries of this notification" link (`?notification_id=`). No export button (G9) |
| D13 | PII in delivery logs (user decision 2026-12-01, SEC-17.3) | **Masked on the server.** The list action uses `DeliveryLogListSerializer`: `recipient_address` masked by one server helper `mask_address` in `delivery/masking.py` (`a***@example.com`, `+92*******12`, short or unrecognised values fully masked) and no `body`. `retrieve` keeps `DeliveryLogSerializer`, everything, to the same `communication.delivery-log.view` holders: no new permission key. Opening one row is a deliberate, single-record read for triage; the list no longer ships every recipient's contact details and message text in bulk. The dashboard renders what it gets and has no masking helper of its own. `:summary` is counts only and unchanged |
| D14 | Services | New modules `announcements`, `notification-templates`, `delivery-logs`; extend `notices` with `createNotice`, `updateNotice`, `submitNotice`, `publishNotice`, `returnNoticeToDraft`, `downloadNotice`. Endpoint constants in `endpoints.ts` for every path used and no other; each module's `-type.ts` aliases `ApiSchemas[...]`; `services/__tests__/index.test.ts` gains the three new keys. Query modules: `announcements`, `notices` (existing), `notification-templates`, `delivery-logs`; every write invalidates its own module (a notice write also invalidates nothing else; publish does not change any dashboard home count) |
| D15 | i18n | New namespaces under `communication`: `announcements`, `notices`, `audience`, `templates`, `preferences`, `delivery`; tab labels under `communication.nav`. Every key in `en.json` and `ur.json`. Enum labels through `enumLabel` (status, audience type, notice type, channel, delivery status). Logical classes only (`ms-`, `me-`, `ps-`, `pe-`, `text-start`), and phone/email values in `dir="ltr"` spans so they do not reorder in RTL |
| D16 | Colours | Status badges use existing `Badge` variants (`secondary`, `warning`, `success`, `destructive`, `outline`); no new token needed. If one turns out to be needed, it follows root `CLAUDE.md`'s theme-token rule |
| D17 | Tests | Jest per screen and per service; mocked Playwright journeys for the two workflows and the template edit; live lane only for the two backend rules a stub cannot prove (Task A6). See each task |

## Alternatives considered (why not)

1. **One PR, or two (backend fixes folded into the screens PR).** Roughly 60 new dashboard
   files plus five backend changes, one with a migration; past module dashboards that size
   went through four review rounds. The fixes are wrong on `main` today regardless of any
   screen, so they go first as PR 0, and the screens split along the real seam (publishing
   workflow versus administration).
2. **Build scheduling (G3) in PR A so "publish or schedule" is complete.** It needs a new
   status transition, a Celery Beat sweep with at-most-once fan-out, and its own tests. That
   is a backend feature, not a gap a screen exposes, and it carries the same redelivery risk
   `deferred-work.md:61` already records for the notify task. Hiding `publish_at` is honest;
   showing a field the server ignores is not.
3. **Keep comparing with `created_by` and only expose it (the first draft of this plan).**
   That inherits L57's hole: after a return to draft, whoever resubmits can approve their own
   submission. Comparing with `submitted_by`, stamped on every `:submit`, is the rule the
   approval actually protects (the person asking for approval may not grant it), and it is
   the column L57's own fix (`results.processed_by`) introduced for the same reason.
   (`fees_finance.Expense`'s constraint also reads `created_by`; whether it has a resubmit path
   is out of scope here and is noted in `deferred-work.md` for a check.) Exposing the field also
   lets the UI disable the button instead of failing after a click.
4. **Dashboard-only audience validation (no G5).** §11 requires the server to reject
   foreign targeting ids with 404. The broadcast endpoint already does it
   (`_assert_all_found`); announcements and notices should not be the weaker door. Reusing the
   broadcast serializer also gives the contract a typed `audience_filter`, which the generated
   client then checks.
5. **A `custom` audience with a user picker.** No endpoint lists guardians, students and staff
   together by name for a tenant; building one is a search API with record-scope rules of its
   own. Deferred, as broadcast deferred it.
6. **Hard-code the template catalog in the dashboard (no G1).** It would copy the server's
   registry by hand and go stale with every module that registers a template (ADR-0014,
   declare once). **Seeding `is_system` rows at provisioning** (the model docstring's plan) was
   also considered: it needs a data migration for existing tenants and re-seeding whenever a
   module adds a template, and it duplicates the default text per tenant. A read-only
   endpoint over the registry has neither cost.
7. **A separate preferences page under an account menu.** The user dropdown's account links
   are still Metronic placeholders (`/account/home/...`); there is no staff account area to
   put it in. A Communication tab is reachable today; it can move when an account area exists
   (U2).
8. **Mask delivery addresses in the dashboard only (the first draft's D13).** Presentation,
   not protection: every list page would still ship each recipient's address and message
   body to the browser. SEC-17.3 asks for minimisation at the source, so the list serializer
   masks and drops `body`, and `retrieve` gives the full row to the same key for triage. A
   separate `delivery-log.view-pii` key was also considered and rejected: the two roles that
   hold `.view` are exactly the ones who triage, so a second key would grant the same people
   the same data.
9. **Copy the broadcast audience step into each form.** Three copies of the same pickers and
   request builder; ADR-0014 says share it.

## Global Constraints

- **L11 implementer brief overrides (carry these into every brief):**
  - Never run tests, lint, typecheck, `next build` or Playwright locally (ADR-0007). Commit,
    push, and read `gh pr checks <n> --watch` / `gh run view <id> --log-failed`.
  - Generators are not checks: run `apps/api/scripts/generate-openapi.sh` and
    `pnpm --filter @schoolhub/api-client generate` after every backend contract change, and
    commit their output with the change (L2, ADR-0005, invariant 6).
  - Stage only your own files, by path. Never `git add -A` or `git add .`.
  - Never create, edit or read any `.env*` file.
  - No AI attribution: no `Co-Authored-By` trailer, no "Generated with" line. The commit-msg
    hook and CI reject it.
  - Never `--no-verify` or `SKIP_HOOKS=1`. Fix what a hook rejects, at its cause.
  - Never commit or push without the user's go-ahead.
  - Write the report early, and update it as you go.
  - `fix` commits carry a `Root cause:` line (ADR-0016).
  - Run `docs/07-quality/agent-lessons.md` §2 before handing back.
- Load `schoolhub-dashboard-screen`, `schoolhub-api-services` and `schoolhub-testing` before
  the matching task; `schoolhub-backend-module` for PR 0 and Task B1.
- Permission gating in the UI is UX only; every rule is the server's. Never gate a control on
  a key the server does not check for that action (L3: check `required_permission_map`).
- Theme tokens only; no arbitrary-value colour utilities. Logical direction classes only.
- Every new user-facing string in `en.json` and `ur.json`.
- Files stay under the 400-line `max-lines` ceiling: split forms before, not after.
- Docs change in the same PR as the behaviour.

## Review Focus

1. **The approval gate (G6, L57).** `submitted_by` is written on every `:submit`, the service
   and the CHECK compare the approver with it, and the backfill leaves no live row violating
   the new constraint. Test the sequence: A submits, it is returned, B resubmits; B is refused
   and A is allowed. In the UI, Approve and publish is offered only on `pending_approval`, only
   to `notice.publish`, and disabled for the submitter. Return to draft and Submit map to the keys in `required_permission_map`
   (`:submit` is `notice.update`, `:return-to-draft` is `notice.publish`).
2. **G5 does not change broadcast behaviour.** Moving the audience-filter serializer must keep
   every broadcast test green unchanged, and the new announcement/notice validation must 404 a
   foreign id on create and on `PATCH`.
3. **G2 is a real fix, not a UI rule, and names its transitions (L18).** `PATCH` and `DELETE`
   on a published (or archived) announcement are 422 `DomainRuleViolation`; a `PATCH` on a
   draft still succeeds.
4. **The audience summary tells the truth.** `class`/`section` mean the guardians of those
   students (`audience.py`), and the confirm dialog says so.
5. **G1 exposes only what the registry holds.** Bodies and declared variables, no tenant data;
   the key is `communication.template.view`; the response is the same for every tenant.
6. **PII (G11).** The list response carries no `body` and only a masked address; `retrieve`
   returns the full row to `delivery-log.view` holders. No client-side masking exists to drift
   from the server's.
7. **Shared components.** The moved preference matrix and audience fields keep the portal and
   broadcast tests green without edits beyond imports.

## User decisions (2026-12-01)

| # | Decision |
|---|---|
| U1 | **Three PRs:** PR 0 (backend fixes G2, G5, G6, from `main`), PR A (announcements and notices, on PR 0), PR B (templates, preferences, delivery logs, on PR A) |
| U2 | **Approved:** staff preferences as the Communication tab "My notifications" (D11) |
| U3 | **Server-side masking** of delivery logs: the list masks `recipient_address` and omits `body`; `retrieve` returns everything to `delivery-log.view`; no new key; no client helper (D13, G11) |
| U4 | **Fix G1, G2, G5, G6, G8, G11 in this work; defer G3, G4, G7, G9, G10, G14, G15.** G6 now fixes the L57 submitter hole, not only the missing field |
| U5 | **Approved:** `custom`, `role_slugs` and `house_ids` audiences are left out of v1 and recorded as deferred |

## Tasks

Every test named below states the change that makes it fail (tests-that-fail-well §9); the PR
body repeats those lines as `verified / not run`. Load `schoolhub-testing` before writing any
test. Jest covers services, schemas, helpers and screens with a mocked API; the E2E mocked lane
covers the user journeys; the live lane covers only what needs the real database (Task 0.4).

### PR 0 — publish-rule fixes (`fix/communication-publish-rules`, from `main`)

Backend only. Load `schoolhub-backend-module` and `schoolhub-testing`. Regenerate
`apps/api/openapi.yaml` and `packages/api-client/src/schema.d.ts` with the generators after
each contract change and commit them with it (L2); grep `BroadcastAudienceFilter` and
`audience_filter` in `apps/dashboard`, `e2e` and `packages` and update every reference and
fixture in the same commit (L41).

#### Task 0.1: G2, published announcements are read-only

Files: `announcements/serializers.py`, `announcements/viewset.py`,
`announcements/tests/test_endpoints.py`.

- [ ] `AnnouncementSerializer.validate`: when `self.instance` is `published` or `archived`,
      raise `DomainRuleViolation({"status": "Only a draft or scheduled announcement can be
      edited."})` (422, the module's domain-rule code, not DRF's 400). The rule covers exactly
      these transitions: any `PATCH` of a published or archived row (L18).
- [ ] `AnnouncementViewSet.perform_destroy`: anything but `draft` raises
      `DomainRuleViolation({"status": "Only a draft announcement can be deleted."})`, then
      `super()`.
- [ ] Tests, each asserting the exact status code:
  - `test_patch_published_announcement_is_422` (row unchanged). Fails when the status check in
    `validate` is removed, or when it raises `ValidationError` (400).
  - `test_delete_published_announcement_is_422` (`deleted_at` still null). Fails when the guard
    in `perform_destroy` is removed.
  - `test_patch_draft_announcement_succeeds` (200, title changed): L18's negative test. Fails
    when the check is written as "any instance".
  - `test_delete_draft_announcement_soft_deletes` (204). Fails when the guard refuses drafts.
- [ ] Commit `fix(communication): refuse edits and deletes of published announcements`, with
      `Root cause: AnnouncementSerializer and AnnouncementViewSet never checked status, though
      the registered keys describe draft-only edit and delete.`

#### Task 0.2: G5, audience targets checked against the tenant

Files: new `apps/api/apps/communication/audience_serializers.py`;
`broadcasts/serializers.py`; `announcements/serializers.py`; `notices/serializers.py`;
`tests/test_cross_tenant.py`; `broadcasts/tests/test_preview.py` (imports only).

- [ ] Move `TARGETING_ID_KEYS`, `BroadcastAudienceFilterSerializer` (renamed
      `AudienceFilterSerializer`) and `_assert_all_found` into `audience_serializers.py`, with
      `validate_audience_targets(audience_filter, *, tenant_id, campus_id=None) -> dict`
      holding the loop now inside `BroadcastRequestSerializer.validate` (it returns the
      JSON-ready filter). The broadcast serializer calls it; its behaviour does not change.
- [ ] `AnnouncementSerializer` and `NoticeSerializer` declare
      `audience_filter = AudienceFilterSerializer(required=False, allow_null=True)` (the typed
      contract change ships here) and call `validate_audience_targets` in `validate`, with the
      tenant from `self.context["request"].tenant`, on create and on a `PATCH` that sends
      `audience_filter` or (announcements) `campus_id`. A foreign announcement `campus_id` is
      404 too.
- [ ] Tests in `test_cross_tenant.py` (404, never 403, nothing written):
  - foreign `class_ids`, `section_ids`, `campus_id` on announcement create and `PATCH`, and
    foreign `class_ids` on notice create and `PATCH`. Fail when that serializer stops calling
    `validate_audience_targets`.
  - `test_mixed_own_and_foreign_class_ids_is_404`: one own and one foreign class id in one
    request is refused whole, and nothing is saved. Fails if the check filters to known ids
    instead of comparing counts.
  - Existing broadcast tests stay green with import-only edits (the proof the move is
    behaviour-free).
- [ ] Commit `fix(communication): check announcement and notice audiences against the tenant`,
      with `Root cause: only the broadcast serializer validated audience_filter ids, so
      announcements and notices stored foreign ids and failed later as an empty audience
      instead of §11's 404.`

#### Task 0.3: G6, the approver is compared with the submitter (L57)

Files: `models.py` (`Notice.submitted_by`, constraint), new migration
`0008_notice_submitted_by.py`, `notices/services/submit.py`, `notices/services/publish.py`,
`notices/serializers.py`, `notices/tests/test_workflow.py`, `notices/tests/test_endpoints.py`,
`notices/tests/test_portal.py`, `docs/05-database/entities/communication.md`.

- [ ] `Notice.submitted_by = UUIDField(null=True, blank=True, help_text="users(id); who last
      sent it for approval.")`.
- [ ] Migration `0008`: `AddField` (nullable, so no `db_default` is needed: existing drafts have
      no submitter); a `RunSQL` backfill `UPDATE notices SET submitted_by = created_by WHERE
      status <> 'draft' AND submitted_by IS NULL` (the only submitter the old rule knew; it
      keeps every published row valid, since its approver already differs from `created_by`),
      with a reverse no-op; `RemoveConstraint notices_approver_not_drafter`; `AddConstraint
      notices_approver_not_submitter` (`approved_by IS NULL OR approved_by <> submitted_by`).
      Grants on `notices` are table-level (`0004_rls_policies.py`), so the new column needs
      none.
- [ ] `submit_notice` sets `locked.submitted_by = actor_id` on every submit (first and
      resubmit) and saves it in `update_fields`. `publish_notice` compares `actor_id` with
      `locked.submitted_by`, message "The person who submitted a notice for approval cannot
      approve it (auth-and-rbac §2.4)." under `approved_by`. `return_notice_to_draft` leaves
      `submitted_by` alone (the next `:submit` rewrites it).
- [ ] `NoticeSerializer` exposes `submitted_by` (read-only) instead of adding `created_by`.
      `PortalNoticeSerializer` unchanged.
- [ ] Tests:
  - `test_resubmitter_is_refused_and_original_submitter_may_approve` (L57): A submits, a
    principal returns it to draft, B resubmits; B's `:publish` is 422 on `approved_by` and A's
    is 200 with a `notice_no`. Fails when `publish.py` compares `created_by`, or when
    `submit.py` stamps only on the first submit.
  - `test_submit_stamps_submitted_by` (fails when the field is not in `update_fields`).
  - `test_check_constraint_refuses_submitter_as_approver`: a direct `.update()` setting
    `approved_by = submitted_by` raises `IntegrityError`. Fails when the migration keeps the
    old constraint.
  - `test_staff_notice_exposes_submitted_by` and `test_portal_notice_omits_submitted_by`.
- [ ] Commit `fix(communication): compare a notice's approver with its submitter`, with
      `Root cause: publish_notice and notices_approver_not_drafter read created_by, which no
      resubmit rewrites, so after a return to draft the resubmitter could approve their own
      submission (L57).`
- [ ] Entity doc: `submitted_by` row and the renamed constraint.

#### Task 0.4: live lane for G5 and the approval gate

Files: `apps/api/core/rbac/management/commands/seed_e2e_data.py`,
`e2e/src/lib/seed-constants.ts`, new `e2e/tests/live/api/communication-publishing.spec.ts`.

These two rules need the real database (a second tenant's rows, the CHECK constraint, real
role assignments), so they are live, not mocked. G2 is not here: it is a serializer rule with
no RLS or cross-tenant element, and Task 0.1's backend tests prove it.

- [ ] Seed change: add `communication.notice.view` and `communication.notice.publish` to
      `E2E_PRINCIPAL_PERMISSIONS` (§4 grants both to `principal`), and a new identity
      `E2E_COMMS_NOTICE_AUTHOR_APPROVER_EMAIL = "e2e-comms-notice-dual@schoolhub.test"` holding
      a custom role made with `ensure_role_with_permissions(tenant,
      "e2e-notice-author-approver", "Notice author and approver", [...])` with
      `communication.notice.view`, `.create`, `.update` and `.publish`. No default role holds
      both `.update` and `.publish`, so only a custom role reproduces L57's sequence with two
      people who can each submit and approve. The seeded owner (`E2E_ADMIN_EMAIL`, every key)
      is the other. Mirror the email in `e2e/src/lib/seed-constants.ts`.
- [ ] Spec (worker-scoped `liveApiClient`, `e2e/AGENTS.md` throttle rules, nightly lane only):
  - G5: as the owner, `POST /announcements` naming the other tenant's class → 404; with one own
    and one foreign class → 404; nothing created.
  - Gate: the owner (A) creates and submits a notice; the principal returns it to draft; the
    dual-role user (B) resubmits; B's `:publish` → 422 on `approved_by`; A's `:publish` → 200
    with a `notice_no`.

#### Task 0.5: docs and hand-off for PR 0

- [ ] Module doc §16 (notices line: `submitted_by` in the staff shape; audience ids 404) and §20
      (a short "PR 0 fixes" note), `docs/deferred-work.md` (check `fees_finance.Expense`'s
      `created_by` constraint for the same resubmit hole). `graphify update .`.
- [ ] `change-reviewer`; after the user's go-ahead, commit by path, push, `gh pr create --base
      main` with ELI5, mutation-proof lines, labels `bug`, `needs review`, assignee `@me`.

### PR A — announcements and notices (stacked on PR 0)

#### Task A2: services

Files: `apps/dashboard/src/services/endpoints.ts`; new `services/modules/announcements/`
(`-type.ts`, `-constant.ts`, `-helper.ts`, `.schema.ts`, `-service.ts`, `index.ts`,
`__tests__/announcements-service.test.ts`); `services/modules/notices/*` (extended);
`services/index.ts`, `services/types.ts`; `services/__tests__/index.test.ts`.

- [ ] `endpoints.announcements = { list, detail(id), publish(id) }`; extend `endpoints.notices`
      with `submit`, `publish`, `returnToDraft`, `download` (colon-action paths exactly as
      `openapi.yaml`). Update the `notices` comment ("staff manage (not called here)").
- [ ] Announcements: `listAnnouncements(query)` (`fetchPage`, cursor), `fetchAnnouncement`,
      `createAnnouncement`, `updateAnnouncement` (drops `undefined`), `deleteAnnouncement`,
      `publishAnnouncement`. Types alias `ApiSchemas["Announcement"]`,
      `["PatchedAnnouncement"]`, `["AnnouncementStatusEnum"]`, `["CommunicationAudienceTypeEnum"]`.
      `toAnnouncementsQueryParams` maps camelCase query to the filter names.
- [ ] Notices: `createNotice`, `updateNotice`, `submitNotice`, `publishNotice`,
      `returnNoticeToDraft`, `downloadNotice` (`apiClient.downloadBlob`). A type guard
      `isStaffNotice(row: NoticeRead): row is NoticeRecord` (`"status" in row`) in
      `notices-helper.ts`, used by the staff screen so a portal-shaped answer never renders as
      staff data.
- [ ] Tests: one per function asserting the exact path, method and body (fail when the path
      constant or body mapping changes); `toAnnouncementsQueryParams` drops empty filters;
      `isStaffNotice` true for a `Notice` fixture and false for a `PortalNotice` fixture;
      `index.test.ts` lists `announcements`.

#### Task A3: shared audience fields

Files: new `features/communication/audience/audience-fields.tsx`, `audience-schema.ts`,
`audience-summary.ts`, `__tests__/audience-fields.test.tsx`, `__tests__/audience-schema.test.ts`;
`features/communication/broadcast/audience-step.tsx`, `broadcast-form-schema.ts`.

- [ ] Move the audience-type radio and the class / class-then-section checklists out of
      `audience-step.tsx` into `AudienceFields({ values, onChange, errors, idPrefix, types })`.
      `AudienceStep` keeps its campus picker and renders `AudienceFields`.
- [ ] `audience-schema.ts`: `AUDIENCE_TYPES` (`all`, `staff`, `students`, `guardians`, `class`,
      `section`), the zod refinements (class needs ≥ 1 class, section ≥ 1 section) and
      `buildAudience(values) -> { audience_type, audience_filter }` with only the key the type
      reads; `audienceToFormValues(record)` for edit prefill (a section audience's class is
      recovered from `useSections` data, or the picker opens on the first class holding a
      selected section). `buildBroadcastRequest` uses `buildAudience`.
- [ ] `audience-summary.ts`: `describeAudience(record, names, t)` → "Guardians of Class 6,
      Class 7", "All staff", used by lists, the detail sheets and the publish confirm.
- [ ] Tests: `buildAudience` sends no `audience_filter` for `all` and only `section_ids` for
      `section` (fails when a stale `class_ids` leaks into a section audience);
      `describeAudience` says "Guardians of" for `class` and `section`; the existing broadcast
      tests pass with import-only edits.

#### Task A4: announcements screen

Files: new `features/communication/announcements/` — `announcement-form-schema.ts`,
`announcement-form-dialog.tsx`, `announcement-row.ts`, `announcement-columns.tsx`,
`announcement-filters.tsx`, `announcement-directory-table.tsx`, `announcement-toolbar.tsx`,
`announcement-detail-sheet.tsx`, `publish-announcement-dialog.tsx`,
`delete-announcement-dialog.tsx`, `announcements-constant.ts`, `__tests__/*`; new
`app/(app)/communication/announcements/page.tsx`; `config/paths.ts`;
`features/communication/communication-sections.ts` and its test; `messages/en.json`,
`messages/ur.json`.

- [ ] Shape per `schoolhub-dashboard-screen` §3-§7 and D4, D5, D7, D9. URL state: `q`,
      `status`, `audience_type`, `campus_id`, sort, page size, `id` (open sheet).
- [ ] Form schema: `title` trimmed 1-200, `body` trimmed ≥ 1, `expires_at` optional and after
      now, audience refinements from A3. On edit, cleared optionals send `null`
      (`campus_id`, `expires_at`).
- [ ] Row actions: Edit/Delete only when the key is held **and** status is `draft` or
      `scheduled` (Delete only `draft`); Publish only with `announcement.publish` and status not
      `published`/`archived`.
- [ ] Publish dialog: `useConfirmAction`; body shows `describeAudience` and campus; error shows
      the server's sentence (`resolveErrorMessage(..., "non_field")`), including the empty
      audience 422 and an `audience_filter` 404.
- [ ] Section entry and path (D1, D3); `communication-sections.test.tsx` asserts the new order
      and that `school_owner` lands on Notices.
- [ ] Tests (`renderWithProviders`, mocked `Services`):
  - `lists announcements with status badges and the audience in words`.
  - `hides Edit and Delete on a published announcement` (fails when the state check is dropped
    from the columns hook).
  - `hides New announcement without communication.announcement.create`; `hides Publish without
    communication.announcement.publish`.
  - `maps a server field error under the field` (422 on `title`) and `shows a 404 on
    audience_filter as the form message`.
  - `publish shows the empty-audience sentence and keeps the dialog open`.
  - `sends section_ids only for a section audience` (form submit body).
  - `opens the detail sheet from ?id=`.

#### Task A5: notices screen

Files: new `features/communication/notices/` — `notice-form-schema.ts`,
`notice-form-dialog.tsx`, `notice-row.ts`, `notice-columns.tsx`, `notice-filters.tsx`,
`notice-directory-table.tsx`, `notice-toolbar.tsx`, `notice-detail-sheet.tsx`,
`notice-lifecycle-actions.tsx`, `notices-constant.ts`, `__tests__/*`; new
`app/(app)/communication/notices/page.tsx`; `config/paths.ts`, sections, messages.

- [ ] Shape per D6, D7, D8. `notice-lifecycle-actions.tsx` holds the four transitions; each is
      a `useConfirmAction` with its own copy; Return to draft says the drafter can edit and
      resubmit (no comment field, G7).
- [ ] The submitter check compares `notice.submitted_by` (PR 0, Task 0.3) with
      `useCurrentUser().data.id`; it only disables the button. The server's `approved_by` 422 still renders if reached.
- [ ] Default filter: `status=pending_approval` for a viewer with `notice.publish` and without
      `notice.create`; otherwise all. Stated in the toolbar ("Waiting for approval: 3").
- [ ] Download PDF saves `notice-<notice_no or id>.pdf`.
- [ ] Tests:
  - `offers Submit on a draft to notice.update holders only`.
  - `offers Approve and publish on pending_approval to notice.publish holders`.
  - `disables Approve for the submitter with the reason` (fails when the comparison is removed
    or reads `created_by`: the fixture has a different `created_by` and `submitted_by`).
  - `shows the server sentence when publish is refused for the submitter` (422 `approved_by`).
  - `return to draft moves the row back to Draft after refetch` (invalidates `notices`).
  - `edit is not offered on a pending or published notice`.
  - `an approver lands on pending approval by default`; `an author lands on all`.
  - `never renders a portal-shaped row` (`isStaffNotice` false → row skipped, fails if the guard
    is removed).

#### Task A6: E2E

Files: `e2e/src/mocks/domains/communication.ts` (or a new `communication-publishing.ts` if it
passes 400 lines), `e2e/src/mocks/domains/communication-store.ts`,
`e2e/src/pages/dashboard/communication/announcements.page.ts`, `notices.page.ts`,
`e2e/src/pages/index.ts`, `e2e/src/fixtures/index.ts`, new
`e2e/tests/dashboard/communication-announcements.spec.ts`,
`communication-notices.spec.ts`. (The live spec ships with the fixes in PR 0, Task 0.4.)

- [ ] Mocked: draft an announcement for two classes' guardians → publish → it shows Published and
      loses Edit/Delete; publish refused with the empty-audience 422 sentence. Notice: admin drafts
      and submits; principal sees it under "Waiting for approval", approves, `notice_no` appears;
      the submitter (a user whose `/auth/me` fixture holds both `notice.update` and
      `notice.publish`, as a custom role would, D6) sees Approve disabled.
      Stubs built with `ok`/`fail`/`pagedList`, the 422 shapes copied from the real
      `DomainRuleViolation` envelope (L5).

#### Task A7: docs and hand-off for PR A

- [ ] `docs/03-modules/communication.md` §20: a "Built (PR E — announcements and notices
      dashboard)" table (screens, gating, the submitter rule in the UI, tests, deferred).
- [ ] `docs/project-status.md` row 4: announcements and notices screens built.
- [ ] `docs/deferred-work.md`: shrink the PR D entry to what PR B still owes; add G3, G4, G7,
      G15, and `custom` / `role_slugs` / `house_ids` audiences (U5).
- [ ] A lesson in `agent-lessons.md` only if a reviewer or CI catches a mistake.
- [ ] `graphify update .` after the code changes.
- [ ] `change-reviewer` with this plan; then, after the user's go-ahead, commit by path, push,
      `gh pr create --base fix/communication-publish-rules` (retarget to `main` when PR 0
      merges) with an ELI5 section, the mutation-proof lines, the `needs review` and `feature`
      labels, assignee `@me`. Watch `gh pr checks`.

### PR B — templates, preferences, delivery logs (stacked on PR A)

#### Task B1: backend fixes G1, G8, G11

Files: `template_overrides/serializers.py`, `template_overrides/viewset.py`,
`template_overrides/urls.py`, `template_overrides/tests/test_endpoints.py`;
`delivery/filters.py`, `delivery/serializers.py`, `delivery/viewset.py`, new
`delivery/masking.py`, `delivery/tests/test_endpoints.py`, new `delivery/tests/test_masking.py`;
`e2e/tests/live/api/communication-threads-broadcast.spec.ts` (it reads `/delivery-logs` list
rows; check which fields it asserts and switch any `body` or address read to `retrieve`, L7);
`tests/test_cross_tenant.py` (not
needed: G1 reads no tenant data; state that in the PR); regenerated contract.

- [ ] **G1.** `GET /notification-templates:defaults`, key `communication.template.view`
      (`required_permission_map["defaults"]`), routed before `*router.urls` with
      `pagination_class=None, filter_backends=[]` (Context7 note; same as `:unread-count`).
      Returns `registry.all()` as `PlatformTemplateSerializer(many=True)`: `code`, `channel`,
      `subject`, `body`, `variables` (sorted declared set), `description` (from the trigger
      catalog entry whose `template_code` matches, else `""`). Every registered template is
      listed, including those of modules the tenant has switched off: an override for a
      disabled module is harmless, and the list stays static. The docstring says so.
- [ ] **G8.** `DeliveryLogFilterSet.template_code` (exact).
- [ ] **G11 (D13).** `DeliveryLogListSerializer`: the list fields minus `body`, with
      `recipient_address` as a `SerializerMethodField` returning `mask_address(value)`.
      `DeliveryLogViewSet.get_serializer_class` returns it for `list` and `DeliveryLogSerializer`
      otherwise, with `@extend_schema_view(list=...)` so the contract shows both shapes.
      `mask_address`: an email keeps the first character of the local part and the whole
      domain; a phone keeps a leading `+`, the first two digits and the last two; anything
      shorter than 5 characters, or of neither shape, is fully masked.
- [ ] Tests: `test_defaults_lists_registry_templates` (asserts one known `(code, channel)` with
      its declared variables; fails when the action returns overrides instead);
      `test_defaults_needs_template_view` (403 without the key); `test_defaults_is_not_paginated`
      (a list, no `meta.pagination`); `test_filter_by_template_code` (fails when the filter is
      missing: both rows come back); `test_list_masks_address_and_omits_body` (the exact masked
      string, and no `body` key; fails when `list` uses the full serializer);
      `test_retrieve_returns_full_address_and_body` (fails if masking leaks into `retrieve`);
      `test_mask_address` table test (an email, a `+92` phone, a 4-character value, a string of
      neither shape).
- [ ] Commit `fix(communication): mask delivery addresses and drop bodies from the delivery
      list`, with `Root cause: the list reused the detail serializer, so every page shipped each
      recipient's address and message (SEC-17.3).`

#### Task B2: services

Files: `endpoints.ts`; new `services/modules/notification-templates/`, `delivery-logs/`
(five files each + tests); `services/index.ts`, `types.ts`, `__tests__/index.test.ts`.

- [ ] `endpoints.notificationTemplates = { list, detail(id), preview(id), defaults }`;
      `endpoints.deliveryLogs = { list, detail(id), summary }`.
- [ ] Templates: `listTemplateOverrides` follows cursor pages at `page_size=100` up to
      `TEMPLATE_OVERRIDES_MAX_PAGES` (named in `notification-templates-constant.ts` with its
      reason: a tenant has at most one live `en` row per registered code × channel, which fits
      in a few pages), and throws if a further `next` remains rather than truncating silently; `listPlatformTemplates`, `createTemplateOverride`,
      `updateTemplateOverride`, `deleteTemplateOverride`, `previewTemplateOverride`.
      `notification-templates-helper.ts`: `placeholdersIn(text)` with the server's regex
      (`\{\{\s*([a-z0-9_.]+)\s*\}\}`, case-insensitive, `core/notifications/templates.py:54`),
      `SUBJECTLESS_CHANNELS`, `smsSegments(text)`. The delivery list row type is
      `ApiSchemas["DeliveryLogList"]`, the detail `["DeliveryLog"]`.
- [ ] Delivery logs: `listDeliveryLogs(query)`, `fetchDeliveryLog`, `fetchDeliverySummary(query,
      groupBy)`; query params mapped in `delivery-logs-helper.ts`.
- [ ] Tests: path/method/body per function; `placeholdersIn("{{ a.b }} {{c}}")` →
      `["a.b","c"]` (fails if the regex drops the inner spaces rule); `smsSegments` at 160/161
      GSM and 70/71 Unicode boundaries; `listTemplateOverrides throws past
      TEMPLATE_OVERRIDES_MAX_PAGES` (fails if the bound is removed or the loop stops silently).

#### Task B3: templates screen

Files: new `features/communication/templates/` — `template-catalog.tsx`,
`template-catalog-row.ts`, `template-editor-dialog.tsx`, `template-editor-schema.ts`,
`template-variables.tsx`, `template-preview.tsx`, `reset-template-dialog.tsx`,
`__tests__/*`; new `app/(app)/communication/templates/page.tsx`; paths, sections, messages.

- [ ] Per D10. Catalog rows join defaults with overrides on `(code, channel)` (key
      `${code}:${channel}`, unique by the server's constraint for `locale="en"`; L8).
- [ ] Editor schema: subject required unless subjectless, forbidden when subjectless; body ≥ 1;
      every placeholder in the declared set (message lists the unknown names). Server 422
      `meta.undeclared_variables` → error under `body`.
- [ ] Buttons gated on `communication.template.update`; viewers without it see the catalog and
      the text read-only.
- [ ] Tests: `marks overridden rows`; `creating an override posts code, channel, locale en and the
      prefilled name`; `rejects an undeclared placeholder before sending` (fails when the
      declared-set check is removed); `maps the server's undeclared_variables under body`;
      `hides subject for sms`; `reset deletes the override and the row shows Default`;
      `read-only without template.update`.

#### Task B4: preferences tab

Files: move `features/portal/preferences/portal-preferences.tsx` and `preference-labels.ts` to
`features/communication/preferences/preference-matrix.tsx` / `preference-labels.ts`;
`app/(portal)/portal/settings/page.tsx` imports it; new
`app/(app)/communication/preferences/page.tsx`; move its test to
`features/communication/preferences/__tests__/preference-matrix.test.tsx`; messages (move the
`portal.preferences` keys to `communication.preferences`, both locales).

- [ ] Per D11. Behaviour unchanged; the component takes no role-specific props.
- [ ] Tests: the moved tests unchanged apart from imports and namespace; add
      `the staff page renders the matrix` and `the emergency row is locked` (fails if
      `LOCKED_CATEGORY` is not applied).

#### Task B5: delivery logs screen

Files: new `features/communication/delivery/` — `delivery-row.ts`, `delivery-columns.tsx`,
`delivery-filters.tsx`, `delivery-directory-table.tsx`, `delivery-summary.tsx`,
`delivery-detail-sheet.tsx`, `__tests__/*`; new
`app/(app)/communication/delivery-logs/page.tsx`; paths, sections, messages.

- [ ] Per D12, D13. Template code filter options from `listPlatformTemplates` codes. Date range
      sends ISO datetimes at the school's local day start and end.
- [ ] No client masking: the list renders the server's masked value as given; the detail sheet
      fetches `retrieve` and shows the full address in a `dir="ltr"` span.
- [ ] Tests: `renders the masked address the list returns` (and never calls `retrieve` for the
      list); `the detail sheet fetches the row and shows the full address and body`;
      `summary chips follow the filters` (the summary call receives the same params);
      `filters by notification from the detail link`; `no export button`.

#### Task B6: E2E

- [ ] Mocked `e2e/tests/dashboard/communication-admin.spec.ts`: override the
      `communication.notice-published` email template (insert a variable chip, save, preview
      shows `[notice.title]`), reset it to default; turn off SMS for Fees in My notifications and
      see the emergency row locked; open a failed delivery from the filtered list and see the
      full address. Page objects and fixtures registered in the barrels.
- [ ] Live: none. G1 reads a static registry, G8 is a filter and G11 a serializer choice; the
      backend tests cover all three, and
      nothing here depends on RLS beyond what `/delivery-logs` already proves in
      `communication-threads-broadcast.spec.ts`.

#### Task B7: docs and hand-off for PR B

- [ ] §20 "Built (PR F — templates, preferences and delivery dashboard)"; §16 adds
      `GET /notification-templates:defaults` and the `template_code` delivery filter.
- [ ] `project-status.md`: communication full-stack complete for beta, with the deferred list.
- [ ] `deferred-work.md`: delete the PR D entry; add G9, G10, G13 (already there: confirm) and
      G14. §16's delivery-logs line says the list is masked and bodiless and `retrieve` is full.
- [ ] `graphify update .`; `change-reviewer`; after the go-ahead, commit by path, push,
      `gh pr create --base feat/communication-staff-screens` (retarget when A merges),
      ELI5, mutation-proof lines, labels, assignee.

## Amendments (PR A)

Deviations found while building PR A (stop rule 3), each recorded in the PR body and the report:

1. **No stat chips and no "Waiting for approval: N" count (D4, D6).** Announcements and notices use
   the default `CursorPagination`, which reports no `total_count`. A count needs
   `CountedCursorPagination`, a backend change; deferred in `docs/deferred-work.md`. The approver's
   default `status=pending_approval` filter ships without a number.
2. **`publish_at` is not a sortable column (D4).** Nothing sets it before scheduling (G3); only
   `created_at` sorts.
3. **The Everyone audience filters as `audience_type=everyone` in the URL.** `all` is the list
   filters' "no filter" value (`FILTER_ALL`), so it cannot also name the Everyone audience.
4. **A `404` on save shows one sentence** naming a class, section or campus from another school, or
   a record that is gone, instead of the generic "could not find" text.
5. **The notice lifecycle is in the detail sheet only (D6);** announcements keep row actions and
   repeat them in their sheet's footer.
6. **Shared code moved rather than copied:** `useCollectionList` to `src/hooks/`;
   `isoToLocalInput` / `localInputToIso` (two copies) to `lib/helpers.ts`; the communication
   endpoints and type re-exports to `endpoints-communication.ts` / `types-communication.ts` (the
   400-line cap); the offered audience types to `features/communication/audience/audience-types.ts`,
   which `BROADCAST_AUDIENCE_TYPES` aliases.
7. **Audience edits (review round 1).** An edit sends `audience_type` / `audience_filter` only when
   the author changed the audience (L72), and a changed class audience keeps only active classes;
   the form says how many saved classes are no longer active. A saved section audience's class is
   found from one `GET /sections?is_active=true`, not one read per class. Its rows are a new
   `ClassedSectionOption` (`id`, `name`, `class_id`) rather than a wider `SectionOption`, which
   would have needed `class_id` in every per-class section fixture. Class lists are read only with `school.class.view` (L55). The broadcast step's campus
   picker now renders after the audience pickers.

## Amendments (PR B)

Deviations found while building PR B (stop rule 3), each recorded in the PR body and the report:

1. **G11's address is masked at write, not at read.** `core.notifications.services.notify` already
   stores `mask_address(address)`, so no second helper (`delivery/masking.py`) was added: a read-time
   mask would mask a masked value. `mask_address` itself now follows D13's rule (review round 1):
   an email keeps the first character of the local part and the whole domain (`p*****@example.test`),
   a phone keeps a leading `+`, the first two digits and the last two (`+92********67`), and anything
   shorter than five characters, or of neither shape (an in-app user id), is masked whole. Its
   existing tests moved to that rule, with a table test. The list serializer
   (`DeliveryLogRowSerializer`, contract `DeliveryLogRow`, named so the paginated schema is not
   `PaginatedDeliveryLogListList`) drops `subject`, `body` and `error_message`; `retrieve` returns
   them. Provider errors quote the recipient, so `deliver_notifications` stores the error as
   `<ExceptionClass>: <text>` with every occurrence of the real address replaced by its mask (a
   separate `fix`). "Full address" in D12, D13 and B6 is therefore the stored, masked address; the
   detail sheet shows that, and the E2E journey reads the message instead. Because a user id is now
   masked whole, the live threads spec checks who received a notification through the recipient's
   own `GET /notifications/{id}`.
   The user approved this U3 change on 2026-12-04 ("Masked only"): `retrieve` returns the stored,
   masked address with the subject and body, and the full address is never stored.
2. **`PlatformTemplate.channel` is the channel enum** (`ChoiceField`), so the client types it.
3. **Branch and base.** `feat/communication-templates-delivery`, on
   `feat/communication-announcements-notices` (PR A's branch; B7's base name was wrong).
4. **One set of channel labels.** The moved matrix reads `communication.channels`, which the
   broadcast already used; `portal.preferences.channels` is gone, so the portal's "Push" reads
   "Push notification". Category labels stay in `portal.notifications`, which the portal inbox
   also reads.
5. **No "not delivered yet" note on SMS, push and WhatsApp (D11).** No endpoint lists the channels
   with an adapter outside the broadcast preview, and a client list would go stale when one ships;
   deferred in `docs/deferred-work.md`.
6. **Templates for viewers.** Every row has View text (the default and the override, read-only);
   Preview is offered on any saved override, since `:preview` is keyed on `.view`.
7. **The day range is the viewer's local day.** No school-time-zone helper exists; the dashboard
   sends the viewer's local midnight and last millisecond as ISO.
8. **Provider filter options come from `:summary?group_by=provider`**, the providers used so far.
9. **Shared code moved rather than copied:** `formatDateTime` from the exam-subjects helper to
   `lib/helpers.ts`; the portal's `/notification-preferences` stub to a shared
   `notificationPreferencesModule`.
10. **The live threads spec (L7)** filters push rows by `template_code` and re-reads each by id for
    its body, since the list no longer carries it.
11. **D12 changed: only `created_at` sorts (review round 1).** `last_attempt_at` is nullable, and the
    cursor paginator returned a 500 for page 2 of a sort over nulls; it left `ordering_fields` and the
    column is not sortable.
12. **The day range's upper bound is exclusive (L60, review round 1).** `DeliveryLogFilterSet` gained
    `created_at__lt`; the dashboard sends the next day's local midnight through `localMidnight`,
    moved from `payments-helper.ts` to `lib/helpers.ts`, so a row late on the last day is included.
13. **The template-code filter shows only with `communication.template.view`**, since its options
    come from `:defaults`; without the key it is hidden and `:defaults` is not called (L55).
14. **An SMS's Unicode length counts UTF-16 units**, as UCS-2 does: an emoji takes two.

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-11-30
- **Verdict:** REVISE — the approach is sound; U3 must mask on the server (SEC-17.3), G6 inherits L57's submitter hole, G2's status code is wrong, and G2+G5 should ship first as a standalone fix PR.
- **Findings addressed:**
  - U3 server masking: G11 and D13 now mask `recipient_address` and drop `body` in the list serializer, with `retrieve` full for `delivery-log.view` and no new key (Task B1); the client `maskAddress` helper is removed (Task B5); Alternative 8 and U3 rewritten.
  - G6 / L57 submitter hole: `submitted_by` is stamped on every `:submit`, `publish.py` and a replacement CHECK (migration `0008`, backfilled, no `db_default` needed for a nullable column) compare with it, the staff shape exposes it, and the A-B resubmit test is added (Task 0.3, PR 0 because it is a fix that is wrong on `main` today).
  - G2 status code: `PATCH` and `DELETE` on a published announcement raise `DomainRuleViolation` (422), tests assert the exact code, and L18's negative test (a draft `PATCH` succeeds) is added (Task 0.1).
  - G2 + G5 first: they ship in PR 0 (`fix/communication-publish-rules`, from `main`), with PR A stacked on it and PR B on A (D2, U1).
  - G5 commits and tests: `fix` commits with `Root cause:` lines, the typed `audience_filter` contract change in the same commit, and the mixed own-and-foreign ids test (Task 0.2).
  - Live notice test: the seed adds notice keys to `E2E_PRINCIPAL_PERMISSIONS` and a custom `e2e-notice-author-approver` role for a new dual identity; D6 notes that only a custom role holds both keys (Task 0.4).
  - Live lane scope: G2 dropped from the live spec; it keeps G5's cross-tenant 404 and the approval gate (Task 0.4).
  - `listTemplateOverrides` bound: `TEMPLATE_OVERRIDES_MAX_PAGES`, a named constant that throws past the bound (Task B2).
- **Unresolved:** none for the user.
