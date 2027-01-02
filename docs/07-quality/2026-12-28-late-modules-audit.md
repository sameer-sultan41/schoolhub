# Late Modules Audit — transport, inventory-assets, reporting-analytics

> **Agent Context**
> **Summary:** Audit of the three modules that merged after the Phase 2 exit audit, at commit `e23665ed8` (2026-12-28), against the same standard. Holds the pilot verdict, the findings by severity, the definition-of-done and module-boundary checks, an order of fix PRs, and the questions only the product owner can answer. A point-in-time record, not a living spec: line numbers are as of that commit.
> **Co-load with:** [`2026-12-phase-2-exit-audit.md`](2026-12-phase-2-exit-audit.md) · [`../deferred-work.md`](../deferred-work.md) · [`../03-modules/transport.md`](../03-modules/transport.md) · [`../03-modules/inventory-assets.md`](../03-modules/inventory-assets.md) · [`../03-modules/reporting-analytics.md`](../03-modules/reporting-analytics.md)

## 1. Verdict

**Almost ready: one blocker, and it is a small fix.** A driver or store keeper who is given a login can read every child's address, religion and emergency contacts, and their exam results before release. The cause is default access granted by the student and examination modules, but transport and inventory are what give these people a reason to sign in.

Seven major findings follow. Two make fee figures wrong, one can leave the first month of transport unbilled, one posts cash purchases to the bank, two are hours of typing, and one floods families with email.

The core of all three modules is sound by reading. No way was found to sell a bus seat twice, take stock below zero, bill a ride twice, read another school's records, or get a report wider than the reader's own access.

### How to read this

- **Paths:** `A/` is `apps/api/apps/`, `C/` is `apps/api/core/`, `D/` is `apps/dashboard/src/`. "DW" is a line in `docs/deferred-work.md`.
- **Blocker:** a journey or daily step cannot be finished in the product, or money, privacy or records go wrong. **Major:** a workaround exists, but it hurts within the first weeks. **Minor:** can wait.
- **Size:** S is one small PR, M one normal PR, L several PRs.
- **Method:** everything comes from reading code, tests, docs and existing CI runs. The app was not run and no request was sent. One reviewer read each module; the evidence for the blocker and every major was then opened again and challenged, and the main lines of each minor were checked.
- **Assumption:** the pilot is one school in Pakistan with about 2,000 students that takes fees at the counter.
- **Existing CI:** `api` passed on this commit. `frontend` last passed on `0bbb6b70a`. The last nightly `e2e-live` on `main` passed on 2026-12-27 at `4bf127bc4`.
- **Left out:** anything `docs/deferred-work.md` already records, unless it is more serious than the entry says.

## 2. Findings

### Blocker

| # | Module | Finding and evidence | What the user would experience | Suggested fix | Size |
| --- | --- | --- | --- | --- | --- |
| B1 | Students, examinations, access control | Every staff role, including `transport_staff`, `store_keeper` and `librarian`, holds `students.student.view` (`A/student_management/permissions.py:30`, `:54`, `:62`) and `exams.result.view` (`A/examinations/permissions.py:105`). The student record carries birth date, religion and home address (`A/student_management/serializers.py:103`); only medical notes are withheld (`:175`). Emergency contacts use the same key (`A/student_management/views.py:725`). The role form pre-selects "Whole school" (`D/services/modules/staff-roles/staff-roles-helper.ts:12`). The report catalog is open to all staff (`A/reporting_analytics/permissions.py:27`) and offers them the result register, "published or not" (`A/examinations/report_catalog.py:82`). | A driver signs in to see their route, opens Students, and can page through every child's address and contacts. With reports on, they can also read every child's marks and rank before the school releases them. Choosing "Assigned classes and people" hides this, but also empties the driver's own route (m1). | Take both keys from the roles that do not need them (question 1). The rider list does not use either (`A/transport/routes/manifest.py:57`). The role sync only adds keys (`C/rbac/sync.py:8`), so a migration must remove them from live roles. | S |

The wide grants are documented (`docs/03-modules/student-management.md:40`, `docs/03-modules/examinations.md:43`) with record scope as the safeguard. No scope that can be given to a driver both protects students and leaves the route usable. DW 1045 treats the catalog's wider access to results as a benefit and does not raise privacy.

### Major

