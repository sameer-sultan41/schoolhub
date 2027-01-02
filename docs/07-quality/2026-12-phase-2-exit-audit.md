# Phase 2 Exit Audit — December 2026

> **Agent Context**
> **Summary:** Audit of the 16 merged modules against the Phase 2 definition of done and exit criteria, at commit `e24bdbe82` (2026-12-26). Holds the pilot verdict, the findings by severity, the journey and module-boundary checks, the sorted deferred work, and an order of fix PRs. A point-in-time record, not a living spec: line numbers are as of that commit.
> **Co-load with:** [`../01-phases/phase-2-core-build.md`](../01-phases/phase-2-core-build.md) · [`2026-09-module-audit-findings.md`](2026-09-module-audit-findings.md) · [`../deferred-work.md`](../deferred-work.md)

## 1. Verdict

**No, a pilot school could not start on the audited commit.** The modules are built and mostly sound, but the product fails where they join. Staff invited by a school get no role, and no screen can give them one. Imported students cannot be marked or billed until each is completed by hand. Email has no production provider settings, so invitations would not arrive. Two access problems also come first: a parent's login can read the whole school through the API, and most uploaded files are open to every staff role. There are seven blockers; two of the major findings (M2, M11) would join them depending on your answers in §11.

### How to read this

- **Paths:** `A/` is `apps/api/apps/`, `C/` is `apps/api/core/`, `D/` is `apps/dashboard/src/`. "DW" is a line in `docs/deferred-work.md`.
- **Blocker:** a journey step cannot be finished in the product, or money, privacy or records go wrong.
- **Major:** a workaround exists, but it hurts within the first weeks. **Minor:** can wait.
- **Size:** S is one small PR, M one normal PR, L several PRs.
- **Method:** everything comes from reading code, specs and existing CI runs. The app was not run and no request was sent.
- **Moved since:** the inventory-assets PRs (#231 to #268) merged on 2026-12-26, after the audited commit. §10 allows for that; the evidence lines do not.
- **Assumption:** the pilot is one school in Pakistan that takes fees at the counter, so online payment is not a blocker.
- **Existing CI:** `api` and `frontend` passed on this commit. The last nightly `e2e-live` on `main` passed on 2026-12-25 at `d154d48ea`, before library and certificates merged.

### Fixed since the audit

Updated 2027-01-02. The findings below keep their original text and line numbers, as evidence of what was found. In the tables, ✅ marks a finding fixed by the pull request named, and ◐ one fixed in part.

- **Blockers:** B1 to B7 are fixed.
- **Major:** all are fixed except M2, in part, and M30. **M2:** announcements now go by email; SMS, push and WhatsApp still have no provider. M9 covers withdrawal and deletion; a transfer out deliberately runs no check. **M29:** any staff member can turn on two-step sign-in; a rule that a school's staff must use it is deferred (ADR-0085).
- **Minor:** all are fixed except the virus scan and deleting a removed school's data, which wait until after the pilot starts. The UTC date is fixed in attendance; the other modules are listed in `deferred-work.md`.
- **Found later and fixed:** wrong passwords now pause the account, not only the address, and a school can no longer lose its only owner by an exit or a delete (#363). An accountant limited to one campus could issue a voucher, take a payment or ask for a refund for another campus (#367).
- **Still open:** a provider for SMS or WhatsApp (M2), which waits for your answer (§11), and M30, which waits for the first AWS deployment.
- **Now proven:** a live test runs the whole journey with every account invited through its own email, from a new school to a parent reading results and fees (PR 25 in §10, `e2e/tests/live/pilot-school-journey.spec.ts`).

## 2. Findings

### Blockers

| # | Module | Finding and evidence | What the user would experience | Suggested fix | Size |
| --- | --- | --- | --- | --- | --- |
| B1 ✅ #279 | Portal accounts | An invited parent or student gets record scope `all`. The role is created with no scope (`A/student_management/portal_accounts/services.py:288`), the default is `all` (`C/rbac/models.py:250`), and `all` returns every row (`C/rbac/permissions.py:404`). Invoices (`A/fees_finance/views.py:206`), attendance (`A/attendance/views.py:130`), results (`A/examinations/views.py:217`) and students (`A/student_management/views.py:131`) rely on that scope. Tests set `own` by hand (`A/parent_portal/tests/base.py:114`). | The portal pages look right. A parent calling the API with their own login can list every student, issued invoice, attendance record and published result in the school. | Assign `own`, correct existing rows in a data migration, refuse a wider scope for restricted roles, and test through the real invite. | S |
| B2 ✅ #286, #291 | Staff, access control | Staff invites give no role. The dashboard sends no body (`D/services/modules/staff/staff-service.ts:177`), and no school endpoint lists or assigns roles (`C/rbac/urls.py:26`). The API takes roles on the first invite only and ignores them on a resend (`A/staff_management/staff/services/invite.py:63`). | A teacher or accountant signs in and can do nothing. The school cannot fix it. Setup still shows the staff step as done. | Endpoints to list, assign and remove roles; a role and scope picker on the invite; a roles action on the staff record. | L |
| B3 ✅ #286, #290 | Staff, access control | Staff roles always get scope `all` (`A/staff_management/staff/services/invite.py:166`), and nothing sets another. The staff list returns national ID, birth date and exit reason (`A/staff_management/staff/serializers.py:74`), and all staff roles hold the staff-document keys (`A/staff_management/permissions.py:130`). | Once B2 is fixed, any teacher can mark any class and read colleagues' national ID numbers and documents. | A default scope per role, a scope choice when assigning, and sensitive staff fields for HR only. Ship with B2. | M |
| B4 ✅ #290, #331 | Files | The general file API hides only gated purposes (`C/files/views.py:88`), and all 17 staff roles can use it (`C/files/permissions.py:46`). Not gated: student documents (`A/student_management/uploads.py:16`), staff documents (`A/staff_management/uploads.py:19`), exam papers (`A/examinations/uploads.py:47`), fee exports (`A/fees_finance/uploads.py:33`) and roster exports. Open since September (C1). | Any staff login can list and download birth certificates, contracts, and exam papers before the exam. The dashboard does not show this. | Gate every sensitive purpose and give each module its own checked download route. | M |
| B5 ✅ #293, #294, #301, #305, #307 | Students | The import creates only the student (`A/student_management/services.py:1071`). Enrolment needs a guardian and an emergency contact (`A/student_management/services.py:533`) and is done one student at a time (`A/student_management/urls.py:65`). Existing admission numbers are not a column. | After importing 500 students, staff open each one to add a parent, a contact and a class. Until then the student is on no register and gets no invoice. | Add guardian, contact, class, section and admission number to the import, and enrol in the same job. | L |
| B6 ✅ #280 | Notifications | No production email settings. Only the backend and sender are read (`apps/api/config/settings/base.py:646`); host, port and credentials are not, although compose sets them (`infra/compose/docker-compose.yml:41`). The default prints mail to the log, and `prod.py` does not check it. | The owner's invitation never arrives, so nobody can sign in. Password resets and alerts fail too. | Choose a provider, read its settings, and refuse to start in production without them. | S |
| B7 ✅ #286, #291 | Examinations, access control | Results need a second person: whoever processed them cannot approve (`A/examinations/services.py:1796`). Because of B2, the owner is the only account with rights. Promotions have the same rule (`A/academics/promotions/services.py:405`). | Marks can be entered, but results can never be approved or published. | Fixed by B2. The rule itself is right. Add a live test with two invited people. | With B2 |

### Major

| # | Module | Finding and evidence | What the user would experience | Suggested fix | Size |
| --- | --- | --- | --- | --- | --- |
| M1 ✅ #278 | Fees (CI) | **Due 1 January 2027.** A test expects `RCP-2026` receipt numbers (`A/fees_finance/tests/test_collection.py:282`), but numbering uses today's year (`A/fees_finance/services.py:1303`). A report test has a window ending 2027-01-01 (`A/fees_finance/tests/test_reports.py:114`). | The API check fails on every PR that runs it. | Fix the clock in these tests or derive the year. | S |
| M2 ◐ #329 | Notifications | SMS, push and WhatsApp have no provider (`C/notifications/adapters.py:142`). Announcements use in-app and push only (`A/communication/notifications.py:41`); late alerts are in-app only. | A parent without an email address gets no account and no alerts. Announcements reach only people who open the portal. | Your decision (§11). Add email to announcements now. | S, then L |
| M3 ✅ #280 | Notifications | A failed email is marked failed, but the retry selects only queued ones (`C/notifications/tasks.py:53`). | One short provider fault loses the message for good. | Retry the failed rows that can succeed. | S |
| M4 ✅ #285, #319 | Dashboard | The staff shell still has vendor demo content: about 100 dead menu entries (`D/config/menu-config.ts:334`), invented notices (`D/app/(app)/shell/partials/topbar/notifications-sheet.tsx:44`) and a vendor footer with a Purchase link (`D/app/(app)/shell/footer.tsx:17`). | Staff see strangers' names and broken links, including a "Roles" page that does not exist. | Remove it and add a not-found page. | M |
| M5 ✅ #285 | Dashboard | Staff cannot see their notifications (only `D/features/portal/notifications/` reads them) or change their password while signed in (only `D/features/portal/preferences/change-password-form.tsx`). | Approval requests go unseen. Changing a password needs "Forgot password". | Reuse both portal features in the staff header. | M |
| M6 ✅ #284 | School set-up | The section form has no class teacher or room (`D/features/school/classes/section-form-dialog.tsx:112`; DW 747). | "My registers" is empty and parent messages go to the school admin. Becomes a blocker once B3 limits teachers to their own classes. | Add the two pickers. | S |
| M7 ✅ #287 | Platform admin | A new school starts in UTC and USD, and the console cannot change it (`C/tenancy/models.py:57`, `A/platform_admin/tenants/services.py:53`). | Wrong currency on bills, and dates that change at 5 am in Pakistan. | Ask for both when creating a school. | S |
| M8 ✅ #287 | Platform admin | A new school gets no grading scale, leave types, periods or fee heads. Exams need a default scale (`A/examinations/serializers.py:256`). The set-up steps leave out curriculum, timetable, grading, parents and enrolment (`A/platform_admin/onboarding/services.py:131`). | Set-up says "complete" while exams and registers cannot work. | Seed sensible defaults and extend the checklist. | M |
| M9 ✅ #330 | Fees | Fees does not react when a student leaves. Withdrawal checks only library (`A/student_management/services.py:700`, `A/library/apps.py:20`), and transfer out checks nothing (`A/student_management/services.py:959`). | A family leaves owing money with no warning. | Add a fees check that warns or blocks. | S |
| M10 ✅ #332 | Fees | A one-off invoice cannot have lines (`A/fees_finance/serializers.py:352`; DW 2782). The API creates an empty, zero invoice. | An accountant cannot bill one student for a trip or last year's balance. | Writable lines and a screen. PR #266 adds student charges, so build on it. | M |
| M11 ✅ #367 | Fees | Bank vouchers are issued one invoice at a time (`A/fees_finance/urls.py:164`; DW 2800). | A school using bank vouchers opens every invoice, every month. **Blocker for such a school.** | Issue and print vouchers for a whole run. | M |
| M12 ✅ #376 | Fees | The person who creates a discount is recorded as its approver (`A/fees_finance/views.py:725`), as with a scholarship (`A/fees_finance/views.py:803`). | One person can reduce a bill with no second check. | Your decision; add an approval step or document the rule. | M |
| M13 ✅ #289 | Academics | Promotion can run before the year ends and closes current enrolments at once (`A/academics/promotions/services.py:679`). Registers and results read only active enrolments (`A/examinations/processing.py:141`). | Promoting early removes students from this year's registers and results. | Refuse or warn before the session ends or while results are unpublished. | M |
| M14 ✅ #289 | Academics | Promotion picks the next *active* class above (`A/academics/promotions/services.py:61`). Open since September (C4). | If Grade 6 is switched off, Grade 5 is proposed for Grade 7. Staff can still correct each row. | Stop and name the missing class. | S |
| M15 ✅ #289 | School set-up | Closing a session checks only its status (`A/school_organization/academic_sessions/services/close.py:25`). | A year closes with unpublished results or students not yet promoted. | List what is unfinished before closing. | M |
| M16 ✅ #303 | Staff, timetable | Staff exit does not check teaching allocations (`A/staff_management/staff/services/exit.py:51`). | Lessons stay in the leaver's name, and no cover is proposed. | Block or reassign on exit. | M |
| M17 ✅ #377 | Attendance | The lock is checked only on rows that exist (`A/attendance/services.py:687`). Open since September (C5), now documented as intended. | Anyone who can mark can fill in an old, unmarked day with no correction request. | Your decision (§11). | S |
| M18 ✅ #283 | Timetable | Two periods at the same time are refused even on different weekdays (`A/timetable/periods/services.py:27`). | A school cannot set up a shorter Friday. | Compare only shared weekdays. | S |
| M19 ✅ #283 | Timetable | A weekend column appears only once it holds a lesson (`D/services/modules/timetable-slots/timetable-slots-helper.ts:108`; DW 1276). | A six-day school cannot start its Saturday timetable. | Show every working day. | S |
| M20 ✅ #308 | Communication | Staff notices reach roles that cannot open or acknowledge them (`A/communication/permissions.py:53`, `A/communication/audience.py:139`). `class_teacher` lacks the announcement key. | Accountants and class teachers are asked to confirm notices they cannot open. | Match the grants to the module doc §4. | S |
| M21 ✅ #306 | Admissions | The roles that approve admissions cannot view applications (`A/admissions/permissions.py:54`). | A principal must decide on an application they cannot read. | Grant the view key. | S |
| M22 ✅ #311 | Admissions | No screen creates or edits an application: nothing uses `createApplication` or `updateApplication` in `D/services/modules/admissions/applications/applications-service.ts`. Submitting needs every required field (`A/admissions/applications/services.py:453`). | Reception cannot enter a paper form, or complete one started from a lead. | A form driven by the campaign's fields. | M |
| M23 ✅ #371 | Attendance, exams | Only teachers can mark students (`A/attendance/permissions.py:47`). Only `exam_staff` can schedule exams, and class teachers cannot enter marks (`A/examinations/permissions.py:84`). | When a teacher is away, the office cannot take the register. A small school must create an exam officer. | Your decision (§11). | S |
| M24 ✅ #312, #321, #322 | Staff, HR | No screens for job titles, staff documents or qualifications, or for taking back approved leave (`A/hr_leave/leave_requests/viewset.py:101`). | HR keeps contracts on paper. The job-title list stays empty. | Add the three screens and one action. | M |
| M25 ✅ #325 | Portal | Parents cannot download report cards, although the API exists (`A/examinations/urls.py:116`; DW 1978). The results API also names the staff who processed and approved them (`A/examinations/serializers.py:790`). | Parents see marks but no report card. | Add the list and button; hide staff names. | S |
| M26 ✅ #325 | Examinations | Regenerating a published report card returns it to draft and clears its file (`A/examinations/services.py:2128`). | Parents lose a report card they already had. | Keep the published version until the new one is published. | M |
| M27 ✅ #323 | Platform admin | Scheduled jobs visit suspended schools too (`C/tenancy/maintenance.py:28`). Admissions, HR and fee reminders do not check. | Parents of a suspended school still get reminders. | Skip suspended schools for anything that sends messages. | S |
| M28 ✅ #282 | Sign-in | Refresh works only through a browser cookie (`C/rbac/views.py:314`). Access lasts 15 minutes (`apps/api/config/settings/base.py:375`). | A mobile app would sign people out every 15 minutes. **Fails exit criterion 4**, not a web pilot. | Accept and return the refresh token in JSON for non-browser clients. | M |
| M29 ✅ #282, #364 | Sign-in | Changing a password does not end other sessions (`C/rbac/serializers.py:269`). School owners have no two-factor sign-in (DW 265). | A stolen session survives a password change. | End other sessions now; two-factor later. | S, then M |
| M30 | Hosting | The planned CDN forwards no cookies to the dashboard (`infra/terraform/modules/cdn/main.tf:228`; DW 2957). | On the first AWS deployment, everyone returns to the sign-in page. | Fix before the first deployment. | M |

### Minor

- ✅ #349 A graduate's status stays `active`, so graduates still count towards usage (`A/student_management/services.py:998`). Size M.
- ✅ #288 The login page tells students to use a username printed on their ID card; no card prints one (`D/features/auth/login-form.tsx:128`). Size S.
- ✅ #356 Message threads return no sender name (`A/communication/threads/serializers.py:92`). Size S.
- ✅ #348 ID cards have no photo, school name or logo (DW 2326). Size M.
- ✅ #356 Attendance uses the UTC date in places instead of the school's (`A/attendance/services.py:1707`). Size S.
- ✅ #356 The marks reminder visits every school without checking the exams flag (`A/examinations/tasks.py:551`). Size S.
- ✅ #349 Old, unused copies of student views remain in the code; the transfer copy skips the leaver steps (DW 13). Size S.
- ✅ #355 Mistaken student and staff records can be deleted by API only. Size S.
- Uploads are not scanned for viruses, including from anonymous applicants (`C/files/services.py:193`). Size M.
- Data of a removed school is never deleted (`A/platform_admin/tenants/lifecycle.py:94`). Size M.
- ✅ #356 The user menu may show blank role badges: the API returns text, the menu reads `role.name` (`C/rbac/serializers.py:157`). Not verified on screen. Size S.

## 3. The pilot journey

| Step | API | Screen | Live test | Where a person gets stuck |
| --- | --- | --- | --- | --- |
| Create the school | Yes | Yes | API (`platform-tenants`) | Email (B6); wrong currency and time zone (M7); no plan means only one module is on |
| Owner sets up the school | Yes | Yes | Browser (`onboarding-journey`) | The checklist misses later needs (M8) |
| Invite staff | Partly | Partly | None for the emailed link | **Stops here: no role (B2)** |
| Set up academics | Yes | Yes | API; browser for the timetable | No class teacher (M6); short Friday (M18); Saturday (M19) |
| Set up fees | Yes | Yes | API (`fees-setup`) | A school admin cannot create fee heads (DW 2772) |
| Import students | Partly | Partly | Browser, three students, not enrolled | **Stops here: no parent, contact or class (B5)** |
| Mark attendance | Yes | Yes | Browser (`attendance-register-journey`) | Needs B2 and B5; "My registers" is empty (M6) |
| Enter marks | Yes | Yes | API only | No default grading scale (M8) |
| Publish results | Yes | Yes | Browser (`exams-results-journey`) | **Stops here: needs two people with roles (B7)** |
| Run a fee cycle | Yes | Yes | Browser (`fees-counter-journey`) | Works at the counter once B2 and B5 are fixed; vouchers are one by one (M11) |
| Parent views | Yes | Yes | API only (`parent-portal`) | Parents are invited in bulk after review (`/students/invitations`) and need an email; privacy (B1) |
| Parent is notified | Partly | Yes, portal inbox | None through a real provider | Email (B6); no SMS (M2) |

**No live test runs the whole journey.** Each spec uses seeded users with roles and scopes already set. That is why B1, B2 and B7 pass CI. ✅ PR 25 adds that test.

## 4. Definition of done, by module

**P** = passes, **p** = partly, **F** = fails, **–** = does not apply. Repo-wide tests also guard row-level security (`apps/api/tests/test_rls_coverage.py`) and permission keys (`apps/api/tests/test_endpoint_contracts.py`). Reviewers collected the evidence for the passing cells; I opened the evidence for the failures.

| Module | Migrations, RLS, seed | Permissions | Tests | API contract | Feature flag |
| --- | --- | --- | --- | --- | --- |
| school-organization | P `migrations/0002_rls_policies.py:19` | P | P `tests/test_cross_tenant.py:79` | P | P (`module.school` is on by default on purpose) |
| student-management | P `migrations/0002_rls_policies.py:19` | **F** B1 | p: no cross-tenant test for enrol, withdraw, transfer approval | p | P |
| staff-management | p: no job titles seeded | **F** B3 | p: `assigned` scope untested | p | P |
| academics | P `migrations/0002_rls_policies.py:16` | P | p: no cross-tenant test for promotions | p | P |
| timetable | p: no periods seeded | p | P `tests/test_cross_tenant.py:107` | p | P |
| attendance | p: no leave types seeded | p M23 | P `tests/test_cross_tenant.py:87` | p | p: a scheduled job ignores it |
| examinations | p: no grading scale seeded | p M23 | P `tests/test_cross_tenant.py:162` | p | p: a scheduled job ignores it |
| fees-finance | p: no fee heads seeded | p M12 | p: M1, and no success test for refunds over the API | p | p: a scheduled job ignores it |
| communication | P `migrations/0002_rls_policies.py:16` | p M20 | P, with small gaps | p | P `features.py:13` |
| parent-portal | – no tables | P | P `tests/test_cross_tenant.py:62` | P | P `features.py:9` |
| website-cms | P `migrations/0002_rls_policies.py:14` | P | P | P | P `features.py:9` |
| platform-admin | P; no plan seeded | P | P by content `tests/test_tenants_api.py:149` | P | – operators only |
| admissions | P `migrations/0002_rls.py:11` | p M21 | P | p | p: M27 |
| hr-leave | – uses attendance tables | P | P | p | p: M27 |
| library | P `migrations/0001_catalogue.py:130` | P | P | p | P `features.py:9` |
| certificates-documents | P `migrations/0002_rls_policies.py:16` | P | P `tests/test_cross_tenant.py:423` | p | p: the public check page ignores the flag |

"p" under API contract is one shared, minor gap: routes that start a background job, and a few actions, have no typed response.

## 5. Where modules meet

| Event | What works | What does not |
| --- | --- | --- |
| Student withdraws | Enrolment ends, portal access closes, library blocks on open loans | No fee check (M9); a fine not yet invoiced is never billed (DW 13) |
| Student transfers out | Leaver steps run | No check for books or fees (M9) |
| Student graduates | Portal access closes, library membership stops | Status stayed `active`, so they could become a borrower again (DW 13). Fixed in #349 |
| Staff member leaves | Login closes; blocked by class-teacher, reporting-line and library duties | Allocations and timetable stay (M16) |
| New session starts | Only one session is current; curriculum can be copied | Terms, allocations, timetable and fee structures are not copied; no check for students not yet promoted (M15) |
| Promotion | Second-person approval; rows can be corrected | Can run too early (M13); can skip a class (M14) |

## 6. Built but not reachable

The API has 750 operations. By text matching, 598 are used by the dashboard, which is an upper limit. Of the other 152, 32 need a screen, 78 are covered another way, 32 are public or for machines, and 10 are matching errors.

- **Need a screen:** job titles, staff documents and qualifications, applications, one-off invoices, leave revocation, record deletion, discount and fine edits, online-payment set-up, the school's subscription and AI usage, ending an impersonation grant, and changing a subscription.
- **Screens with no way in:** none in the staff, platform or parent areas. Website gallery albums have no link.

## 7. Mobile-readiness

| Flow | Without a browser |
| --- | --- |
| Sign in, two-factor | Partly: the refresh token is only in a cookie |
| Stay signed in | **No** (M28) |
| Sign out | Partly: only the cookie's token is ended |
| Change password, uploads, downloads, PDFs | Yes |
| Accept an invitation, reset a password | Partly: the API is JSON, but the emailed link opens the website |
| Push notifications | No provider; no device registration found |

## 8. September audit: what is still open

| September | State now |
| --- | --- |
| C1 files | Fixed by #290; the `fees.*` files followed in #331 (B4) |
| C2 staff documents | Fixed by #290: B3 |
| C3 promotion across campuses | Fixed: a batch action now checks every student in it (`A/academics/promotions/services.py:171`) |
| C4 skipped class | Fixed by #289: M14 |
| C5 attendance lock | Fixed by #377 (M17) |
| C6 results notice to other schools | Fixed (`A/examinations/tasks.py:590`) |
| C7 repeated money requests | Payments and refunds now store the key (`A/fees_finance/services.py:1235`); journals still rely on the replay layer (`A/fees_finance/views.py:362`). Partly fixed |
| C8 jobs sent too early | Fixed |

A reviewer also reported these September rows as still open. I did not reopen them, so treat them as **not verified**; numbers are lines in that document: staff 55, 65–68; students 98, 100–103; timetable 122–124, 134, 135; academics 157, 170; attendance 191, 193; examinations 235, 237, 238, 240; fees 258, 271.

## 9. Documents that need correcting

### `docs/deferred-work.md`

It has 330 top-level entries. Splitting out 25 nested points that belong elsewhere gives 355.

| Group | Count |
| --- | --- |
| Blocks a pilot | 6 |
| Needed soon after | 27 |
| Can wait | 250 |
| Already done, or never a deferral | 72 |

**Blocks a pilot (6):** 628 roles, 1035 exam papers, 2187 files, 2319 import. Two depend on your answers: 1865 SMS, 2800 vouchers.

**Needed soon after (27):** 19 graduate status, 265 two-factor, 274 account lockout, 464 opening balances, 639 login text, 642 teacher who is also a parent, 747 class teacher, 964 Windows CSV files, 1019 staff names in results, 1276 Saturday, 1285 remove a published lesson, 1625 fee check on withdrawal, 1819 sender names, 1911 password change, 1978 report cards, 2064 duplicate students, 2173 staff form loses typing, 2313 import template, 2326 ID cards, 2634 bulk sections, 2668 partly failed promotion, 2678 retry a promotion, 2772 fee heads, 2780 copy a fee structure, 2782 one-off invoice, 2795 bank file layouts, 2869 cashier names.

**Can wait (250), by area.** Sorted by reading each entry; most were not re-checked in code.

| Area | Count | Entries |
| --- | --- | --- |
| HR and leave | 42 | 2886–2901, 2903–2905, 2911–2916, 2920–2926, 2930–2934, 2936, 2937, 2946, 2953, 3031 |
| Academics | 40 | 2373–2405, 2412, 2446–2473, 2503–2627, 2641–2660, 2688–2735 |
| Certificates | 31 | 2992–3027, 3035–3099 |
| Students | 20 | 1351, 1366, 1374, 2079–2132, 2148, 2158, 2218, 2332–2343, 2361, 2366, 2439 |
| Shared dashboard, tooling, tests | 19 | 716, 935, 1142, 1184, 1233, 1992, 2007, 2054, 2421, 2428, 2716, 2743–2758, 2942, 2947, 2949, 3103, 3107 |
| Fees | 13 | 121, 2349, 2776, 2778, 2784–2791, 2803–2813, 2873, 2878 |
| Communication | 12 | 1779, 1849–1861, 1871–1896 |
| Timetable | 11 | 1240–1271, 1282, 1300–1323 |
| Accounts, files, core | 11 | 575–618, 663, 1163, 1619, 2012, 2028, 2355, 2819, 2822 |
| Platform and onboarding | 10 | 263–328, 350, 422, 441, 458, 504, 514 |
| Waits for staging | 9 | 161, 187, 209, 2957, 2967, 2975–2988 |
| Examinations | 8 | 652, 658, 941, 948, 970, 997, 1025, 2948 |
| Attendance | 5 | 119, 845, 886, 911, 2902 |
| Staff | 5 | 765, 1358, 1400, 2137, 2494 |
| Website | 4 | 46, 130, 145, 148 |
| Parent portal | 4 | 1901, 1916, 1976, 2769 |
| AI, school, library, admissions | 6 | 531, 2935, 725, 738, 13, 2827 |

Entries 2957 and 2967 are in "can wait" only because AWS is deferred. Both must be fixed before the first deployment.

**Already done (72):**

- *The gap is closed (20):* 47, 60, 120, 141, 155, 171, 180, 193, 197, 199, 336, 437, 834, 1841, 1925, 1999, 2004, 2021, 2074, 2941.
- *Out-of-date statements (3):* 1122, 1124, 1139.
- *Finished work whose code was found (20):* 1074, 1099, 1341, 1344, 1390, 1458, 1495, 1502, 1518, 1571, 1585, 1597, 1615, 1630, 1679, 1700, 1712, 1721, 1738, 1766.
- *Finished work or design notes, going only by the entry's own text (29):* 774, 785, 798, 809, 817, 828, 1064, 1066, 1136, 1146, 1156, 1327, 1412, 1417, 1431, 1446, 1462, 1474, 1479, 1486, 1509, 1524, 1539, 1548, 1563, 1576, 1644, 1646, 1689.

**Open, but the stated reason is wrong:** 50, 1044, 1240, 1799 and 1947 say the AI gateway does not exist; it merged in #182. 628 says a role can be assigned through the API; after the first invite it cannot.

### `docs/project-status.md`

| Line | Says | True |
| --- | --- | --- |
| 23, 45, 385–422 | Examinations dashboard PRs are open | Merged 2026-11-06 (#147, #149, #152, #154, #155) |
| 24, 46, 423–433 | Parent portal is in review | Merged 2026-11-06 (#156 to #161) |
| 24, 39, 436 | Account onboarding is in review | Merged 2026-11-14 (#176) |
| 25, 42 | AI gateway is in review | Merged 2026-11-15 (#182) |
| 26, 37 | Platform admin is in progress | Merged 2026-11-29 (#187 to #202) |
| 28, 71, 72 | Admissions is in progress | Merged by 2026-12-24 |
| 30 | HR and leave, and certificates, are in progress | Merged 2026-12-25 (#250, #273) |
| 30 | Transport and inventory have not started | Inventory merged 2026-12-26; transport has open PRs |
| 36, 68 | School set-up is in review, with no screens | Merged 2026-11-29 (#183, #184); screens exist in `D/features/school/` |
| 39 | Staff dashboard was removed | Rebuilt; contradicts line 21 |
| 49 | Nine modules have nothing implemented | Two are unmerged: transport and reporting-analytics |
| 61, 66 | One Django app; placeholder pages | 16 module apps; every merged module with a dashboard has screens |
| 67 | 12 website section components | 15 component files |
| 69 | Deploy pipeline is in review | Merged 2026-12-09 (#208) |
| 115 | Make new checks required once #82 to #86 merge | They have merged. The step is **still not done**: `main` requires six checks, none of them these |
| 227, 240, 281 | Attendance and communication in progress; leave types not shipped | All shipped |
| 316–324, 325–340 | No integrations package; access-control PRs open | The package exists; the PRs merged with #145 |

Payroll has no owner: line 42 says it ships with HR and leave, which merged without it.

## 10. Proposed fix PRs

**Most PRs touch the same shared files:** `apps/api/openapi.yaml`, `packages/api-client/src/schema.d.ts`, the `en` and `ur` message files in `apps/dashboard/messages/`, and the two status documents. Regenerate the first two after each rebase; do not merge them by hand. Otherwise, PRs in one wave share no files.

**First, before 1 January:** PR 0 fixes M1. It owns `A/fees_finance/tests/test_collection.py` and `test_reports.py`.

### Wave 1: can start now, in parallel

| PR | Fixes | Owns | Size |
| --- | --- | --- | --- |
| 1 Parent scope | B1 | `A/student_management/portal_accounts/`, `C/rbac/models.py`, one `C/rbac` migration | S |
| 2 File access | B4, staff documents in B3 | `C/files/views.py`, `C/files/purposes.py`; `uploads.py` in students, staff, exams, attendance; `A/student_management/{views,urls}.py`; `A/examinations/{views,urls}.py`; `A/staff_management/{permissions.py,staff_documents/,staff_qualifications/}` | M |
| 3 Roles and scope | B2, B3, B7 | New role files in `C/rbac/`, `C/rbac/{urls,roles}.py`, `A/staff_management/staff/{serializers.py,services/invite.py}`, `D/features/staff/`, `D/services/modules/staff/` | L |
| 4 Email | B6, M3 | `apps/api/config/settings/prod.py`, `C/notifications/tasks.py` | S |
| 5 Sign-in text | Login text (DW 639) | `D/features/auth/login-form.tsx`, `apps/dashboard/messages/` | S |
| 6 Class teacher | M6 | `D/features/school/classes/` | S |
| 7 New-school defaults | M7, M8 | `A/platform_admin/`, `D/features/platform/`, `D/features/onboarding/` | M |
| 8 Staff header | M4, M5 | `D/app/(app)/shell/`, a new staff account page | M |
| 9 Year end | M13, M14, M15 | `A/academics/promotions/`, `A/school_organization/academic_sessions/` | M |
| 10 Timetable | M18, M19 | `A/timetable/periods/`, `D/services/modules/timetable-slots/` | S |
| 11 Mobile sign-in | M28, M29 | `C/rbac/{views,serializers}.py` | M |
| 12 Documents | §9 | `docs/project-status.md`, `docs/deferred-work.md` | S |

### Wave 2: must wait

| PR | Fixes | Waits for | Size |
| --- | --- | --- | --- |
| 13 Complete import | B5 | PR 2, and #267, which changes the student service | L |
| 14 Fees: leavers, one-off invoices, vouchers, fee files | M9, M10, M11, rest of B4 | #260 to #267 | L |
| 15 Dead menu entries | Rest of M4 | #263 | S |
| 16 Staff exit | M16 | Nothing since #268 merged | M |
| 17 Grants, email for announcements | M12, M20, M21, M23, first part of M2 | Your answers; PR 14 for the fees part | S |
| 18 Attendance lock and dates | M17 | Your answer; #260 | S |
| 19 HR screens | M24 | PR 3 | M |
| 20 Report cards | M25, M26 | PR 2; #270 for the portal pages | M |
| 21 Applications form | M22 | Nothing, but it is not needed for the pilot | M |
| 22 Suspended schools | M27 | #266 for the fees part | S |
| 23 SMS or WhatsApp | M2 | Your answer; #267 | L |
| 24 CDN cookies and referrer | M30 | The first AWS deployment | M |
| 25 Whole-journey live test ✅ | All blockers | PRs 1 to 5 and 13 | M |

**Shortest path to a pilot:** PR 0, then 1 to 7, then 13, the fee-file part of 14, and 25. PR 13 is the one most exposed to delay, so merging the transport stack up to #267 early helps most. PR 25 is the proof: no seeded roles, only what a real school can do.

## 11. Questions only you can answer

1. **Is the pilot assumption right:** one school in Pakistan, paying at the counter? If it uses bank vouchers, M11 is a blocker.
2. **Do the pilot's parents have email?** If not, SMS or WhatsApp becomes a blocker. Which provider, and who pays per message?
3. **Which email provider** should production use?
4. **What should each role reach by default?** For example, are teachers limited to their own classes?
5. **Who may assign roles?** Today an inviter can grant only roles whose rights they already hold, which stops HR granting most of them.
6. **Who besides teachers may mark attendance, schedule exams and enter marks** (M23)? _Answered 2026-12-28: the school admin, built in #371._
7. **Should an old, unmarked day need a correction request** (M17)? _Answered 2026-12-28: yes. A second person approves it (#377). Staff attendance still has the gap._
8. **Must a discount have a second approver** (M12)? _Answered 2026-12-28: yes, and a scholarship too (#376)._
9. **Should unpaid fees block a withdrawal, or only warn** (M9)? _Built on 2026-12-28 as a block that a principal or the owner can waive (#330). Say so if you want only a warning._
10. **Should the public certificate check work** for a suspended school, or one with the module switched off?
11. **Who owns payroll,** and does the pilot need it?
12. **Should staff be able to switch off a parent's access to a child?** You decided on 2026-10-06 to leave the switch off the screen, so this is not a finding. Without it, a parent linked to the wrong child keeps seeing that child's attendance, fees and results until someone calls the API.

## 12. Not checked

**Waits for staging:** exit criterion 2 itself (run on staging by QA and a pilot champion), real email delivery, the CDN cookie and referrer fixes, certificates for custom domains, proxy address handling, load tests, and backup and restore.

**To audit after merge:** inventory-assets (merged 2026-12-26, after the audited commit), transport (merged 2026-12-26, #260 to #270) and reporting-analytics (work in progress).

**Not verified:** anything at run time. B1 and B4 should each be reproduced once when they are fixed: invite a parent, accept, then list invoices with that login; and download an exam paper as a librarian.
