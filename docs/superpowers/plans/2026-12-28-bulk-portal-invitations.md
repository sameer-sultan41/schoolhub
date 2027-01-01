# Bulk Parent Portal Invitations: Implementation Plan

> **For agentic workers:**
> - REQUIRED SUB-SKILL: superpowers:executing-plans (or superpowers:subagent-driven-development). Steps use `- [ ]`.
> - Per PR: one `change-reviewer` pass with this plan, then one fix pass.
> - **Never run tests, lint, typecheck or `manage.py test` locally** (ADR-0007). "Read CI" means push, then `gh pr checks <n> --watch` / `gh run view <id> --log-failed`. Commit and push only after the user's go-ahead.
> - Generators are not checks: `apps/api/scripts/generate-openapi.sh`, then `pnpm --filter @schoolhub/api-client generate`.
> - Every subagent brief carries `docs/07-quality/agent-lessons.md` §2 and: stage only your own files by path; never touch `.env*`; no AI attribution; never `--no-verify`.
> - Skills: `schoolhub-backend-module`, `schoolhub-testing`, `django-celery` (API); `schoolhub-api-services`, `schoolhub-dashboard-screen` (dashboard); `qa-readiness` before writing tests and before QA handoff.

**Work tier:** 2

## Context

The student import (ADR-0066) creates guardians and sends nobody an invitation, because a wrong email would open a child's record to a stranger. Staff now invite each guardian from the student's profile: 500 students means hundreds of clicks, with no list of who has been invited.

**Goal:** Staff see every guardian with their email, children and invitation state, fix the problems, pick the ones they have checked, and invite them in one action.

**Architecture:** One query gives each guardian a *state* (ready, resend, problem, invited, active, inactive). The review list, the selection and the job all use that same query, so they cannot disagree. The job calls the existing `invite_to_portal` once per guardian, each in its own transaction. New code lives in `apps/student_management/portal_invitations/`. **No new table, permission key or migration.**

```
GET review list -> staff select -> POST :bulk-send (ids + versions) -> job
   job, per guardian: lock -> same state query -> same version check -> invite_to_portal + audit -> email on the bulk lane
```

**Tech stack:** Django 6.1, DRF, Celery, Next.js 16, Playwright.

**Spec:** `docs/03-modules/student-management.md` §4, §7, §16, §20; ADR-0033; ADR-0066; `docs/deferred-work.md` "Guardians cannot be invited to the portal in bulk".

**Workspace:** worktree `../schoolhub-portal-invites` from latest `origin/main`.

| PR | Branch | Base | Delivers |
| -- | ------ | ---- | -------- |
| A | `feat/portal-invites-review` | main | The state query, the review list and the selection endpoint |
| B | `feat/portal-invites-send` | A | The bulk invite job, the email lane, broker failures, the accept limit |
| C | `feat/portal-invites-dashboard` | B | The screen, the links to it, and the live test |

## Decisions

Rows marked **(you decide)** are product choices I made for you.

**Who is invited**

| # | Decision | Why |
| - | -------- | --- |
| 1 | **(you decide)** Guardians only. Students stay one at a time. | A student has no email on file, so somebody must type each one. |
| 2 | **(you decide)** Nothing is sent automatically, not even after an import. Staff select guardians on a review screen and confirm. | ADR-0066's reason still holds: a person must check the address. |
| 3 | **(you decide)** Only two states can be sent: `ready` (never invited) and `resend` (expired or not delivered). A guardian with a live invitation is skipped. | A second email cancels the first link, which confuses a parent who is about to click it. The single button still resends. |
| 4 | **(you decide)** `inactive` accounts are listed but not sent in bulk. An account anybody has ever signed in to counts as `inactive`, even if it was re-invited and that link expired. | Access was ended or the person left, so bringing them back is a decision about one person. Such an account also keeps its old address, which this list would not show. |
| 5 | An approval covers the address and the children it was given for. Each row carries a *version*: a digest of the email address and the ids of every child the invitation opens. If either changed since the list was read, the guardian is skipped as "changed since you reviewed". | `updated_at` is not enough: linking another child, or turning portal access on, does not touch the guardian's row. Lesson L278. |
| 6 | **(you decide)** "Select all 1,240 ready" is offered, and the confirmation shows the count. It approves rows nobody has scrolled through, but still only as they were when selected. | 2,000 guardians is 20 pages or more. |