| # | Module | Finding and evidence | What the user would experience | Suggested fix | Size |
| --- | --- | --- | --- | --- | --- |
| M1 | Transport, fees | If invoices run before a transport fee head is chosen, transport is skipped in silence (`A/transport/apps.py:20`, `A/transport/charges.py:160`). Choosing the head later starts billing in the current month (`A/transport/settings/services.py:122`). Moving the start back does not bill rides older than the invoices (`A/transport/charges.py:84`, `:88`). The run reports only created and skipped counts (`D/features/fees/invoices/generation-result.tsx:43`). A route with no price is skipped the same way. | The school invoices August for 400 riders and gets a success message. In September someone sees that no bus fee was billed. Each rider must then be billed one at a time. | Warn in the invoice run ("400 riders, no transport fee head", "12 riders have no price"), and add a bulk "Bill now" for a month. DW 3011 records the per-student workaround, but not that the first month hits every rider. | S for the warning, M for the bulk action |
| M2 | Fees, reporting | "Outstanding fees and aging" ignores the chosen date. It sums today's `balance_due` for every invoice (`A/fees_finance/reports.py:353`); the date only moves amounts between age columns (`:337`). The catalog offers any date (`A/fees_finance/report_catalog.py:127`), a future one included (`A/reporting_analytics/catalog/engine.py:246`). | On 10 January the accountant runs it for 31 December. Families who paid on 5 January are missing, and January's invoices are in it. The file is labelled 31 December. The year-end figure is wrong and nothing says so. | Accept only today, as the overdue-books report does (`A/library/report_catalog.py:124`). Or calculate the balance from invoices, payments and refunds up to the date. | S for today only, M for past dates |
| M3 | Fees, reporting | Refunds are missing from collection. The reports by day, method and cashier and the home page tile add up confirmed payments (`A/fees_finance/reports.py:253`, `:410`; `A/fees_finance/report_catalog.py:273`). A refund does not change its payment's status, and no code sets `REVERSED`. The ledger does record the refund, so the income report falls. | A cashier records Rs 10,000 on the wrong child, refunds it, and enters it again. The cashier report and the owner's home page say 20,000; the drawer holds 10,000. | Add "refunded" and "net" columns, and use net on the tile (question 2). | M |
| M4 | Inventory, transport, fees | A cost sent to finance with no payment method is posted to the bank (`A/fees_finance/services.py`, `_post_expense_to_ledger`). The method is optional for a supplier invoice (`A/inventory_assets/purchase_invoices/serializers.py:27`), asset maintenance and vehicle maintenance (`A/transport/maintenance/serializers.py:68`). The invoice form offers "Not decided" with no warning (`D/features/inventory/purchase-orders/invoice-form-fields.tsx:111`). The approval dialog does not show the method. ADR-0046 says this is "wrong for a cash purchase". | The keeper leaves "Not decided" on a Rs 12,000 bill and the accountant pays it from the cash box. The books show 12,000 too much cash and 12,000 too little in the bank. To correct it, finance reverses the expense and the keeper sends it again. | Show the method in the approval dialog and require it there when it is missing. | M |
| M5 | Transport | Rides end with the academic session (`A/transport/assignments/riders.py:22`), and nothing copies them: session copy takes the curriculum only (`A/school_organization/academic_sessions/services/clone.py:44`). Bulk assign takes one stop and at most 100 students (`A/transport/assignments/services.py:403`), listed one class at a time (`D/features/transport/assignments/bulk-assign-dialog.tsx:57`). There is no rider import for the first set-up either. | On the first day of the new year, driver lists are empty and parents see no ride until every rider is entered again. The notice about routes without cover stays silent, because it looks only at routes with riders (`A/transport/reminders.py:248`). | "Copy riders to the next session", keeping route and stops and listing those refused. A rider import would cover the first set-up. | M |
| M6 | Transport | Every stop added, removed, moved or given a new time sends its own notice (`A/transport/route_stops/services.py:88`, `:102`, `:113`, `:136`), in the app and by email, with no grouping (`A/transport/notifications.py:223`). The screen saves one stop at a time. | For Ramadan timings the manager edits 10 stops on a route of 40 riders. Each family gets 10 identical emails that name the route but not the new time. Families start to ignore transport messages, delay alerts included. | One notice per route after a quiet period, or a "Tell families" button. Include the family's own stop and time. | M |
| M7 | Inventory | Stock items can only be added one at a time. Assets have an import (`A/inventory_assets/assets/import_assets.py`); stock items do not, and the module doc plans none. | At go-live the store keeper opens one form for each of several hundred items. | A CSV import modelled on the asset import, or a one-off loading script for the pilot. | M |

### Minor

**Transport**

- **m1. "Assigned classes and people" empties a driver's screens.** Transport defines no meaning for that scope, so it returns nothing (`C/rbac/permissions.py:596`). `A/transport/scope.py:3` still says a driver's role always arrives as "all", which stopped being true with ADR-0061. Define it as the driver's own routes. **S**
- **m2. A withdrawal recorded late is billed to the day it was typed in.** The leaver step receives no date (`A/student_management/services.py:867`), so the ride ends today (`A/transport/assignments/exit.py:38`). The ride can be shortened by hand. **S**
- **m3. The reconciliation report can say "nothing to do" for a rider no run will bill.** A class with no active fee structure is never invoiced, but its riders show "Not invoiced yet" (`A/transport/charges.py:353`, `apps/dashboard/messages/en.json:13661`). **S**
- **m4. Expired insurance or fitness goes quiet.** Reminders stop after the 7-day one (`A/transport/reminders.py:63`), and a bus with expired papers can still be allocated and counts as cover (`A/transport/routes/allocation.py:81`). Driver licences are checked. **S**
- **m5. The "route is not covered" notice can be missed.** It goes out only while the school's clock reads 5 am (`A/transport/reminders.py:291`). A worker that is down for that hour, or leave approved at 6 am, means no notice that day. Expiry and maintenance notices catch up the next day. **S**
- **m6. The audit log's "before" is read before the lock** (lesson L217), for rides (`A/transport/assignments/viewset.py:145`) and maintenance (`A/transport/maintenance/viewset.py:94`, `:118`). Two changes at once can log a stale "before"; the records stay right. **S**
- **m7. A driver can read old, rejected and pending rides on their route through the API,** with the approver's note (`A/transport/scope.py:91`, `A/transport/assignments/serializers.py:85`). No screen shows them. **S**
- **m8. Transport reports have no cross-tenant test** (`A/transport/reports/tests/`). No leak was found. **S**

**Inventory**

- **m9. A wrong opening cost cannot be corrected** (`A/inventory_assets/stock_items/services.py:60`). Typing 1,200 instead of 12 distorts stock value until purchases dilute it. The finance ledger is not affected. **S**
- **m10. Purchases entered late get today's date.** Placing an order dates it today (`A/inventory_assets/purchase_orders/services/approval.py:204`), and an earlier delivery date is refused (`A/inventory_assets/purchase_orders/services/receiving.py:139`). Goods bought on Saturday and entered on Monday are dated Monday. **S**
- **m11. The stock item list on an order line has no search** (`D/features/inventory/purchase-orders/order-line-row.tsx:120`), though other inventory forms use a searchable picker. **S**
- **m12. A stock correction nobody else can approve waits in silence.** An order in that position is refused with a reason; a correction only skips the notice (`A/inventory_assets/stock_adjustments/services.py:201`). Closing a stock count does the same. **S**
- **m13. The module doc is behind the code:** purchase tables and rulings are described as still to come, and the listed roles for viewing orders and stock are too narrow. **S**

**Reporting**

- **m14. "Subject performance" counts only the theory paper** (`A/examinations/reports.py:170`), while results also fail a student on the practical (`A/examinations/processing.py:249`). Pass rates come out too high. **Major if the school examines practicals.** **S**
- **m15. The home page is partly English for an Urdu user.** The new tiles are translated; the older widgets are not, for example `D/app/(app)/shell/dashboard/channel-stats.tsx:59` and `highlights.tsx:37`. **S**
- **m16. A leaver's schedules cannot be deleted or taken over** (`A/reporting_analytics/schedules/viewset.py:92`). They pause correctly and stay on the list. **S**
- **m17. Nobody is told when every recipient of a schedule is skipped** (`A/reporting_analytics/schedules/delivery.py:106`). The run history shows it. **S**
- **m18. A PDF's "Generated" date uses the server's date** (`C/exports/tabular.py:303`), which can be the day before in the early morning. The production time zone is not verified. **S**

## 3. Definition of done, by module

**P** = passes, **p** = partly. All by reading: no migration was reversed and no test was run.