**Problems the list shows** (these guardians cannot be selected)

| Code | Meaning | What staff do |
| ---- | ------- | ------------- |
| `no_email` | No address on file | Edit the guardian |
| `email_in_use` | The address belongs to another account in the school, or the guardian's own login is also a staff or student login | Use another address |
| `email_shared` | Two or more eligible guardians have this address and none has the account yet | Give one of them another address |
| `not_eligible` | No child who is enrolled and has portal access on | Open the student: enrol them, or turn access on |

| # | Decision | Why |
| - | -------- | --- |
| 7 | **(you decide)** Parents who share an email are all blocked, not "first one wins". | One address can hold one account per school. Picking one silently would leave the other parent out by row order. |
| 8 | **(you decide)** Parents with no email get nothing. No SMS. | There is no SMS provider yet (audit M2). The screen shows how many there are. |

**Sending**

| # | Decision | Why |
| - | -------- | --- |
| 9 | One background job, one transaction per guardian. One refusal does not stop the rest. | Same as the import and the certificate jobs. |
| 10 | Bulk emails go on the `bulk` queue. Single invitations stay on `transactional`. | 2,000 emails must not delay a password reset. |
| 11 | If the queue refuses an email, the invitation is marked "not delivered" and the error is still raised. The bulk job counts that guardian as `not_delivered` and stops. | Today the guardian shows "Invited" although nothing was sent. Carrying on would create thousands of accounts with no email. **This also changes single guardian, student, staff and first-owner invites:** their request still fails, but the invitation row is now honest. |
| 12 | At most 5,000 guardians a request. `Idempotency-Key` is required. | Bounds the job, and a retry gets the first answer. Two truly simultaneous requests may start two jobs; the per-guardian lock then stops a second email. |
| 13 | The job reads the sender's account, key and record scope again for every guardian. | Access can be removed while the job waits or runs. |
| 14 | The job's payload and result hold ids and codes only: no name, no email. One audit entry per guardian, as the single invite writes, plus one for the request. | Children's and parents' data stays out of job rows. |
| 15 | **(you decide)** The accept limit rises from 60 to 600 requests an hour per network address. | Accepting takes two requests, so today only 30 parents an hour can join from one mobile carrier address. The token is 32 random bytes, so guessing is not made easier. |
| 16 | **(you decide)** Links still expire after 72 hours. Expired ones appear under "Resend". | Keeps ADR-0033's security choice. A longer life can be decided later from real numbers. |

**Access:** the list, selection and send use the existing `students.portal-account.invite` key (`school_admin`, `principal`), narrowed by campus scope, and also by the scope of `students.guardian.view`, because the list shows contact details. A campus-limited user sees only the children they can reach. When a guardian also has a child they cannot see, the row says "and another child", with no name, since the invitation opens that child's record too.

**Who can fix a problem (you decide):** editing a guardian needs `students.guardian.update`, which `school_admin` holds and `principal` does not. I leave the roles as they are. A principal sees "Ask a school admin to correct this" instead of an Edit button.

**When to invite:** absence and exam-result notices go only to guardians who already have an account, and a guardian invited later never gets the earlier ones. The screen says so in one line: "Invite parents before you publish results, so they receive the notice."

## Alternatives considered (why not)