| Module | Migrations, RLS, seed | Permissions | Tests | API contract | Feature flag | Docs |
| --- | --- | --- | --- | --- | --- | --- |
| transport | P `migrations/0002_rls.py:10` and three more; test fleet only, no demo data | P `permissions.py:14`; **see B1** | p: no cross-tenant test for reports (m8) | P | P off by default, `features.py:5` | p: yearly re-entry not mentioned (M5) |
| inventory-assets | P: all 17 tables have a policy; no demo data | P; view grants wider than the doc (m13) | P `tests/test_cross_tenant.py` | P; report totals untyped (deferred) | P off by default, `features.py:8` | p (m13) |
| reporting-analytics | P: both migrations add policies | P `permissions.py:9`; **see B1** | P `tests/test_cross_tenant.py:78` | P | P off by default; source modules' flags are checked too, `C/reports/access.py:47` | p: the fees doc does not mention M2 or M3 |

Each module has a live test: `e2e/tests/live/transport-billing-journey.spec.ts`, `inventory-purchase-to-stock.spec.ts` and `reporting-journey.spec.ts`. They use seeded users.

### What holds, by check

- **Who can see what:** parents see only their own children's rides. A driver's own screens show only their route. Another school's record is a 404. Files are private to their module, and an export opens only for the person who asked for it.
- **Money:** invoice runs take turns and lock the students first. Changing route after an invoice bills only the difference. One bill makes one live expense, its submitter cannot approve it, and corrections go through reject or reverse.
- **Two people at once:** the last seat, a smaller bus and a withdrawal during assignment each have a race test (`A/transport/tests/test_concurrency.py`). Stock cannot go below zero, by lock and by database rule. A second approval finds the first already done.
- **Scheduled jobs:** repeat runs send nothing twice. After an outage only the latest due report is made. Suspended schools and modules that are off are skipped, and dates are the school's own.
- **Reports and scope:** all 54 reports and 9 home tiles use the source module's own function, keys and scope. A schedule builds each recipient's file with that person's own access, checks again before sending and at download, and emails a link, never the file. AI questions run as the person asking, and the provider gets no report rows.
- **Screens:** every section is in the menu, and no message is missing in English or Urdu for these modules.
- **Speed:** lists are paged, reports are grouped in SQL, and long ones become a background job. No timings were taken.

## 4. Where modules meet

| Event | What works | What does not |
| --- | --- | --- |
| Student withdraws, transfers out or graduates | The ride ends, the seat is free, pending requests are rejected | Ends on the day of entry (m2). A ride not yet invoiced does not show in the unpaid-fees check (DW 1664) |
| Student changes section | The ride is not affected | Nothing found |
| Student changes campus | Nothing automatic | The ride continues on the old campus's route (DW 2997) |
| Promotion and new session | New rides can be entered once promotion has run | No rider is carried over (M5) |
| Staff member leaves | Exit is blocked while they hold assets. A driver's route shows as uncovered. Their schedules pause and overseers are told | Schedules cannot be taken over (m16) |
| Someone loses a role or campus | Scheduled reports to them stop; old deliveries are refused at download | The owner is not told when nobody is left (m17). Transport exports keep their old scope (DW, transport) |
| School is suspended | Notices, schedules and jobs skip it | Nothing found |
| Purchase or repair cost → finance | One expense per bill, second person approves | Missing method is posted to the bank (M4) |
| Fee run → transport | Riders assigned later are caught up once | Months before the fee head was chosen (M1) |

## 5. Built but not reachable

- **Rider list for another day:** the API takes a date, but the dashboard always asks for today (`D/services/modules/transport/routes/routes-service.ts:66`), so tomorrow's list cannot be printed the evening before.
- **A student's ride on the student's own page:** the API can filter rides by student; no such view was found.
- **Inventory and reporting:** nothing beyond what is already deferred.

## 6. Proposed fix PRs

Most of these also touch `apps/dashboard/messages/`, `apps/api/openapi.yaml` and `packages/api-client/src/schema.d.ts`; regenerate the last two after each rebase. PRs #331 and #332 are open and change `A/fees_finance/services.py`, so anything touching that file waits for them.

| PR | Fixes | Owns | Waits for | Size |
| --- | --- | --- | --- | --- |
| 1 Limit non-teaching roles | B1 | `A/student_management/permissions.py`, `A/examinations/permissions.py`, one `C/rbac` migration | Question 1 | S |
| 2 Fee reports | M2, M3 | `A/fees_finance/{reports,report_catalog}.py`, `D/features/fees/reports/` | #331; question 2 for M3 | M |
| 3 Transport billing warning | M1, m3 | `A/transport/charges.py`, `A/fees_finance/{services,tasks}.py`, `D/features/fees/invoices/` | #331, #332 | M |
| 4 Payment method on costs | M4 | `D/features/fees/expenses/`, the expense part of `A/fees_finance/{services,serializers,views}.py` | PR 3 | M |
| 5 Family notices | M6, m4, m5 | `A/transport/{notifications,reminders}.py`, `A/transport/{routes,route_stops}/` | Question 4 for m4 | M |
| 6 Stock import | M7, m9 | `A/inventory_assets/stock_items/`, `D/features/inventory/stock/` | Question 5 | M |
| 7 Carry riders over | M5 | New files in `A/transport/assignments/`, `D/features/transport/assignments/` | Question 3 | M |
| 8 Transport clean-up | m1, m2, m6, m7, m8 | `A/transport/{scope.py,assignments/,maintenance/,reports/tests/}`, `A/student_management/exit_hooks.py` and its callers | PR 7 | M |
| 9 Inventory clean-up | m10 to m13 | `A/inventory_assets/{purchase_orders,stock_adjustments,stock_audits}/`, `D/features/inventory/purchase-orders/` | Nothing | M |
| 10 Reporting clean-up | m14 to m18 | `A/reporting_analytics/schedules/`, `A/examinations/reports.py`, `C/exports/tabular.py`, `D/app/(app)/shell/dashboard/` | Nothing | M |

**Where each fix is** (a finding is closed when its pull request is merged):

| Row above | Pull request |
| --- | --- |
| 1 | #338 |
| 2 | #350 |
| 3 | #357 for the warnings, then #358 for the bulk "Bill now" |
| 4 | #353 |
| 5 | #352 |
| 6 | #360 |
| 7 | #362 |
| 8 | The pull request that adds this table (`fix/transport-cleanup`) |
| 9 | #361 |
| 10 | #354, and #359 for m15 |

Questions 1 to 5 in §7 were settled for these fixes, mostly as suggested there. Expired papers only warn (question 4). Questions 6 to 9 are still open.

**Before the pilot:** PRs 1 to 4, and PR 6 if the school has many stock items. PR 7 is needed before the first year-end, and earlier if riders are loaded in bulk.

**Set-up steps, no code:** the owner appoints the store keeper and transport manager, because a school admin cannot give those roles. Choose the transport fee head **before** the first invoice run (avoids M1), and set the default expense category in the inventory settings.

## 7. Questions only you can answer

1. **Which roles should see the student directory, and which should see exam results** (B1)? Suggested: neither for `transport_staff` and `store_keeper`; results only for teaching, exam and leadership roles. The librarian, accountant, HR and reception need your decision.
2. **Is "fees collected" before or after refunds** (M3)? Suggested: show both, and use the figure after refunds on the home page.
3. **Should rides carry over by themselves each year, or after someone reviews them** (M5)? Suggested: after a review.
4. **Should expired insurance or fitness stop a bus being allocated, or only warn** (m4)?
5. **Will the pilot use inventory from day one, and with how many stock items** (M7)? With a few dozen, typing them in is fine.
6. **Who runs the store and transport at a small school?** Today a school admin can neither do most of that work nor appoint someone to it.
7. **What purchase total needs no second person?** The default is 0, so every small purchase needs an approver.
8. **Should sales tax be part of an item's cost?** Today stock and assets leave it out, and the expense includes it.
9. **Should families be told when the transport fee changes?** Nothing tells them now.

## 8. Not checked

- **Nothing was run:** page times with 2,000 students, long exports, real email, rendered PDFs, and migration reversal are all **not verified**.
- **B1 should be reproduced once when it is fixed:** sign in as a driver and open the student list and the result register.
- **Urdu:** missing messages were checked; wording quality and Urdu text in PDFs were not. The printed rider list has English headings (`A/transport/routes/manifest.py:20`).
- **Phone width:** judged from code and existing tests. No phone test was found for transport's vehicles, drivers, maintenance, reports and settings screens.
- **Report arithmetic:** checked for the fee reports and subject performance. For HR, admissions, certificates, transport and inventory reports, only scope, keys and dates were checked.
- **Production set-up:** worker layout and server time zone.