| Alternative | Why not |
| ----------- | ------- |
| Send from the import | Refused in ADR-0066: nobody has checked the addresses. |
| "Invite everyone matching this filter", worked out by the server at send time | Would invite people added or edited after the review. |
| Accept only ids, or ids with `updated_at` | An email changed, or a child linked, after the review would be missed. |
| Loop over the single endpoint in the browser | Closing the tab stops it halfway, and thousands of requests hit the API limits. |
| Send inside the request | Up to 5,000 transactions in one web request. |
| One transaction for the whole batch | One clash would undo everybody, and rows stay locked for minutes. |
| A new `invitation_batches` table | `BackgroundJob` already holds progress and the outcome, and each guardian's state is read from the invitation itself. |
| Put the state on the existing `GET /guardians` | That list is used by the guardian picker. The extra lookups and children would slow every use. |
| One shared account for both parents | One login would then have two identities (ADR-0033). |

## Global Constraints

- Accounts and invitations are created only through `invite_to_portal`. No second copy of its rules.
- The review state is advice; `invite_to_portal` stays the authority. The one-way parity test in B1 checks that it accepts everything the list calls sendable.
- `student_management/views.py` and `services.py` change only for B2's guardian-update fix and to share a helper.
- No name or email in a log, `job.error`, `result` or `payload`. An unexpected failure logs the job id, exception type and stack frames.
- Another school's id, an unknown id and an out-of-scope id all give the same `not_found`.
- Tests use invented names and `example.test` addresses. A test that needs two connections is a `TransactionTestCase`.
- Before each PR: merge `origin/main`, regenerate the contract, take the next free numbers (today **ADR-0073 and L292**; 0072 is taken by #332).
- PR body: ELI5, `--assignee @me`, `needs review` plus an existing change-type label, and per test `test_x fails when <file:line> <change> — verified / not run`.

## Review Focus

1. **The email is corrected, or another child is linked, while the job waits.** Expected: skipped, no email to either address. Tests: `test_an_email_edited_after_the_review_is_not_invited`, `test_a_child_linked_after_the_review_is_not_invited` (B1).
2. **Somebody saves an edit to a guardian while the job invites them.** Expected: the edit is kept and so is the account link. Test: `test_a_guardian_edit_keeps_an_account_linked_meanwhile` (B2).
3. **The queue is down after an account is created.** Expected: the guardian shows "not delivered", the job stops, and its counts are right. Test: `test_a_refused_email_stops_the_job_as_not_delivered` (B1).
4. **The worker stops halfway.** Expected: those already invited stay invited, and sending again reaches only the rest. Tests: `test_a_second_run_invites_only_the_rest` (B1), `an_old_running_job_can_be_dismissed` (C1).
5. **The child is withdrawn between the review and the send.** Expected: skipped as `not_eligible`. Test: `test_a_withdrawn_child_blocks_the_invite` (B1).

---

## Task 0: Coordinate (no code)

- [x] `phase-2-exit-audit` has not started this and knows of no session that has. The pilot journey session uses the single invite, which keeps its endpoint, and ships Mailpit in its own PR (2026-12-28).
- [ ] Recheck open PRs that touch `student_management`, `core/rbac/invitations` or the students screens.
- [ ] This plan is PR A's first commit.

## PR A: `feat/portal-invites-review`

### Task A1: The state query

**Files:** create `portal_invitations/{__init__,review}.py`, `portal_invitations/tests/{__init__,base,test_review}.py`.

**Produces:**
- `InviteState`: `ready`, `resend`, `problem`, `invited`, `active`, `inactive`. `InviteProblem`: the four codes above.
- `with_invite_state(queryset: QuerySet[Guardian], *, tenant_id) -> QuerySet[Guardian]`: annotates `portal_status` (existing `with_portal_status`), `invite_state` and `invite_problem`.
- `SENDABLE = (InviteState.READY, InviteState.RESEND)`.
- `review_version(guardian, *, child_ids) -> str`: SHA-256 of the lower-cased address and the sorted ids of all children the invitation opens, whole school. The list, the selection and the job all call it.

**Rules:**
- `active`, `inactive` and `invited` come from `portal_status`. An account with an accepted invitation or a usable password is `inactive` when `portal_status` is `expired` or `send_failed`.
- A problem is worked out only for the rest of `none`, `expired` and `send_failed`.
- Problem order: `no_email`, `not_eligible`, `email_in_use`, `email_shared`.
- Addresses compare trimmed and lower-cased. The guardian's address is compared with their own account first; only when they differ is it looked up with `IN (subquery)` in the school's accounts. No lookup per guardian. `users` has no RLS, so its subquery filters on `tenant_id`.
- A linked login that `is_portal_account` refuses is `email_in_use`: linked to staff, linked to a student, or holding any role that is not a portal role.
- `with_invite_state(..., address=None)`: the job passes the locked guardian's address, which narrows both subqueries to that one address.
- Eligibility has one definition: move the filter inside `guardian_is_eligible` into a shared `eligible_guardians()` queryset in `portal_accounts/services.py`, used by both.

- [ ] Tests: one per state and problem; `test_two_parents_sharing_an_address_are_both_blocked`, `test_addresses_compare_without_case_or_spaces`, `test_an_ineligible_guardian_does_not_block_a_shared_address`, `test_a_staff_members_address_is_in_use`, `test_a_guardians_own_pending_account_is_not_in_use`, `test_another_schools_account_does_not_count`, `test_a_corrected_address_that_clashes_blocks_a_resend`, `test_an_account_used_before_is_inactive_even_after_an_expired_reinvite`, `test_a_login_with_a_staff_role_is_in_use`, `test_the_version_changes_with_the_address_and_each_child`, `test_the_version_ignores_a_phone_change`.
- [ ] Implement. Read CI.

### Task A2: The list and the selection

**Files:** create `portal_invitations/{serializers,filters,viewset,urls}.py`, `tests/test_endpoints.py`; modify `student_management/urls.py` (declared before the router), `tests/test_cross_tenant.py`.

**Interfaces:**
- `GET /guardian-invitations`: paginated. Filters `state`, `problem`, `campus_id`, `class_id`, `section_id`, `search`. Row: `id`, `version`, `first_name`, `last_name`, `email`, `phone`, `children` (`id`, `name`, `class_name`, `section_name`), `has_other_children`, `portal_status`, `state`, `problem`.
- `GET /guardian-invitations/summary`: a count per state and per problem, for the same filters except `state` and `problem`.
- `GET /guardian-invitations/selection`: `{items: [{id, version}], total}` for the sendable guardians matching the filters. More than 5,000: 422 asking for a narrower filter.

The key is `students.portal-account.invite` with `scope_read_permission = "students.guardian.view"`. The campus scope joins children, so the list, summary and selection filter with `pk__in` of the scoped ids, never a joined count.

`children` lists every child linked with portal access, enrolled or not (`class_name` is null when not). It also lists those with access off, marked `has_portal_access: false`, so that a `not_eligible` row can lead to the student (added after PR A's review); the version leaves them out. *Amended while building PR A:* the draft said enrolled children only, but `Student.filter_owned_by_user` opens a former pupil's record too, so the list and the version must cover it.

- [ ] Tests: `test_a_campus_user_sees_only_their_guardians_and_children`, `test_a_child_elsewhere_shows_only_as_other_children`, `test_a_guardian_with_two_children_is_listed_and_counted_once`, `test_class_and_section_filters_use_the_current_enrolment`, `test_the_selection_equals_the_sendable_rows_of_the_list`, `test_summary_counts_match_the_list`, `test_too_large_a_selection_is_refused`, `test_teacher_is_403`, `test_without_the_guardian_view_key_nothing_is_listed`, `test_module_off_is_403`, `test_the_list_uses_the_same_queries_for_5_and_50_rows`.
- [ ] Implement, regenerate the contract, document §16. Read CI.

## PR B: `feat/portal-invites-send`

### Task B1: The bulk job

`with_invite_state`'s `address` argument, planned in A1, is added here, where it is first used.

**Files:** create `portal_invitations/{send,tasks}.py`, `tests/{test_send,test_concurrency}.py`; modify `viewset.py`, `serializers.py`, `urls.py`, `student_management/tasks.py` (re-export), `config/settings/base.py` (route to `bulk`).

**Interfaces:**
- `POST /guardian-invitations:bulk-send`: `{guardians: [{id, version}]}`, 1 to 5,000, no repeated id. 202 and a job. 409 `portal_disabled` before a job exists.
- Result: `total`, `invited`, `skipped`, `failed`, `not_attempted` (the job stopped first), `reasons` (a count per code), `rows` (`guardian_id`, `code`; at most 500, with true totals above).
- Codes: the four problems, `changed`, `already_invited`, `already_active`, `inactive`, `not_found`, `not_delivered`, `portal_disabled`, `failed`.
- `send_one(item, *, actor_id, tenant_id) -> str | None`: None when invited, else the code.

**Rules, per guardian, in one `tenant_atomic`:**
1. Read the sender again: account still active, portal and students modules on, key still held. If not, the job stops with a fixed message and keeps its counts.
2. Lock the guardian: `Guardian.objects.filter(pk=…, pk__in=<ids in scope>).select_for_update(of=("self",))`. The scope applies both keys, as the endpoints do. A joined, scoped queryset cannot be locked directly.
3. Read its state with `with_invite_state(..., address=…)`. Not sendable: return its code. This comes before the version, because "already invited" is the truer answer.
4. Compare the version. Different: `changed`.
5. `invite_to_portal`, then `record_system_audit("invite", ...)`. A 409 maps to its own code.
6. A deadlock is retried once in a new transaction, then `failed`. `sync_portal_account` and `accept_invitation` lock the same rows in the other order (`deferred-work.md`), so theirs may be the one that is stopped. That risk exists today and is not made worse per invite.
7. The email is queued after commit. The broker's `OperationalError` is caught outside the transaction: count `not_delivered`, stop the job with a fixed message.

- [ ] Tests: `test_a_selection_is_invited_with_one_email_each`, `test_one_refusal_does_not_stop_the_rest`, `test_an_email_edited_after_the_review_is_not_invited`, `test_a_withdrawn_child_blocks_the_invite`, `test_a_live_invitation_is_not_replaced`, `test_an_expired_invitation_is_replaced`, `test_an_inactive_account_is_left_alone`, `test_a_second_run_invites_only_the_rest`, `test_everything_sendable_is_accepted_by_invite_to_portal`, `test_a_child_linked_after_the_review_is_not_invited`, `test_portal_access_turned_on_after_the_review_is_not_invited`, `test_a_refused_email_stops_the_job_as_not_delivered` (the job's counts and the row), `test_a_campus_user_can_invite_a_guardian_of_two_children`, `test_access_removed_while_running_stops_the_job`, `test_a_guardian_out_of_scope_or_at_another_school_is_not_found`, `test_portal_off_is_409_and_no_job`, `test_a_repeated_key_starts_one_job`, `test_payload_result_and_logs_hold_no_name_or_email`, `test_each_invite_is_audited`, `test_queries_per_guardian_stay_the_same_for_5_and_20`.
- [ ] Concurrency: `test_two_bulk_invites_send_one_email_each`, `test_a_single_and_a_bulk_invite_send_one_email`.
- [ ] Implement, regenerate the contract. Read CI.

### Task B2: Email lane, queue failures and the accept limit

**Files:** modify `core/rbac/invitations/services.py`, `portal_accounts/services.py`, `student_management/views.py`, `config/settings/base.py`, `infra/compose/docker-compose.yml` (its own 60/hour default), `apps/dashboard/src/features/students/use-portal-invite.ts`, `tests/test_throttle_rates.py`, `tests/test_celery_routing.py`, `core/rbac/tests/test_invitations.py`.

**Produces:**
- `create_invitation(..., queue: str | None = None)` and `invite_to_portal(..., queue: str | None = None)`. None keeps today's route.
- The send after commit catches the broker's `OperationalError`, calls `mark_send_failed`, then raises it again.
- `usePortalInvite` starts a new key after a server error. Today it keeps the key, and the stored "Invitation sent" would be replayed although nothing went out. It still keeps the key after a dropped connection or a rate limit.
- `GuardianViewSet.perform_update` re-reads the guardian under a lock and saves only the changed columns. Today it writes every column, so an edit that overlaps an invite erases the new account link.
- `invitation_ip` is `600/hour`.

- [ ] Tests: `test_a_bulk_invitation_uses_the_bulk_lane`, `test_a_single_invitation_stays_transactional`, `test_a_retried_bulk_email_stays_on_the_bulk_lane`, `test_a_refused_email_is_marked_not_delivered_and_raised` (guardian and staff callers), `test_a_guardian_edit_keeps_an_account_linked_meanwhile` (two connections), `test_the_accept_limit_is_600_an_hour`; Jest: `a_server_error_starts_a_new_key`.
- [ ] The retry test builds a request whose `delivery_info` names `bulk` and checks `signature_from_request`. An eager retry skips routing and would prove nothing.
- [ ] Implement. ADR-0073 (review before sending, versions, one state query, bulk lane, accept limit). It changes ADR-0033 decision 8, which gets a note, as does the limit quoted in `account-invitations.spec.ts`. Read CI.
- [ ] **Measure 5,000 guardians** (the cap) on a throwaway draft PR. Targets: list page under 1 s, selection under 3 s, job under 10 min without the emails themselves. Not measured yet. Over target: stop and re-plan.

## PR C: `feat/portal-invites-dashboard`

### Task C1: The screen

**Files:** create `app/(app)/students/invitations/page.tsx`, `features/students/invitations/{invitations-toolbar,invitations-table,invitation-columns,invitation-filters,send-invitations-dialog,use-invitation-job}.tsx`, `services/modules/guardian-invitations/` (five files); modify `services/{index,endpoints}.ts`, `config/paths.ts`, `student-toolbar.tsx`, `import/student-import-dialog.tsx`, `messages/{en,ur}.json`; mocks, page object and `e2e/tests/dashboard/guardian-invitations.spec.ts`.

**Screen:** `/students/invitations`, "Parent portal invitations".
- Counts across the top: Ready, Resend, Problems, Invited, Active, Inactive. Each one filters the list. Opens on Ready.
- Columns: checkbox (sendable rows only), guardian, email, phone, children with class, status or problem.
- "Select all 1,240 ready" appears after a full page is selected.
- **Invite 1,240 parents** → a confirmation: "Each parent will be able to see their children's records. Check the email addresses first." When some rows have a child the user cannot see, it adds how many. → progress → result with a count per reason. The job is followed for up to an hour, not the default two minutes.
- **Edit** on a row loads the full guardian (`GET /guardians/{id}`), then opens the existing form, whose `nested` becomes a prop. Opening it from the row alone would clear the alternate phone. A saved change drops that row from the selection. `not_eligible` rows link to the student instead.
- Changing a filter clears the selection.
- A running job survives a reload (`useSessionStorageState`). Unfinished after an hour counts as stopped: the screen says so and it can be dismissed.

**Ways in,** for holders of the invite key: a "Parent invitations" button on `/students`, and a link in the import's result, "Review and invite parents".

- [x] Jest: `only_sendable_rows_can_be_selected`, `select_all_sends_every_row_with_its_version`, `an_edited_guardian_leaves_the_selection`, `changing_a_filter_clears_the_selection`, `the_same_batch_cannot_be_sent_twice`, `the_result_lists_each_reason`, `a_running_job_is_picked_up_after_a_reload`, `an_old_running_job_can_be_dismissed`, `a_failed_job_hides_the_raw_error`, `the_link_is_hidden_without_the_key`, `fixing_an_email_keeps_the_alternate_phone`, `a_principal_is_told_who_can_fix_a_row`.
- [x] Mocked Playwright: filter, select, confirm, result; fix a missing email and invite; Urdu right to left; phone width.
- [x] Implement. Flag the Urdu text for a native reader. Read CI.

**Built differently from the text above:**
- The counts are tabs, and the title is "Parent invitations".
- `/selection` also returns `has_other_children`, so the confirmation can count people the user has not paged to.
- "Select all" leaves out a parent who changed since they were ticked, and says so.
- `not_eligible` rows open the child's record in place, by id. A link would put the child's name in a URL, and the student list hides pupils who have left.
- After an hour the screen says it can't tell whether the job is still going. The browser does not know that it stopped.
- `use-job-polling.ts` holds the job-age check that three screens now share, and `use-paged-list.ts` can leave the ticks to its caller.

### Task C2: Live test and documents

**Files:** create `e2e/tests/live/portal-invitations-journey.spec.ts`; modify `e2e/AGENTS.md` (login count).

**Test:** `a school invites the parents it has checked, once`. One browser login.
1. Over the API, import three run-unique students: one parent with an email, two parents sharing an address.
2. In the browser, filter by the new class: one ready, two with "shared email".
3. Correct one shared address on the screen. Now three are ready. Select all, confirm, and see three invited.
4. Send again over the API with the same rows: three `already_invited`.
5. If the pilot journey's Mailpit change (`test/pilot-journey`, `live-mail.ts`) is in `main` by then, open one emailed link and accept it; else record that gap. Do not copy it here.

- [ ] Write it, dispatch `e2e-live` on the branch, record the run.
- [x] Docs: module doc §4, §7, §16, §20; the import section's "Invitations" line; close the `deferred-work.md` entry and add student bulk invitations, SMS and longer links; `project-status.md`; the "Parent views" row of the Phase 2 audit.

## Verification

- Every PR: CI green, with the "fails when" line for each test.
- End to end: the live run in C2 and the 5,000-guardian measurement in B2.
- Privacy: `test_payload_result_and_logs_hold_no_name_or_email`.

## Risks

| Risk | Handling |
| ---- | -------- |
| Staff press "Select all" without checking | The confirmation says what the email opens. A wrong address can be corrected and resent, which cancels the old link. |
| The email provider slows or refuses a burst | Those become "not delivered" after three tries and appear under Resend. A new SES account allows few emails a day, so check the provider's limit before a school's first batch. |
| After joining, parents sign in under a limit of 10 a minute per network address | Unchanged. It is the next limit if many join at once; watch it at the first school. |
| Many parents have no email | The count is shown. Reaching them needs SMS, which is a separate project. |
| The pilot journey session changes the same screens | It uses the single button, which this plan leaves as it is. |

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-28
- **Verdict:** REVISE — right approach, but the version missed new child links, one resend path mailed an address the list did not show, refused emails were counted as invited, and a guardian edit could erase the new account link.
- **Findings addressed:** all 15, by edits made after the review; the revised plan was not re-reviewed. Version digest (1, decision 5); accounts used before are `inactive` (2, decision 4); `not_delivered` stops the job and the error is raised again (3, 4, decision 11, B2); guardian update under a lock (5, B2); locking through scoped ids (6, A2, B1); one-way parity and all three login conditions (7); own address first, one-address lookup, measured at 5,000 (8); full guardian before editing (9, C1); who can fix a row (10); compose and ADR-0033 (11); retry-lane test (12); confirmation text, polling time, names and codes (13, 14, 15).
- **Unresolved:** none. The user approved the plan on 2026-12-28 with the rows marked "(you decide)" as written. The times are unmeasured until PR B.
