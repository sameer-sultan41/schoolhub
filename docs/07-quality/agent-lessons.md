# Agent Lessons

> **Agent Context**
> **Summary:** Mistakes AI agents have already made in this repository, each with the check that prevents it. Read it before handing any change back, and add an entry whenever a reviewer, CI or the user catches a new one.
> **Co-load with:** [`testing-strategy.md`](testing-strategy.md) · [`tooling.md`](tooling.md) · [`../decisions/0007-ci-source-of-truth.md`](../decisions/0007-ci-source-of-truth.md)

## 1. How this file works

- **Before you hand work back,** run the checklist in §2. It is the part to read when short on time.
- **When a reviewer, CI or the user catches a mistake,** add a lesson in the same pull request as the fix (§4). A typo or a one-off slip is not a lesson; a mistake another agent could repeat is.
- **Reviewers cite lessons by id** (`L3`) in their findings, so a repeat is easy to spot and to count.
- **Prefer automation to prose.** When a check here can become a lint rule, a CI job or a test, build that and delete the lesson.

## 2. Before you hand work back

1. Every type imported from a barrel is exported by it (L1).
2. Generated files came from the generators, never from an editor (L2).
3. Every decision that rests on a premise has the premise checked end to end, including what the user can do after a failure (L3, L4).
4. Fixtures, mocks and comments say what the real server says and does; a list mock pages the way the viewset's `pagination_class` does (L5, L12, L151).
5. Every wait and timeout is sized from the real path, using the existing named constant (L6).
6. You searched other specs and PRs for behaviour your change alters (L7).
7. Ids used as row or React keys are unique in the shape the API returns (L8).
8. Test inputs are the exact values the code branches on, and an unrelated edit still passes (L9, L18).
9. A hook rejection was fixed at its cause, after reading its error, on the files it named (L10).
10. Every brief to a subagent carries this repository's overrides (L11).
11. A viewset you edited is the one `config/api_v1.py` routes to (L40), and every fixture of a type the regenerated contract changed was updated in the same commit (L41).
12. Every value Terraform passes to an app is read by that app, under that name, at that port or path (L91).
13. A service that must never run twice has `deployment_maximum_percent` ≤ 100 in code, with a test (L95).
14. No `AnyOf` you add or plan lists a `.view` key; a wider reader is widened in `get_queryset` (L136).
15. Every attach checks who uploaded the file, or its purpose is private to the record kind (L142).
16. Every notice recipient passes the reader's scope check, and every sweep notice dedupes on (event, source) (L143, L144).
17. Every aggregate a scoped reader gets covers only rows it may read, and a flag-gated endpoint checks its flag before any data read (L145, L146).
18. Every "fails when" line names a mutation the test catches, re-read against the test's own setup (L147).
16. Every `useQuery` whose request carries a filter names that filter in its key (L149).
17. A "my X" screen sends `mine=true` when its endpoint returns more than the caller's own rows (L150).
18. A list endpoint that fills a form's options takes every key that can save that form (L152).
19. A failed job shows a fixed message, never the raw `error` (L153).
20. After merging a stacked branch, no `export *` barrel exports one name twice (L154).
21. A field made required on the wire is in every fixture builder, including ones a merge brought in (L155).
16. Every notice recipient passes the reader's scope check, and every sweep notice dedupes on (event, source) (L143, L144).
17. Every aggregate a scoped reader gets covers only rows it may read, and a flag-gated endpoint checks its flag before any data read (L145, L146).
18. Every "fails when" line names a mutation the test catches, re-read against the test's own setup (L147).
19. Every `useQuery` whose request carries a filter names that filter in its key (L149).
20. A "my X" screen sends `mine=true` when its endpoint returns more than the caller's own rows (L150).
21. A list endpoint that fills a form's options takes every key that can save that form (L152).
22. A failed job shows a fixed message, never the raw `error` (L153).
23. After merging a stacked branch, no `export *` barrel exports one name twice (L154).
24. A field made required on the wire is in every fixture builder, including ones a merge brought in (L155).
25. Every branch of a new screen or component (each kind, permission and error state) has a test before the first push (L156).
26. A badge or label next to a title sits outside the title element, so the title's accessible name is the title alone (L157).
27. Every "today" or date of a timestamp in tenant code comes from `Tenant.local_date()` or the tenant's zone, never bare `timezone.localdate()` (L158).
28. No class-level `queryset` in the diff matches `queryset = \w+\.objects\.` (L165).
29. Every label or message a test looks up was read from `messages/en.json` or the component, not from memory (L250).

## 3. Lessons

### L1. A type used across modules must be exported by its barrel

- **Mistake.** `promotion-decision-fields.tsx` imported `PromotionProposal` from `@/services`, but only the module's own `index.ts` exported it. Jest strips types, so no test failed; the typecheck job would have.
- **Check.** For each `import type { X } from "@/services"` you add or move, grep `X` in `apps/dashboard/src/services/index.ts`. Do this again after any late edit.

### L2. Never edit a generated file by hand

- **Mistake.** An implementer edited `apps/api/openapi.yaml` and `packages/api-client/src/schema.d.ts` to match a docstring change instead of running the generators. The result happened to match, but only a run proves it.
- **Check.** Run `apps/api/scripts/generate-openapi.sh` and `pnpm --filter @schoolhub/api-client generate`, then confirm `git status` shows no change you did not expect. Generators are not checks; running them is required (ADR-0005).

### L3. Do not defer a defect that an accepted decision depends on

- **Mistake.** The execute report showed a raw Python dictionary dump for a missing section, and it was deferred as a minor. The decision to make the section rule advisory relied on the report naming each failed student legibly. The whole-PR review reversed the deferral.
- **Mistake (again, attendance dashboard PR C).** Import was put on the Records toolbar, and Records was gated on `attendance.student-attendance.view`. §4 grants the import key to `it_admin` alone, and `it_admin` does not hold `.view`, so the only role meant to import could not reach the button. The premise "an importer can open Records" was never checked against `permissions.py`.
- **Mistake (again, per-role record scope PR B).** The marks import was deferred because "the job carries no user". The payload already held `requested_by` and the task received `actor_id`, so the export-job fix applied as-is; the re-review reversed the deferral (plan, ruling 14).
- **Mistake (again, communication dashboard PR D).** `7e7c74a0` cut a conversation back to its first page after every write, on the premise that TanStack Query replays stored cursors on refetch. The installed `infiniteQueryBehavior.js` recomputes each later cursor from the fresh pages, so the trim only threw away history the user had loaded.
- **Recurred in platform-admin PR A (Task 2).** The TOTP brute-force gap was deferred because "`AuthEndpointThrottle` and the five-minute challenge lifetime still bound guessing". Neither does: the throttle is per IP and spoofable while `NUM_PROXIES` is unset, and a password holder mints a fresh challenge per login. The review reversed the deferral and the per-account lockout was built.
- **Mistake (again, hr-leave PR E).** A My leave form test expected a field error and a `non_field` refusal to show together, without reading `useFormDialogSubmit`: `applyServerFieldErrors` sets the form message only when no field matched, so CI failed (`e4879399`).
- **Check.** For each ruling or decision, write down the premise it rests on, and verify that premise on the real path before ruling a related defect minor. When an action lives on a screen, check that every role §4 grants the action can open that screen. A premise about a library's behaviour is checked in its installed source under `node_modules`, not from memory.

### L4. Trace what the user can do after a failure

- **Mistake.** A student who failed execute for a missing section was treated as fixable later. In fact edits are draft-only, a partly executed batch cannot be rejected or reverted, and a new batch for the class is refused. Comments and docs said otherwise.
- **Check.** For any "advisory" or "fix it later" design, walk the recovery path in the code, state at each step what is allowed, and make the UI copy match. If there is no recovery, say so and record it in `docs/deferred-work.md`.

### L5. Fixtures and mocks must reproduce the server

- **Mistake.** Tests faked a failure message the server never sends ("No target section set."), so the screen the PR gate approved was not the screen users saw. A stateful mock that skipped the override-reason rule would have let "edit, then submit" pass where the real server refuses.
- **Mistake (again, attendance dashboard PR A).** The register's on-leave test paired the generic banner "Some rows could not be marked; the register was not saved." with the on-leave issue, but the server sends that issue only in a later, separate refusal with its own sentence ("Some students are on approved leave; the register was not saved."). Other fixtures mixed a not-enrolled row and an on-leave row in one error, which the server cannot send. Each sentence was real; the pairing was not.
- **Mistake (again, attendance dashboard PR C).** The attendance import job returned `{rows, succeeded, errors}` while the shared import dialog reads every importer's `{total, succeeded, failed, errors}`, so its "N failed" badge never showed. No fixture carried the attendance job's result, so nothing compared the consumer's shape with the producer's; the e2e stub written from `tasks.py` exposed it.
- **Mistake (again, attendance dashboard PR C).** The e2e `it_admin` fixture (`ATTENDANCE_IMPORT_PERMISSIONS`) also granted `.view`, which the real role lacks, so the mocked import spec passed on a screen the real `it_admin` could not open.
- **Mistake (again, inventory PR B).** Four new backend assertions read `details[0]["message"]`, but an entry of the error envelope holds only `field` and `issue` (`core/api/exceptions.py`). Tests are not run locally, so review had to catch it.
- **Mistake (again, certificates PR G).** A fixture and the e2e mock left the later steps of a rejected document `pending`. The server closes them as `skipped`, so the test of "Not reached" passed on a state no user can meet, and the sheet said "Skipped".
- **Check.** Copy messages, field names and status codes from the server source or its tests. A fixture named for a role holds that role's keys from the module's `permissions.py`, no more. A mocked-lane stub enforces the same rules as the endpoint it stands for. A refusal fixture pairs each issue with the sentence the server sends for that kind of issue, in the order the server checks them, and never combines issues one response cannot carry. A stubbed API proves nothing about the server.

### L6. Size waits from the real path

- **Mistake.** The live journey waited for `Executed` with the default 5 s expect, though the UI polls every 2 s, the shortest path was already near 4 s, and the API lane allowed 30 s for the same job. A review note even suggested watching the first nightly run.
- **Check.** Add up the real path: request, poll interval, reload of the detail and worker start-up. Reuse the existing named constant (`LIVE_JOB_TIMEOUT_MS` in `e2e/src/lib/live-jobs.ts`) rather than a new number, and do not ship a wait you expect to flake.

### L7. A change can break a sibling PR's test

- **Mistake.** Adding Promotions to the Academics sidebar made the allocations spec ("a user with only the promotion view key sees no Academics group") false, in a PR that was already open.
- **Mistake (again, #119).** Registering `Services.periods`/`Services.rooms` broke `services/__tests__/index.test.ts`, which lists every domain; CI's coverage job caught it.
- **Mistake (again, year-end guards, ADR-0064).** A promotion proposal stopped guessing past a missing level, and a record-scope fixture in the same test file had a class two levels below the next one, so its batch could no longer be submitted (caught by CI).
- **Mistake (again, #301).** `main` changed the live onboarding journey to expect imported students
  not to be enrolled; the student import enrolls them. Git merged the file without a conflict, and
  the live lane does not run on PRs, so only the reviewer saw it. After merging `main`, read its
  changes to the tests and texts of the feature you changed, conflict or not.
- **Check.** When you change shared navigation, permissions, barrels or fixtures, grep the specs and tests on sibling branches and open PRs for the behaviour, and fix them in the PR that causes the change. A new `Services` domain also updates the aggregate test that enumerates them.

### L8. Row ids must be unique in the data the API returns

- **Mistake.** The batch list used `batch_id` as its row id, but the endpoint groups by status, so a partly executed batch returns two rows with one `batch_id`: duplicate React keys.
- **Check.** Before using a field as a row id or key, read how the queryset is grouped or joined. If one entity can appear twice, key on the entity plus whatever splits it.

### L9. Test inputs must be the values the code branches on

- **Mistake.** Several PR tests failed in CI for input reasons: a plain `Error` stood in for a refused job poll the code now tells apart from an `ApiError`; an on-commit callback was never run; a click landed before the component that owns the control had mounted; an aggregate test did not list the new module.
- **Mistake (again, certificates PR A).** Two tests stored `paper_size="letter"`, but the choice is `"Letter"`. The factory does not validate choices, so one test hit a `KeyError` and the other tested a row the API could never store.
- **Mistake (again, certificates PR D).** Two tests named `TemplateStatus.INACTIVE`, which does not exist, and an image mock answered for a missing file id too, so a page without a logo appeared to have one.
- **Check.** For each branch under test, build the exact input that takes it (the right error class, the callback, the awaited element). Take a choice from its enum (`PaperSize.LETTER`), never as a typed string, and open the enum to check the member exists. A mock returns nothing for the input the real function returns nothing for. When you add a module or section, update every test that enumerates them.

### L10. Fix a hook rejection at its cause, on the files it names

- **Mistake.** Hand-formatted code failed Prettier on several files; an old `noqa` was reported unused by ruff; cspell rejected two coined words in a comment and a doc.
- **Mistake (again, attendance PR A).** `eslint --fix` dropped a type assertion it called unnecessary on a test fixture, which widened `subject_type`/`status` to `string`; the pre-push typecheck failed. The fixture needed a return type, not the assertion.
- **Mistake (again, communication PR C).** Pre-push mypy rejected DRF attribute overrides twice:
  an unannotated `filter_backends = []` on `ThreadMessageViewSet` (`[var-annotated]`; moved to
  the route's `as_view(filter_backends=[])`, `4a49e127`) and a serializer re-declaring
  `unread_count` with a different field type (`[assignment]`), first silenced with a
  `type: ignore` and then fixed properly by a shared `ThreadBaseSerializer` (`523c453d`).
  Read the mypy error, then restructure; a suppressor is not the fix (AGENTS.md stop rule 2).
- **Mistake (again, account-invitations PR A, Task A2 fix round 3).** While clearing hook
  rejections a subagent ran `ruff check`/`ruff format` by hand instead of letting the commit
  hooks report and fixing the named files, which is the local lint run ADR-0007 forbids.
- **Recurred (platform-admin PR B, Task 4).** `uv run` (from `makemigrations` and
  `generate-openapi.sh`) created `apps/api/.venv`, which switched on the pre-push mypy check;
  its output is discarded, so the push failed with no detail. A guessed fix (literal
  `TextChoices` values) did not clear it. CI's `typecheck` log named the real error at once:
  an unannotated `extra_kwargs = {"code": {"validators": []}}` (`[var-annotated]`). Read the
  error from CI (`gh run view <id> --log-failed`) rather than guessing.
- **Mistake (again, platform-admin PR C).** CI's mypy rejected two typed shapes the code took
  for granted: Task 6 compared `int | None` limits without narrowing them, and Task 8's
  `PlatformJobSerializer.Meta` extended its base `Meta.fields`, a fixed-length tuple type, with
  one more name (`[assignment]`). Both were fixed from the `typecheck` log (`8d8c3df4`,
  `8958de51`): narrow before comparing, and declare a subclass's `Meta` on its own with
  `fields: tuple[str, ...]`.
- **Check.** Apply the fix the hook prints, on exactly the files it lists. The hooks run ruff,
  eslint and prettier; never run them yourself. The pre-commit checks only report, so edit the
  named files by hand, re-stage them and commit again. Delete an unused `noqa` rather than re-adding it, reword a flagged word rather than growing `.cspell/project-words.txt`, and never use `--no-verify`. Keep the reason a removed `noqa` carried as a plain comment. When a hook prints no detail (the pre-push mypy check), run the command it names once and read the error before editing; two guessed fixes in a row failed before the real cause (a class variable overridden by an annotated attribute) was read.

### L11. Briefs to subagents must carry this repository's overrides

- **Mistake.** Skill defaults tell implementers to commit and to run tests, which contradicts ADR-0007 and the rule to commit only on the user's go-ahead. A read-only reviewer was also told to write its report file and could not, so its findings reached the user only in its reply.
- **Check.** Every dispatch says: never commit or push, never run tests, lint or typecheck, stage only your own files by explicit path, no `.env`, no AI attribution, write the report early. A read-only agent returns its findings in the reply instead of writing a file.

### L12. Keep comments and docs true to the change

- **Mistake.** A docstring still said examinations and attendance do not exist after they shipped, and a comment said a row "can be fixed later" when it could not.
  The timetable setup screens shipped delete copy ("a period in use cannot be removed") for a refusal the server never made: a soft delete never meets `on_delete=PROTECT` (#119, caught in change review).
- **Recurred in platform-admin PR A (Task 2).** `core/api/throttling.py`'s docstring said "per-account lockout is handled separately in the auth service"; no such code existed. Then the first lockout's docs (`base.py`, `mfa.py`, auth-and-rbac §1, SEC-06) cited NIST SP 800-63B §5.2.2 while the count reset at each lock, so failures were uncapped; the docs were true only after the final wave capped them at 100.
- **Mistake (again, certificates PR F).** A comment said the sidebar shows Settings to every holder of `school.settings.view`; the sidebar group also needs a `certificates.*` key.
- **Check.** After a change, grep the nearby comments, docstrings and docs for the claim it makes false, and fix them in the same commit. A doc that cites a standard or names a mechanism ("handled in X", "§5.2.2") names the code that does it; grep for that code before writing the claim.

### L13. Check the machine before heavy work

- **Mistake.** A full disk made shell calls fail mid-review, and the commit hooks write to disk too. A machine that sleeps also kills background agents.
- **Check.** Run `df -h` before a long review wave or a commit. Have long-running agents write their report file early and keep it current.

### L14. A drag handle is not the thing being dropped

- **Mistake.** The timetable grid's keyboard drag measured collisions with `closestCenter` from a small drag handle in a cell's corner, so the "nearest cell" was often the neighbour or the source itself; the mocked E2E keyboard moves made no request (#120). Unit tests passed because they fed cell-sized boxes, not the handle-sized one dnd-kit actually measures.
- **Check.** When the draggable node is a handle, decide collisions by what contains it (`pointerWithin` for a pointer, `rectIntersection` for keyboard), never by nearest centre, and give the pure helpers the handle-sized box the sensor really reports.
- **Mistake (again, three times).** The keyboard E2E kept failing because two causes overlapped, and each fix chased one.
  - **Layout.** The trace's live-region text showed one ArrowRight announcing "Over Wednesday". `keyboardStep` kept the handle's pixel offset from its cell's edge, and a filled Monday column is wider than an empty Tuesday. The Jest cases used equal-width cells.
  - **Timing.** dnd-kit's `KeyboardSensor.attach()` renders the drag (`aria-pressed`) and only then adds its keydown listener in a `setTimeout`. Chrome runs a queued key before a timer, so waiting for `aria-pressed` didn't help. A throwaway draft PR with logging passed outright, which showed the slowdown alone was enough; the sensor's source confirmed it.
- **Check.**
  - Read the failing run's trace before writing any second fix, including what the page *said* (live regions, error text in the snapshots).
  - Give layout helpers unequal boxes in their unit tests.
  - Read a library's source before deciding what a DOM signal proves. In a browser spec, put an ordering barrier (a `setTimeout(0)` of your own) behind a timer the library schedules, rather than a sleep (`WeekGridPage.keyboardMove`).

### L15. A new rule breaks the specs that relied on the old one

- **Mistake.** Timetable PR C opened "My timetable" to `timetable.timetable.view`, but PR A's spec still asserted a view-only user sees no Timetable group. It also made cover campus-bound, while the live cover journey's substitute sat on the seeded campus and its grid on a fresh one. Both would have failed CI or the nightly run, and the change review caught them, not the author.
- **Check.** When a change widens or narrows who sees something, or what a rule accepts, grep the specs and live fixtures for the old behaviour: assertions of absence (`toHaveCount(0)`), fixtures built for the rule (campus, session dates, seeded staff), and wall-clock dates against fixed fixture windows. Fix them in the same PR.

### L17. A Dockerfile change breaks the compose targets that name it; a never-green workflow hides every later step

- **Mistake.** `f7511d7` created the frontend `Dockerfile`s with `deps`/`builder`/`runner`, while compose kept building `target: dev`; the API `Dockerfile`'s own comment records the same break once before. `e2e-live` then failed all 50 recorded runs, and its first fix (MinIO, ADR-0025) only uncovered the next break: no PgBouncer userlist, migrations as the app role, env names the apps don't read, and then a `0600` userlist that a Linux bind mount hides from PgBouncer's uid 70 (macOS's Docker Desktop never showed it). The first plan said "no other change needed for CI", from a workflow that had never got past building images.
- **Check.** When a `Dockerfile`'s stages or build args change, check every compose `target:` and `args:` that names them (`infra-compose`'s `images` job now builds them all). Before claiming a never-green workflow needs only one fix, read every step after the first failure as untested.
- **Same trap, one spec at a time.** The first plan to fix three never-green live specs (leave, dashboard home, admission) proved each spec's first failure and assumed the steps after it worked. They did not: the leave auto-mark needed a current-session enrolment, its self-approve test could not reach its rule, and the admission journey's later steps used `/students/{id}` pages that no longer exist. For a never-green spec, trace every assertion after the first failure against the code before calling it fixed.

### L18. A check added to an update path must name the transitions it guards

- **Mistake.** A re-check of the teacher and curriculum was meant for Reinstate and promote-to-primary, but it was written as `effective_to is None`, which is true for every PATCH on an active row. Editing `weekly_periods` then failed whenever the teacher had gone inactive elsewhere. The library module repeated it twice: re-sending the stored fine fee head after finance stopped offering it, and re-sending a copy's stored campus after that campus was deleted, each refused an unrelated edit.
- **Check.** State the exact transitions the rule covers, build the condition from the before and after values, and add the negative test: an unrelated edit on the same row still succeeds. Validate a stored reference only when it changes: compare the sent id with the stored one, and test an edit that sends back a reference that has since been deleted or withdrawn.

### L19. Quote a heredoc that contains backticks or dollar signs

- **Mistake.** An unquoted `<<EOF` that wrote a docstring had the words it put in backticks run as shell commands, so the file was written with the words missing.
- **Check.** Use `<<'EOF'` (or write the file with an editor tool) for any text with backticks, `$` or backslashes, and read the result back before committing.

### L20. When you send the server "today", send the server's today

- **Mistake.** A seed script ended an allocation with the local date. The server counts days in UTC, which was one day behind, so the date looked like the future and the call failed.
- **Check.** Take dates for "today" from the server's clock (UTC) or the response's `Date` header, never from the machine's local date, and note it in the test.

### L21. Another session may be using the same checkout

- **Mistake.** The branch and HEAD changed between my commands because a second session worked in the same repository, so a branch I thought was checked out was not.
- **Mistake (again, attendance dashboard).** A worktree's linked `node_modules` resolved workspace packages such as `@schoolhub/api-client` into the *main* checkout, so the worktree's pre-push typecheck checked one branch's code against another branch's generated types.
- **Check.** Run `git branch --show-current` and `git status` before every git write. Do parallel work in a separate `git worktree`, but commit there only if the hooks can run: Prettier's Tailwind plugin and mypy failed in a worktree with a linked `node_modules`, so hook-sensitive commits belong in the main checkout. If you do push from a worktree, first point each workspace package whose generated output differs (`@schoolhub/api-client`) at the worktree's own copy, and check where its `node_modules` link resolves.

### L22. Compiling a queryset to SQL raises where iterating it returned nothing

- **Mistake.** Attendance's derived-day reports wrap the scoped queryset's own SQL in a CTE (`queryset.query.sql_with_params()`, later `get_compiler(...).as_sql()`). For `.none()` — what `scope_queryset` returns to fail closed — or an empty `__in` (an exam whose results are all withheld), Django raises `EmptyResultSet` at compile time, where iterating the same queryset had returned `[]`. Every report over an empty scope, and the report-card job, would have been a 500. Caught in the change review of PR A's Task 2, not by a test.
- **Check.** Wherever a queryset is compiled to raw SQL, catch `django.core.exceptions.EmptyResultSet` at the compile and return the empty result without running a query, as `reports._over_days` does. Test it with `.none()` and an empty `__in` under `assertNumQueries(0)`.

### L23. A new custom request header needs the API's CORS allow-list

- **Mistake.** The dashboard began sending `Idempotency-Key` on its writes, but the API never added it to `CORS_ALLOW_HEADERS`, so django-cors-headers' default list refused the browser's preflight and every such write failed as a network error. The mocked lane's router allows the header itself (`e2e/src/mocks/router.ts`), so only the live lane's register and promotion journeys showed it (fixed in #135).
- **Check.** When a client starts sending a new header, grep `CORS_ALLOW_HEADERS` in `apps/api/config/settings/` and add it there, with a preflight test like `apps/api/tests/test_cors_headers.py`. A green mocked lane proves nothing about CORS.

### L24. Behaviour a list serializer or a mixin supplies needs a single-object test too

- **Mistake.** `LeaveRequestSerializer` extended plain `ModelSerializer`, not the names mixin (`UserNamesModelSerializer`), yet called `self.user_name`. Its `list_serializer_class` loaded the names for every list, so each list test passed and hid the bug; only a single-object read, the create's re-read of the new request, raised `AttributeError` and answered 500 (#137, fixed in `8b9f45e5`).
- **Check.** When a serializer's behaviour comes from its `list_serializer_class` or a mixin, test the single-object paths (create, retrieve, an action's response) as well as the list, and confirm the class's bases provide every method it calls.

### L25. A new kind of subject re-opens every identity rule

- **Mistake.** Attendance corrections refused only an approver who had *raised* the request. Staff corrections added a target that is itself a user, so HR could raise a correction to the principal's locked day and the principal could approve their own payroll inputs (PR C, caught in the whole-branch review).
- **Mistake (again, hr-leave PR B).** Staff leave let HR file on someone's behalf, so the submitter and the subject became two people. `decide_leave_step` first refused only the submitter, and the principal could approve the leave HR filed for them (Task B1 review, fixed in `0a0bf194`).
- **Check.** When a workflow gains a target kind, list every party to it (requester, subject, approver) and decide for each segregation-of-duties rule whether it covers them; test the refusal for each party, and expose what the client needs to mirror it (`subject_user_id`).

### L26. A job's task is sent after its row commits

- **Mistake.** Seven `202` + job endpoints (promotion execute, the student, staff and attendance imports, the student and staff exports, ID cards) called `task.delay()` inside the request's transaction (`ATOMIC_REQUESTS`). A fast worker looked the job up before it committed, raised `DoesNotExist`, and the job stayed `queued`; the promotion journey timed out on it in e2e-live run 40454439946. Eager Celery in tests ran the task inside the request, so no backend test could see it. The September audit (C8) had already named the student jobs.
- **Check.** Never send a task inside the transaction that writes the rows it reads. For a job, prefer `core.jobs.services.enqueue_job(job=..., task=...)`, which sends on commit and stores the task id, and cover the endpoint with `core.jobs.tests.base.assert_sent_on_commit`; anything else goes in `transaction.on_commit`.

### L27. A hand-picked e2e identity needs the platform keys its journey reads

- **Mistake.** `seed_e2e_data.py` gives its `school_admin` an exact list of module keys, not the role's registry grants. It left out `platform.job.view`, which every real staff role holds through `core/jobs/permissions.py`, so the promotion journey's job poll was a 403 and the screen reported a job that had succeeded as failed (e2e-live run 40659453170).
- **Check.** When a live journey starts a `202` + job, opens a file or reads any other platform resource, add the matching `platform.*` key to that identity's list in `seed_e2e_data.py`, and confirm with the trace's network log that no request in the journey is a 403.

### L28. A new viewset must declare what the endpoint contract tests read

- **Mistake.** Communication PR C added viewsets twice without the declarations
  `apps/api/tests/test_endpoint_contracts.py` checks: `MessageThreadViewSet` set no
  `ordering_fields`, so `OrderingContractTests` flagged an open `?ordering=` surface
  (fixed in `fa71eaef`); and the `:mark-read` POST was missing from `required_permission_map`, so
  it fell back to `communication.thread.view` and `WritePermissionContractTests` rejected a write
  authorised by a read key (fixed in `8db9e2a2`). Both were only caught by CI.
- **Check.** For every new viewset, declare `ordering_fields` (even when the cursor's ordering
  is the only one, as a one-column allowlist), and put every non-GET action, colon actions
  included, in `required_permission_map`. The test rejects a *missing* entry, not a read key: a
  write gets a write key by choice, and a read over POST (a signed download) may map its read
  key explicitly, as `files:download` does. Read the `ordering_fields` and
  `required_permission_map` of `threads/viewset.py` as the pattern.

### L29. A file attached to a private record is not served by the generic `/files` routes

- **Mistake.** Communication PR C returned thread attachments as bare file ids, so the generic
  `GET /files` and `:download` (every `platform.file.view` holder, every staff role) listed and
  signed a private thread's attachments, unaudited (fixed in `12e0641d`).
- **Check.** When a module stores file ids on a record whose readers are narrower than "all
  staff", register its purpose with `module_gated=True` (`core/files/purposes.py`) and serve the
  download from the record's own route, resolved through the same rule that hides the record. A generated report is such a file too: `transport.report-export` was copied from an ungated purpose (transport PR E, caught in review).
- **Mistake (again, inventory PR A).** The new `GET /expenses/{id}/receipt` signed whatever
  `receipt_file` held, and that older field accepted any file id in the school. A finance user
  could attach a leave medical note to an expense and get the link `/files` refuses them.
- **Check.** Before a route signs a file, find every way its foreign key is written. If a client
  can choose the id, refuse it in the serializer unless `openly_servable_file` or a purpose check
  passes, and apply the same check in the route for rows saved earlier.

### L30. A race fix needs a test that fails against the racy version

- **Mistake.** Communication PR C's emergency-broadcast claim (`17f02c5e`) shipped with task
  tests that ran the task twice in sequence, or after the row was already `running`. Both pass
  against the read-check-`mark_running` code it replaced, so they proved nothing about the race.
- **Check.** Before calling a race fixed, name the interleaving that broke and write a test that
  fails on the old code: hold one side's transaction open and make the other wait on it (a
  `TransactionTestCase`, two connections, `pg_locks` to know it is waiting), or stub the
  atomic step to report the loss while a read would still say "go". Running it twice proves only
  idempotence. Wait on `pg_blocking_pids(<the contender's pid>)`, not on a count of waiting
  `pg_locks` rows: that count covers the whole cluster, so a parallel test worker's wait ends it early.

### L31. Strict `tsc` rejects what jest never types: defaulted params and enum casts

- **Mistake.** Communication PR D's jest mock read `query.cursor` in an implementation typed from a service signature whose `query` parameter has a default value, so strict `tsc` saw it as possibly `undefined`. A cast between a generated schema enum and a narrower form union (`as`) failed strict `tsc` too. Jest strips types, so only the pre-push typecheck caught either.
- **Check.** Type a mock's parameters from the real signature and read defaulted or optional ones with `?.` (`query?.cursor`). Narrow a schema enum with `.find()` over the allowed list, or `satisfies`, never `as`.

### L32. Never render a raw API enum value as user-visible text

- **Mistake.** The broadcast preview listed channels by their API ids (`in_app`, `sms`), which reached the screen as written (fixed in `a7e49cb5`).
- **Mistake (again, parent portal PR 2).** `NOTIFICATION_CATEGORIES` was a hand-kept array that a new enum member did not break, and every portal label map (category, priority, channel, notice type, fee status, result outcome, attendance status) indexed the messages directly with no fallback, so a value the server adds first would render a raw message key. Fixed by deriving the list from a `Record` over the generated enum and routing every label through one helper (`features/portal/enum-label.ts`).
- **Check.** Every enum a user can see (channel, status, type, role) goes through an i18n label map in both locale files, and both halves hold: (1) any runtime list of the values (columns, legend, filter options) is derived from a `Record<GeneratedEnum, …>`, never a hand-kept array or an `as` cast, so a new member fails to compile; (2) rendering falls back to the humanised value when the map or the messages lack it (`t.has(key) ? t(key) : humanizeSnakeCase(value)`), because the server can ship a value before the dashboard does. A spec asserts the label, not the id.

### L33. A "do it once" guard must be released when the call fails

- **Mistake.** PR #146's `thread-view.tsx` set its `markedRef` before `:mark-read` resolved and nothing reset it, so a failed mark-read was never tried again while the thread stayed open.
- **Check.** A ref or flag that stops an async call repeating is released in `onError`, the retry has a trigger (the data's next load, not the error itself, which would loop), and the mutation's `isPending` blocks a second call in flight. Test it: the first call rejects, the data refetches, the call runs exactly once more.

### L34. A picker offers only what the server will accept from this caller

- **Mistake.** PR #146's broadcast Audience step listed every campus and validated only classes and sections, so a campus-restricted sender met the server's `422` only at Confirm.
- **Mistake (again, certificates PR F).** The signature upload offered WebP, but `certificates_documents/uploads.py` accepts only PNG and JPEG, so a WebP file was refused after it was picked. A file input's `accept` list is copied from the purpose's `mime_types`, never guessed.
- **Check.** When the server narrows a field by the caller's scope, read that scope from its endpoint, intersect it with the loaded options (a stale id may name a deleted record), require the field in that step's validation, and give the "reaches nothing" case its own message and a disabled Next.

### L35. A resolved `invalidateQueries` is not a rendered refetch

- **Mistake.** Two PR #146 Jest tests awaited `act(() => queryClient.invalidateQueries(...))` and then asserted on the screen, or failed a mutation, straight away. TanStack Query hands results to React on a `setTimeout(0)`, so the view still showed the old data, and CI failed (`33fe38c6`, `68521eac`).
- **Check.** After a refetch, wait for something on screen that only the new data renders (`findBy…`, or `waitFor` on the changed text) before acting or asserting. To prove something did *not* happen, first let TanStack's queued notifications land: an `act` around a `setTimeout(0)`.

### L36. A permission helper takes the key it guards, and checks it against the row

- **Mistake.** `user_scopes` returned every role's record scope whatever the role granted, so a
  campus-A role plus any unrelated `all` role read tenant-wide on every scoped endpoint. Four
  row-privilege checks (the capacity override on enrol and change-section, the clearance
  waiver, substitution cancel) asked `has_permission_key`, "held anywhere", as though it meant
  "held for this row" (ADR-0031, `fix/per-role-record-scope`). The final review then found
  the viewset mixin resolving PATCH, DELETE and colon actions by the action's key alone, so an
  `all` update role reached, and echoed back, a student the caller's campus view role hid.
- **Mistake (again, PR B final review).** `POST /marks:bulk-entry` resolved its exam subject
  unscoped, `assert_marker_may_enter` passed any `campus` holder, and the posted student ids
  were checked against the class roll only, so a campus-A marker wrote campus-B marks.
  `deferred-work.md` had recorded the hole as a narrower `campus`+`assigned` edge case.
- **Check.** A permission helper that ignores which key it guards, or a presence check read as a
  row privilege, is a privilege-escalation path. Take the key as a required argument
  (`scope_queryset(permission=...)`, `scopes_for`), and check a row privilege against the row
  (`holds_key_for(user, key, row, **SomeViewSet.scope_kwargs())`). A route that acts on a row
  must reach it under the read key as well as its own. A write that takes a list of ids under
  a parent (a grid, a batch) scopes the ids, not only the parent, and a gate that passes
  `campus` must be followed by a per-row campus check. Test it with a mixed user: the key on
  campus A, an unrelated or action key at `all`, and a campus-B row.
- **Mistake (again, hr-leave PR C).** The staff-history report and its export resolved the
  subject under `hr.report.view` alone, so a reader without `hr.staff-history.view` or
  `staff.staff.view` got the timeline `GET /staff/{id}/history` refused (fixed in `96c602e5`).
- **Check (second read paths).** Every second read path of a record (a report, an export, an
  AI context) resolves its subject through the endpoint's own `readable_*` helper
  (`staff_history.services.readable_staff`), never a narrower query of its own.

### L37. Read `captured_queries` before the next request

- **Mistake.** `MixedScopeDetailWriteTests` (`apps/api/tests/test_per_role_scope.py`) captured
  one PATCH, made two more requests, then read `captured.captured_queries`. That property
  slices the live `connection.queries` log, and each later request's `request_started` signal
  runs `reset_queries`, so CI saw an empty list and `max()` raised.
- **Check.** Copy the SQL out (`[q["sql"] for q in captured.captured_queries]`) right after the
  `with CaptureQueriesContext(...)` block, before any other client request, and assert the
  list is non-empty before asserting on its contents.

### L38. Grep the permission registry for every key a plan or brief names

- **Mistake.** The parent-portal plan (`docs/superpowers/plans/2026-11-04-parent-portal.md`)
  named its card keys from memory, and two did not exist: `examinations.result.view` is
  `exams.result.view`, and `attendance.student_attendance.view` is
  `attendance.student-attendance.view`. Task P2 caught both only while implementing; a key
  copied unchecked into a permission map fails closed (403) or, in a doc, sends the next reader
  to a key nobody holds. The same plan's carry-in said the exams marks chain was not on `main`
  when it was, which would have pushed the seed onto a model-only fallback.
- **Check.** Before a plan, brief or doc uses a permission key, grep for its
  `registry.register(`/`register_crud(` call (`apps/*/permissions.py`, `core/*/permissions.py`)
  and copy the exact string; reference a declared constant in code. Check "not on main yet"
  claims with `git show origin/main:<path> | grep <name>` before choosing a fallback.

### L39. Never compare two reads of state a parallel sibling test mutates

- **Mistake.** `e2e/tests/live/api/parent-portal.spec.ts` asserted
  `dashboard.unread_notifications <= unread-count` for the seeded comms guardian, while another
  test in the same `fullyParallel` file added a notification and marked it read for that same
  guardian. Either read order could flake; the final branch review caught it (fixed in
  `test(e2e): drop the parallel-unsafe unread comparison in the portal live spec`).
- **Check.** In a live spec, never assert a relation between two reads of state that a sibling
  test changes for the same identity: assert each read on its own (`> 0`), or give the test its
  own identity. Pin exact equality in a backend unit test, where nothing runs alongside.

### L40. Confirm a viewset is routed before editing it

- **Mistake.** Account-invitations Task A2 first added `:invite` to
  `apps/api/apps/student_management/guardians/viewset.py`, an ADR-0010 package copy that nothing
  routes: `config/api_v1.py` reaches the flat `student_management/views.py` through
  `student_management/urls.py`. The action would have shipped unreachable, with its tests
  calling a class the API never serves.
- **Check.** Before editing a viewset, follow the route from `config/api_v1.py` through the
  app's `urls.py` to the class it registers, and edit that one. A test that drives the URL
  (`self.client.post("/api/v1/...")`), not the class, would have failed. The copies in
  `student_management` have since been deleted.

### L41. A regenerated contract updates the fixtures that build its types, in the same commit

- **Mistake.** Account-invitations A2's first commit regenerated `packages/api-client/src/schema.d.ts`
  (`portal_status` on `Guardian` and `Student`) without updating the eight dashboard fixtures
  typed as those records, so the pre-push `tsc` failed on each (Invariant 6: backend and client
  change together, in one commit).
- **Check.** After regenerating the contract, grep the dashboard and e2e for every changed type
  (`ApiSchemas["Guardian"]`, `GuardianRecord`, `portal_status:`) and update each fixture and
  mock in the same commit. A hand-written record type the change touches (for example
  `StaffDetailRecord` gaining `user_id`) gets the same sweep.

### L42. An action that assigns roles checks the actor may grant them

- **Mistake.** Account-invitations PR A's staff `:invite` assigned any `role_ids` under
  `staff.staff.update` alone. Once invitations could activate an account, `hr_staff` could mint
  a `school_admin` login; the final review caught it.
- **Check.** Wherever a request hands roles or keys to another account, refuse (403) a
  restricted-principal role and any role holding a key outside
  `effective_permission_keys(actor)`. Test it with a narrower real role (`grant_default_role`)
  granting a wider one, plus a positive control.

### L43. Every path that ends a record ends its login

- **Mistake.** PR A ended a departing staff member's access in `:exit` only; `DELETE /staff/{id}`
  soft-deleted the row and left the login active with its roles and tokens.
- **Check.** When a record owns a login, list every route that ends the record (`:exit`,
  `:withdraw`, `DELETE`, imports) and route each through one access-ending service. Test the
  `DELETE` as well as the colon-action.

### L44. Granting a role an action key means checking the view's read key too

- **Mistake.** Parent-portal PR B's backend gave guardians and students `platform.file.create` so they could upload, but `FileViewSet` declares `create` and `confirm` under that key while its read key `platform.file.view` stays staff-only. The tests hand-granted keys to a user, so every one passed; only CI's `DefaultRoleReadKeyTests` (ADR-0031 decision 3) caught it. The first fix exempted `confirm` alone because the CI log truncated the offender list (`[1393 chars]`), hiding `create`, so CI failed a second time.
- **Check.** When a role gains an action key, read the viewset it reaches for its read key and `scope_read_exempt_actions`, and prove the path with the role's real keys (`keys_for_role`), not a hand-granted user. When a list assertion fails, read every element (the full `Diff` lines in the log) before fixing.
- **Mistake (again, library PR B).** Two circulation tests granted `library.book.return` without the keys that let the user read the loan, so `:return` and `:mark-lost` answered 404 in CI.
- **Check.** A test that expects an action to succeed grants the resource's read key as well, plus any key `get_queryset` needs to show another person's row.

### L45. A "matches X" claim must be checked against X's own predicate

- **Mistake.** The examinations dashboard's scope ruling and `examinations.md` §20 said the class teacher's exam scope was "not session-limited, matching `Marks`", and that narrowing it "would change what `Marks` returns". `Marks` joins through the student's *active enrolment* in the homeroom section (`student__enrollments__section_id`); `Exam`/`ExamSubject` join through the exam-subject's *class* (`school_class_id`) with no session — different joins, so the claim was false and last session's exams leaked to the class teacher (PR A final review).
- **Check.** Before writing "matches X" or "would change X" in a ruling, doc or docstring, open both predicates and name the join each uses; if they differ, say what each actually filters on and test the case where they diverge (here, the same class in another session).
- **Recurred in PR B.** `examinations.md` §20 said a class teacher sees a section's sittings "only through a homeroom with active enrolments in the exam's session, so last session's homeroom opens nothing", and shipped with no test of another session's allocation or homeroom; the sibling `AdmitCard` scope was not session-bound at all (PR B final review). A scope claim in a doc ships with the test of the case it rules out.

### L46. A page-number list's default ordering must be total

- **Mistake.** `ExamViewSet.ordering` was `["-starts_on", "name"]`. Names are unique only per session and an undated draft has no `starts_on`, so two such rows tie and Postgres may return them in either order on each page query — a row repeats on page 2 or never appears (PR A final review). `StableOrderingFilter` appends `pk`, but the declared default did not say so.
- **Check.** End every list's default `ordering` in a unique column (`id`), and pin it with a test of two rows that tie on every other key, paged with `page_size=1`, asserting the two pages give distinct ids. Mirror the same order in the e2e mock.

### L47. An e2e-only seed command must refuse a non-e2e tenant

- **Mistake.** `seed_e2e_examinations --tenant <slug>` would rewrite *any* tenant's default grading scale; nothing restricted it to the e2e tenants `seed_e2e_data` creates (PR A final review).
- **Check.** A command that seeds e2e data checks `--tenant` against `E2E_TENANT_SLUG`/`E2E_OTHER_TENANT_SLUG` (`core/rbac/management/commands/seed_e2e_data.py`) before touching the database, raises `CommandError` otherwise, and has a test that a non-e2e tenant is refused and left untouched.

### L48. An e2e file imports only types from `@schoolhub/types`

- **Mistake.** `e2e/tests/live/api/exams-setup.spec.ts` imported the function `isOffsetPagination` from `@schoolhub/types`. Playwright loads that package as CommonJS, so the named import threw at load, every live spec went with it, and `e2e-live` reported zero tests (PR #147). The mocked lane never loads that spec, so the PR's CI stayed green.
- **Check.** In `e2e/`, import from `@schoolhub/types` with `import type` only; check a runtime value inline (e.g. `toHaveProperty("total_pages")`). Dispatch `e2e-live` on the branch before calling a PR that touches `e2e/tests/live/` done.

### L49. A background job's write must not overwrite state a user can change mid-job

- **Mistake.** `render_admit_cards_task` read the cards, rendered each PDF, then `card.save()`d `status=issued`. A card revoked while its PDF rendered was written back to `issued` with a downloadable file, undoing the revocation (PR B final review).
- **Check.** A job that writes a row a user can also change saves with a conditional `UPDATE` (`filter(...).exclude(<user-set state>).update(...)`, acting on 0 rows) or re-reads under `select_for_update`. Test it by changing the row between the job's read and its write (patch the slow step's side effect to make the change) and assert the user's change survives.

### L50. "The student's enrolment in session X" does not filter `status=active`

- **Mistake.** The admit-card section (serializer, viewset `Prefetch`, `section_id` filter) read the student's *active* enrolment in the exam's session. Promotion turns that row `promoted`/`retained`/`graduated`, so every card of a closed session lost its section (PR B final review).
- **Check.** When the session is already pinned, match on session and `deleted_at IS NULL` only: `StudentEnrollment` is one row per (student, session). Keep `status=active` for "where is the student now". Test by promoting the student and asserting the historical read still resolves.

### L51. An action that addresses a parent by id resolves it through the record scope

- **Mistake.** `schedule-conflicts`, `:publish-schedule` and `:issue-admit-cards` looked the exam up with `get_object_or_404(Exam.objects.alive(), pk=pk)`: tenant-scoped, but not record-scoped, so an `assigned` teacher could read or act on any exam of the school by id (PR B final review).
- **Check.** Grep for `get_object_or_404(<Model>.objects.alive()` in views you touch; resolve the parent through `scope_queryset(...)` with the parent viewset's own `own_field`/`campus_field` (out of scope is a 404), and test that an unassigned caller gets a 404 while an assigned one gets through.

### L52. A check-then-write across rows locks the parent every writer shares, in the gate and in each writer

- **Mistake.** `:publish-schedule` locked the exam and read the clash list, but sitting create, update and delete never took that lock, so a sitting saved mid-publish committed unseen and the exam went to `scheduled` over a hard clash. `issue_admit_cards` read the existing cards with no lock, so two runs both saw none missing and both reported `issued = N` (PR #149 review).
- **Check.** When a gate reads child rows and decides on them, find every writer of those rows and lock the same parent (`lock_exam`, `select_for_update()` on the parent, several parents in pk order) before it writes, as well as in the gate. When the gate also reads rows of *other* parents (a clash check across exams), lock their common ancestor instead, here a per-tenant advisory lock (`core.tenancy.locks.advisory_xact_lock`), taken before any row lock on every path. A count of rows "this run added" is then just what it inserted. Test each path with `CaptureQueriesContext`: a `FOR UPDATE` on the parent's table before the first read or write of the children.
- **Mistake (again).** `POST /marks-imports` checked the lock, entry window and exam status once at upload, and `import_marks_task` read the exam-subject once at job start, so a `:lock-marks`, a closed window or a results approval while the job was queued or running went unseen and its rows kept writing marks into a final subject (PR #152 review). A job is the long form of this race: the gate a view asserts is stale by the time the task writes.
- **Check (job).** For every task that writes, grep the gates its view asserted and re-check them in the task's per-row transaction under the parents' locks (`lock_subject_for_entry`); the view's check stays only as a fail-fast. Lock every parent whose state a gate reads, not just the nearest: the exam's status was read through an unlocked join until review. Use the weakest mode that still conflicts with the invalidator (`FOR KEY SHARE` against `FOR UPDATE`, `no_key=True`), because a plain `FOR UPDATE` blocks foreign-key inserts and deadlocked against sitting writes. Test by changing the parent after the upload and before the callbacks run (`captureOnCommitCallbacks`), and mid-file by wrapping the row function.
- **Mistake (again, record scope).** Transport's vehicle writes, then its `:allocate` and stop writes, checked the caller's campus on the row read before the lock. A row moved to another campus while the request waited was still written (transport PRs #260 and #261, caught in review).
- **Check (scope).** Check record scope again on the locked row, and lock every row whose state the gate reads (the driver being allocated, not only the route). Test it by moving the row between the read and the lock and expecting 404.

### L53. A clean merge of two stacks can still break a call whose signature one side changed

- **Mistake.** Merging `feat/exams-schedule` into the portal stack (PR C) raised no conflict in `scoped_exam()`, but the other side had made `scope_queryset(permission=)` required (#148), so five exam actions would 500. Only the pre-push mypy caught it. The first fix also added `exams.exam.view` on top of the route key, which 404'd a schedule-keyed teacher (`ExamLookupScopeTests`).
- **Mistake (again, platform-admin stack, PR A).** `git merge-tree` showed every merge in the stack clean, and the stack was reported ready before CI ran on the merge commits. #190's new `test_no_tenant_returns_nobody_not_platform_users` gave a platform user a tenant role through `grant()`, which PR A's `rbac/0003` trigger rejects, so the API job failed on six PRs.
- **Check.** After merging two branches, list the shared helpers either side changed (`git diff <base>...<other> -- core/`) and grep every new caller from the other side. When fixing such a caller, keep the behaviour that side's tests pin (here, the route key's own scope). A clean merge is not a ready PR: report it only once CI is green on the merge commit, and check the other side's new tests against your side's new constraints and triggers.

### L54. A query parameter named `format` belongs to DRF unless the override is off

- **Mistake.** Receipt and voucher downloads took `?format=pdf|thermal` (fees-finance §16), but DRF's `URL_FORMAT_OVERRIDE` read `format` as a renderer choice and 404'd before the view ran. Backend tests never sent the parameter, and the dashboard's Jest mocks did, so only parent-portal PR B's live voucher download caught it. Fixed by setting `URL_FORMAT_OVERRIDE = None` (the API renders JSON only).
- **Check.** A backend test for any endpoint the spec gives query parameters sends those exact parameters; a mocked client call is not evidence the server accepts them.

### L55. Every registered key has a view that reads it, and every read has a key of its own

- **Mistake.** The marks reads (`GET /marks`, progress) had no view key and fell back to `exams.marks.create`, so `principal`, `vice_principal` and `school_admin`, who review marks, could not open them; `exams.marks.view` was added in examinations dashboard PR C. Meanwhile `exams.marks.update` is registered for `teacher` and `exam_staff` but no view reads it (`bulk_entry` checks `.create` for updates too), while `examinations.md` §20 said every registered key "has an endpoint behind it" (audit suggestion, `2026-09-module-audit-findings.md`).
- **Mistake (again, examinations dashboard PR D).** The Results tab (`exams.result.view`) opened a detail sheet that read `GET /marks` (`exams.marks.view`) for every viewer, so a Results viewer without the marks key got a 403 card with a Try again that could never succeed. The sheet now reads marks only for a holder of the key.
- **Mistake (again, examinations dashboard PR D, Reports).** The Reports section (`exams.result.view`, which every staff role holds) filled its exam picker from `GET /exams` (`exams.exam.view`, which only the exam roles hold), so an accountant or school owner opened the tab, saw "The exams couldn't be loaded." and could run none of the five per-exam reports. The screen now offers the per-exam kinds only to a holder of `exams.exam.view`, makes no `/exams` read otherwise, and says why; a screen test signs in with `exams.result.view` alone.
- **Mistake (again, examinations dashboard PR D final review).** The Results and Report cards tabs' section filter read `GET /exam-schedules` (`exams.schedule.view`) through `useExamSectionOptions` for every viewer of the tab's own key, and the seeded `e2e-principal` lacked the schedule key, so the live approver's filter read was a 403 nobody asserted; the mocked principal held keys the seed did not (`exams.result.export`). The hook now reads the sittings only for a holder of `exams.schedule.view` and the filter hides otherwise, the seed grants it, and the mocked principal holds exactly the seed's keys.
- **Mistake (again, website CMS PR H).** Settings, Navigation and SEO were offered on their update keys, but their reads need `website.page.view`, so a custom role with only an update key opened a screen that answered 403. `WebsiteReadGate` now mounts them only with the read key and explains otherwise (`5f736da1`).
- **Check.** For each key you register, grep `required_permission`, `required_permission_map` and `has_permission_key` for it; a key nothing reads is wired up or dropped, never documented as live. For each read action, confirm its key is a `.view` key the reading roles hold, not a write key it borrowed. On the client, a screen gated on one key that reads an endpoint behind another checks the second key before reading, and its tests sign in with the screen's key alone (a mock that serves every read whatever the keys hides the gap).

### L56. A read scope and the write gate on the same rows are one predicate, with an agreement test

- **Mistake.** `Marks.filter_assigned_to_user` (what a teacher reads) matched a homeroom with no session, and the campus read was the `scope_campus_field = "student__campus_id"` fallback (the student's own campus), while marks entry gated on the allocation in the exam's session and the section's campus. A teacher read last session's marks they could not write, and a campus reader saw a visiting student's mark by the wrong campus (examinations dashboard PR C, Task 8). The read hooks (`filter_by_campus`, `filter_assigned_to_user`) now mirror `may_enter_marks`' rule as joins rather than calling it, and `PredicateAgreementTests` pins their agreement.
- **Check.** When a resource has a record-scope read and a separate write gate, build both from one helper, and add a test that asserts they agree on the cases where two joins could differ (another session, a student whose campus differs from their section's), as `PredicateAgreementTests` does. A progress list or grid narrowed "to what you may enter" calls the write predicate itself.

### L57. A segregation-of-duties rule reads a stamp every run rewrites

- **Mistake.** `assert_approver_is_not_the_processor` compared the approver with `results.created_by`, which only the *first* processing run writes (`processing.write` updates rows in place afterwards). After a send-back and a re-process by someone else, the original processor was refused and the new one could approve their own figures (examinations dashboard plan, Review Focus 2; fixed in PR D with `results.processed_by`).
- **Mistake (again, examinations dashboard PR D).** `processing.write` re-stamped only the rows it recomputed, so a pending row of a student withdrawn since kept the earlier processor and the gate refused both the old and the new one. A run now stamps every pending row of the exam in one `UPDATE`.
- **Check.** For each "the X may not also be the Y" rule, find every code path that can make someone the X again (re-process, regenerate, re-submit) and confirm the column the rule reads is written on each of them, not only on insert, and on every row the rule reads, not only the rows the run touched. Test the sequence: A acts, the row is sent back, B acts again; B is refused and A is allowed.

### L58. A bulk status reset needs a re-advance that covers the same rows

- **Mistake.** `send_results_back` moved every unpublished result of the exam to `processing`, but the next `processing.write` advanced only the rows it recomputed (the active roll) to `pending_approval`. A student withdrawn between the send-back and the re-process kept a `processing` row, and `approve_exam_results`, which approves only pending rows, moved the exam to `approved` around it: the row was never approved or published, silently (examinations PR #154). The run now moves every `processing` row of the exam to pending, and approval refuses while one is left.
- **Check.** For every bulk status reset, name the step that re-advances those rows and confirm its filter covers the same row set, not a subset recomputed from today's data (an active roll, a current enrolment). Where it cannot, make the next gate refuse leftovers instead of acting on the rows it finds. Test it: reset, change the population, re-advance, then assert no row is left in the reset state.

### L59. A write whose required field is picked from a list the writer may not read

- **Mistake.** `school_admin` holds `fees.fee-structure.create|update` but not `fees.ledger.view`, so it could open New fee head and never save it: the required income-account picker reads `GET /ledger-accounts`, which needs the ledger key, and the list came back a 403 (fees dashboard PR A review). The form was gated on the write key alone.
- **Check.** For every required picker in a form, the form's gating key set includes the picker's read key, so the control is hidden (or the form not offered) for a role that holds the write key but not the read key. Add a Jest case for that role: it holds the write key and lacks the read key, and sees no New or Edit button. A picker that is optional may hide itself instead (L55).

### L60. A date filter sent as a naive day is a UTC day on the server

- **Mistake.** The Payments tab's paid-on range sent `2026-10-01T00:00:00` and `2026-10-31T23:59:59` to `paid_at__gte` and `__lte`. The server reads a naive date-time in UTC, so a school at UTC+5 lost its first five hours of 1 October to the previous day, and the inclusive upper bound dropped the last second. (`payments-helper.ts`, the fees dashboard PR C.)
- **Mistake (again, website CMS PR H).** The contact inbox sent its "to" day as 23:59:59.999 local to `created_at__lte` instead of the next midnight to `__lt`; the API gained `created_at__lt` and the inbox now uses `nextLocalDayToIso` (`6ca2dbb3`).
- **Check.** Every date-range filter on a datetime column sends offset-aware bounds (`new Date(y, m, d).toISOString()` or the tenant's zone) with an exclusive upper bound (the next day's start, `__lt`). Its helper test asserts the exact instants in the zone `jest.global-setup.ts` sets (America/New_York); assigning `process.env.TZ` inside a test does not move the zone.

### L61. A test's own stub must not run after the helper that overwrites it

- **Mistake.** Three things passed review and failed only in CI: the payments tests set `listPayments.mockResolvedValue(...)` and then called a render helper that ran `stubFeesServices()`, resetting the list to empty; the over-limit refund hint was a `FormDescription`, which hides itself while its field has an error (the only time the hint shows); and the live seed's session starts 30 days ago, so a monthly `due_day` of 10 gave an invoice a due date before its issue date on any day after the 10th. (PR C CI, `payments-list.test.tsx`, `request-refund-dialog.tsx`, `invoicing.build_draft`.)
- **Check.** Reset shared mocks in `beforeEach`, never in a render helper a test calls after its own stubs. A message shown because a field failed is not a `FormDescription`. Run seeds and date maths against every day of the month, not today's date: a staff history test marked the 1st to the 3rd of the current month and failed on the 1st and 2nd of every month.

### L62. Segregation of duties checks the person who made the record ready, not only its creator

- **Mistake.** The expense approval rule compared the approver only with `created_by`, and `submit_expense` recorded nobody. An accountant could edit a colleague's draft, submit it, and approve it, as the creator never touched it (fees dashboard PR D review; `services.decide_expense`).
- **Check.** For every maker-checker rule, list each actor who changes the record on its way to the gate (create, edit, submit) and make sure each one is stored and barred from deciding it. Test it: one person edits and submits another's draft, that person's approval is a 422, and a third person's approval succeeds.

### L63. A view tested only through force_login can hide a JWT-only failure

- **Mistake.** `FinanceReportView` and `StudentLedgerView` were bare `APIView`s, so under a bearer token nothing bound `request.tenant` and the module gate refused every real client. Their Django tests passed because `authenticate()` also calls `force_login`, whose session lets `TenantMiddleware` bind the tenant first; only the live lane saw it (fees dashboard PR E, `9a4530c8`). Once the tenant bound, a foreign student's statement became an empty 200 instead of a 404.
- **Check.** Every new `APIView` or `ViewSet` has at least one test that sends a bearer token and no session (`APIClient().credentials(HTTP_AUTHORIZATION=...)`, no `force_login`; see `fees_finance/tests/test_reports.py`'s `jwt_only_client`). A path id is resolved through the tenant- and record-scoped queryset before the view builds anything from it, and that test asserts a foreign id is a 404.

### L64. A fake whose state lives in process memory cannot be driven by the live lane

- **Mistake.** The online-payments fake provider (`core/integrations/payments/fake.py`) kept its
  transactions in memory, filled by tests with `add_transaction`. The callback re-fetches from
  it, so the planned live spec (`e2e/tests/live/api/online-payments.spec.ts`) could sign a
  callback but never get it confirmed: nothing outside the API process can fill that store.
- **Check.** Before planning a live spec against a fake, trace how the spec puts the fake into
  the state the assertion needs, across the process boundary. If it cannot, give the fake a
  dev-only behaviour behind a setting that tests leave off (`PAYMENT_FAKE_SETTLES_ON_INITIATE`).

### L65. A new required production setting is supplied to every CI job that loads prod settings

- **Mistake.** Online payments made `prod.py` read `INTEGRATIONS_ENCRYPTION_KEYS` with no default,
  so production fails closed at boot. The `security` job in `.github/workflows/api.yml` runs
  `manage.py check --deploy` under `config.settings.prod` and did not set it, so it would have
  failed with `ImproperlyConfigured` on the PR (fee online payments review).
- **Check.** When a setting in `prod.py` reads `env(...)` with no default, grep
  `.github/workflows/` and `apps/api/Dockerfile` for `config.settings.prod` and supply the variable
  in each such step: a throwaway value generated at runtime for a secret (never a committed one),
  a placeholder for a non-secret. Keep production failing closed; never add a default to get green.

### L66. A queryset on a tenant-scoped manager is built inside the tenant binding, not before it

- **Mistake.** `reconcile_gateway_day` runs with no tenant bound and built
  `Payment.objects.alive().filter(...)` once, before its `tenant_atomic` blocks. The tenant
  manager filters on the tenant bound *when the queryset is built*, so it was `.none()`: a
  confirmed payment the provider lacked never raised `missing_at_gateway`, and every re-run
  counted the day's payments as changed (fee online payments CI).
- **Check.** In code that opens its own `tenant_atomic` per unit of work, build each
  `Model.objects` queryset inside the block that runs it (a small function is fine); never hoist
  one above the binding. Test it by calling the function with no tenant bound, as the sweep does.

### L67. An error response from a `non_atomic_requests` view breaks the `TestCase` transaction

- **Mistake.** `:initiate-payment` and the payment callback opt out of `ATOMIC_REQUESTS`. On a
  4xx/5xx, DRF's `set_rollback` marks the open atomic block for rollback; under `TestCase` that
  is the test's own transaction, so every later query failed with `TransactionManagementError`
  (chained to a stale, unrelated `IntegrityError`). Production has no open block there.
- **Check.** A test of a `non_atomic_requests` route that queries after an error response
  calls `rollback_as_in_production(self)` from `core/api/tests/rollback.py` in `setUp` (it skips
  `TestCase`'s own blocks, as `atomic(durable=True)` does), or uses `TransactionTestCase`. Read a
  `TransactionManagementError`'s chained cause as possibly stale: `rollback_exc` is never reset.
- **Recurred (platform-admin PR B, Task 5).** The billing webhook
  (`POST /platform/billing-events/{provider}`) is `non_atomic_requests`, and its 503 test read the
  subscription after the error response; CI failed with `TransactionManagementError`. Its tests
  now call `rollback_as_in_production(self)` in `setUp`. The same run showed a second trap: a
  plain `APIException` with a 401 status renders as `unauthenticated`, because the envelope keeps
  a custom code only for a `CodedAPIException` (or `DomainRuleViolation`) subclass.

### L68. A `non_atomic_requests` route binds its tenant per transaction

- **Mistake.** The AI gateway plan made `FinanceReportSummaryView` `non_atomic_requests` so the provider call holds no transaction, but the tenant binding is a `SET LOCAL`: with no transaction around `initial()`, the role and flag reads ran unbound (caught in Task 1's report, before Task 2 built the view). `TestCase` hid it: its test-wide transaction keeps the binding alive, and `force_login` gives the middleware a session production lacks.
- **Check.** On a `non_atomic_requests` view, wrap `initial()` in `transaction.atomic()` and every database read in `tenant_atomic`, then call the long external step with nothing open (`FinanceReportSummaryView` is the pattern). Prove it with a `TransactionTestCase` that authenticates by token only (`test_report_summary_commit.py`). Its error-path `TestCase` tests need production's rollback: L67.
- **Mistake (again, website CMS A3).** The `ensure_default_site` race test ran each thread's call under `tenant_context` with `transaction.atomic()` opened inside it. In a `TransactionTestCase` thread nothing is open, so the `SET LOCAL` ran in autocommit and unwound at once; the call then ran unbound. `TestCase` would have hidden it again.
- **Check (tests).** In a `TransactionTestCase`, and in every thread a test starts, bind with `tenant_atomic(tenant.id)`, never a bare `tenant_context`: it opens the transaction first and binds inside it (`website_cms/tests/test_default_site.py`, `core/rbac/tests/test_concurrency.py`). **Again (library PR C):** two race test classes called factories (`enable_feature`, `make_loan`) in `setUp` and helpers with nothing open. The factories bind with `tenant_context`, so every call to one, helpers included, goes inside `tenant_atomic`.

### L69. Hand `scope_queryset` a QuerySet, never a Manager

- **Mistake.** `_ledger_report_queryset` passed `LedgerEntry.objects` to `scope_queryset`, which returns its input unchanged for an `all` scope. The finance summary ANDs two of these, so every `all`-scoped caller of the `income-vs-expense` and `trial-balance` summaries got a `TypeError` (500): `&` is not defined on a Manager (PR #167 CI, the cross-tenant test).
- **Check.** Pass `Model.objects.all()` (or a filtered queryset) to `scope_queryset`, and test every combinator (`&`, `|`, `.union`) applied to its result with an `all`-scoped caller, not only a narrowed one.

### L70. Restore a global stub only after the component that uses it has unmounted

- **Mistake.** The profile logo test restored the `URL.createObjectURL`/`revokeObjectURL` stubs at its end, while the form was still mounted. RTL's cleanup unmounts after the test, the logo field revoked its preview URL as it unmounted, and jsdom had no `revokeObjectURL` left to call. It passed locally and failed in CI (PR #183, fixed in `01c2fd11`).
- **Check.** Use `stubObjectUrls` from `src/test-utils.tsx`, whose restore now unmounts every rendered tree first. For any other global a component touches on unmount (timers, `matchMedia`, `ResizeObserver`), call RTL's `cleanup()` (or the render's `unmount()`) before you restore it. A `describe`-level `afterEach` is no fix: it runs before RTL's root-level cleanup.

### L71. Local state that outranks a form value resets when that value moves

- **Mistake.** `PhotoUploadField` showed its picked-file preview ahead of the form's `logo_file_id`, and only a new pick or an unmount cleared it. The staff and student dialogs remount on every open; the school profile form never does, so Remove logo left the removed logo on screen (PR #183 final review).
- **Check.** For a component's own state that shadows a form value, record which value it was made for and drop it once the form's value differs (adjust state during render, not an effect). Test it on a host that stays mounted: change the value from outside the component, then assert the shadow is gone.

### L72. A form sends a value it coerced on load only when the user changed it

- **Mistake.** The school profile mapped a stored locale with no picker option (`ar`, `en-GB`) to `en` and sent `locale` on every save, so a rename silently rewrote the tenant's locale (PR #183 final review).
- **Mistake (again, certificates PR F).** `buildSettingsUpdate` compared the form with the live query data. After a refetch, a field nobody touched looked changed, and the save wrote the old value over a colleague's. Compare with the values the form was filled from, and let a refetch fill the untouched fields (`reset(values, { keepDirtyValues: true })`).
- **Check.** When a `…ToFormValues` helper substitutes a default for a value the form can't show, the body builder compares against that same mapping and leaves the field out when it is unchanged, as `buildSchoolProfileBody` does for `locale` and `logo_file_id`. Test it with a stored value the form can't represent.

### L73. Compare a replayed response by its body, not its envelope

- **Mistake.** `test_provision_replays_under_same_key` compared the whole JSON of the first and the replayed `:provision` response. The renderer stamps each response's own `meta.request_id`, so the two never match and CI failed (`6f639fb8`, platform-admin PR A).
- **Check.** An idempotent-replay test compares `response.json()["data"]` (and any `meta` field the replay stores, such as `meta.message`), never the whole envelope; `request_id` is per request by design.

### L74. A guard on one write covers every write that makes the same change

- **Mistake.** Platform-admin PR B Task 5 registered attendance's `module.timetable` disable guard on the flag-override writes only, and closed the deferred-work item. A plan change, a paid sign-up and a trial onto a plan without the module switched it off for the same school, unguarded (`e6061eb8`).
- **Mistake (again).** PR C Task 6 asked `limit_below_usage` on a plan's limits and a school's `limits_override`, but not on `:change-plan` (fixed in `342dba65`), nor on a paid sign-up (`subscribe`, through `:activate`), which gives a school with no plan its first limits. That made four writes that lower a school's effective limits, not three; the fourth was caught in PR C's final review.
- **Check.** Before closing a rule, list every write that reaches the same end state (here: anything that changes how a flag resolves for a school: overrides, plans, defaults) and either guard each or name the unguarded ones in `docs/deferred-work.md`.

### L75. A throttle keyed on a public value counts only verified requests

- **Mistake.** The billing webhook's provider-wide throttle was a `throttle_classes` entry keyed on the public `{provider}` path segment, so unsigned posts from many addresses could use it up and get the real provider's events refused (platform-admin PR B Task 5). The precedent it copied is safe only because its key holds a secret token.
- **Check.** On an unauthenticated endpoint, a bucket whose key an attacker can name is consumed after verification (`allow_request` by hand), and failures count in a separate per-IP bucket checked first.

### L76. A new envelope key may already exist: grep before you define it

- **Mistake.** Platform-admin PR C Task 7 added `meta.warnings` to the renderer and typed it in `ApiMeta` as if new. Academics' teacher allocations already sent `meta.warnings` with another entry shape: the narrowed type failed the dashboard typecheck at pre-push, and the renderer would have overwritten that view's list.
- **Check.** Before adding a key to the envelope, `meta`, or a shared type, `grep -rn "<key>" apps/api apps/dashboard/src packages/*/src`. Merge with what a view already sets, never replace it, and keep the shared type no narrower than every producer.

### L77. Wait for the RED run before pushing the implementation

- **Mistake.** Platform-admin PR C Task 8 pushed its implementation (`58ff793c`) while the RED commit's api run was still testing. Each workflow's `concurrency` group is `ci-${{ github.ref }}` with `cancel-in-progress: true`, so the RED `test` job was cancelled and left no failure to cite (run 45171828463).
- **Check.** After pushing failing tests, `gh run watch <id>` on the `api` (or `frontend`) run until its `test` job has a conclusion, and record that run id, before the next push to the branch.

### L78. A new error code goes in three places in one commit

- **Mistake.** Platform-admin PR C added error codes the server emits (`limit_below_usage`, then `quota_exceeded`) and missed a place each time: `quota_exceeded` was emitted for a task before `packages/types/src/api.ts` listed it (`3e07f908`), and the contract test's mirror must be kept in step by hand.
- **Check.** When a `CodedAPIException` gets a new `default_code`, add it in the same commit to `API_ERROR_CODES` in `packages/types/src/api.ts` (with a comment naming the status and `meta`), to the mirror list in `apps/api/tests/test_api_contract.py`, and to the emitted-exception imports in that same test (beside `LimitBelowUsage`), so the test sees the code the server raises.

### L79. A RED across packages proves only the packages Turbo reached

- **Mistake.** Platform-admin PR D's RED commit (`0d4c23be`) failed tests in two packages. Turbo stops the task graph at the first failing task, so frontend run 45329263477 reported only `@schoolhub/api-client`'s failure; the dashboard suite started and never reported, and its five RED tests had no evidence until a second push made api-client green (run 45330441484).
- **Check.** In the RED run's `Test (coverage)` log, find a `Tests:` summary for every package the commit touches. If one is missing, the RED is unproven there: push the earlier package's fix alone, wait for the run, and cite the run that shows each package's failures.

### L80. A pipeline hides a hook's rejection, and `git commit` takes every staged path

- **Mistake.** Platform-admin PR D ran `git commit --amend ... | tail`; cspell rejected the amend, but the pipeline's status was `tail`'s, so the push went ahead with the unfixed commit. Later a plain `git commit` swept two renames `git mv` had staged into an unrelated commit, without their importers (caught by `git show --stat` before the push).
- **Check.** Commit with `git commit -- <paths>` and test the exit status on its own (no pipe, or `${pipestatus[1]}` in zsh). Before every push, `git show --stat` each new commit and confirm it holds only the files it names.

### L81. An Idempotency-Key covers one attempt: a failed attempt needs a new key

- **Mistake.** Platform-admin PR D's export panel (`tenant-export-panel.tsx`) kept one key for the dialog's life. `:export` runs under `run_idempotent`, which replays a key's first 202, so after the job failed, "Export first" got the failed job back and the operator was stuck until they reopened Delete (review, Important 1).
- **Check.** For any `Idempotency-Key` held across clicks, ask what the server replays for it. Mint a new key once the attempt it covered has ended, in success or in a failed job, and pin it with a test that the retry's key differs.
- **Again.** The library desk kept an unanswered issue's key through the return of that same copy, so issuing it again replayed the first "Issued" with no open loan (PR #262, review). Another action on the page can end the attempt too: drop the key there as well.
- **Mistake (the reverse, certificates PR H).** The duplicate dialog kept its key in its own state, so closing it after a lost answer and opening it again sent a new key, and a second numbered duplicate could be issued. A test had pinned that. A lost answer (`ApiError.isTransient`, or no `ApiError`) has not ended the attempt, nor has a 401 or 403, which comes before the key is read: keep the key above the dialog until a success or a real refusal (`use-duplicate-keys.ts`).

### L82. A redirect target is safe only if the value you return resolves to your own origin

- **Mistake.** PR D carried the login's `next?.startsWith("/")` check into the MFA step. `//evil.example` and `/\evil.example` both pass it, and a browser reads them as another host, so a phishing `next` survived password and TOTP (review, Important 2).
- **Recurred.** The first `safeNextPath` checked the origin of the parsed input, then returned the normalised path. Dot segments (`/..//evil.example`, `/%2e%2e//evil.example`, `/x/../\evil.example`) keep the sentinel origin yet normalise to `//evil.example`, a 307 off-site from the proxy (final review, Critical).
- **Check.** Pass every redirect target through `safeNextPath` (`apps/dashboard/src/lib/safe-next-path.ts`) and never hand-write a `startsWith("/")` check. When writing such a check, validate the value you return, not the value you parsed: here, the returned path must not start with `//`, and the tests carry each dot-segment form.

### L83. A guard that the first failure clears does not cover the failures after it

- **Mistake.** Platform-admin PR E (Task 11): the "never refresh an impersonated tab" flag was cleared by the first 401's handler. `ApiClient` shares one refresh only among 401s inside one microtask, so a later 401 found no flag and no token and called the real refresh (change review of `232eb61a`; fixed in `a23fb2b3`).
- **Check.** For a guard on a failure path, ask what the second, third and still-in-flight failure see after the first one's cleanup. Clear the guard only on the event that makes it untrue (here a normal sign-in), and test a second call after the first handler ran.

### L84. A lookup of who holds a key on the RBAC tables filters by tenant itself

- **Mistake.** `notify_leave_submitted` (`apps/attendance/notifications.py`) resolved approvers with `RolePermission`/`UserRole` and no tenant filter, and `notify_results_pending_approval` (`apps/examinations/tasks.py`) iterated `User.objects.filter(is_active=True)`. `users`, `roles` and `user_roles` have no RLS and default roles are shared, so a leave request or a pending result in one school emailed the approvers of every school, with the first school's student details (PR #190).
- **Check.** Resolve "who in this school holds key X" with `core.rbac.permissions.holders_of_permission(key, tenant_id=...)`, never a hand-built `UserRole`/`RolePermission`/`User` query. Any other query on those tables that returns users filters `tenant_id` explicitly, and its test puts a holder of the same key in a second tenant and asserts they are left out.

### L85. A finished import dialog has two buttons named "Close"

- **Mistake.** The live onboarding journey closed `BulkImportDialog` with `getByRole("button", { name: "Close" })` after the job finished. The footer button and the corner X are both named "Close" then, so Playwright's strict mode failed the run that only the live lane exercises (e2e-live run 45129296839, fixed in `23ad56cd`, PR H #194).
- **Check.** To close a dialog that may show both a footer "Close" and the corner X, press Escape and assert the dialog is hidden. Do not name a "Close" button inside it.

### L86. Canonicalise an id when it is written, if anything later compares or text-matches it

- **Mistake.** Website navigation stored a page target as sent, so an uppercase id never equalled `str(page.id)` and the page-in-use guard let a linked page be archived (A4 review). PR A then stored section image ids as sent: the visibility pre-filter text-matches canonical ids, so an uppercase or `urn:` spelling left a published image private, and the public-file route's `<uuid:>` converter rejects uppercase (PR A change review).
- **Check.** For every id kept inside a JSON or text column, find each reader that compares it (`==`, `in`, a SQL text match, a URL converter) and rewrite the value as `str(UUID(value))` in the one validation path every write passes through. Test it with an uppercase and an unhyphenated spelling, and assert the stored value and the reader's outcome (the guard refuses, the file goes public).

### L87. A reference provider narrows to the candidate ids; it never scans every published row

- **Mistake.** The first `page_section_files` provider loaded and schema-walked every visible section of every published page on each `sync_file_visibility` call, whichever file was asked about, so one image change cost a walk of the whole site (website CMS A2 review, `6b65e241`).
- **Check.** A provider for `core.files.visibility` (or any "who still references X" lookup) filters its query on the ids it was handed (`id__in`, or a text pre-filter that is a superset, then an exact confirm) and returns early on an empty set. Test that a row not mentioning a candidate is neither loaded nor walked (`website_cms/tests/test_validation.py`, `SyncVisibilityTests`).

### L88. A view that pins `authentication_classes` misses what the default later checks

- **Mistake.** Website CMS PR A's staff views set `authentication_classes = [JWTAuthentication]`, equal to the default at the time. Main then made the default `ImpersonationAwareJWTAuthentication` (ADR-0037), so on those views an ended impersonation token still authenticated; only drf-spectacular's duplicate `jwtAuth` warning showed it, at the merge.
- **Check.** A staff view keeps the default `authentication_classes`. Set it only to replace authentication (`[]` for a signed webhook, `MachineTokenAuthentication` for a machine client), and `grep -rn "authentication_classes" apps/api/apps` after merging main.

### L89. Overriding a `TenantScopedViewSetMixin` hook must call `super()`, and be tested for what the mixin writes

- **Mistake.** The staff `perform_update` override handled the website photo sync and skipped the mixin's own `perform_update`, so a `PATCH` stopped stamping `updated_by` and writing its audit row (website CMS PR B change review, fixed in `c2b3b954`). Nothing failed: the response was a normal 200.
- **Check.** An override of `perform_create`, `perform_update` or `perform_destroy` calls `super()` (or reproduces the stamp and audit call on purpose, with a comment). Its test asserts `updated_by` equals the caller and that an `AuditLog` row exists for the record (`staff/tests/test_website.py`, `StaffWriteTests`).

### L90. A user-supplied value bound for a bounded column, a parser that can raise or a header is validated in the service, as a 422

- **Mistake.** Three times in website CMS PR B a value reached something that could not take it: a gallery embed URL over the `varchar(500)` column and one that made `urlsplit` raise (B1, a 500), page rules held only in a serializer so a second caller skipped them (B2), and a contact subject of 200 characters that overflowed `Notification.title` once the notice prefix was added, so the notify task died and nobody was told (change review).
- **Check.** For every field a caller supplies, name where it ends up (a `max_length` column, `urlsplit`/`UUID`/`json` parsing, an email subject or other header, a title with a prefix) and enforce that limit in the service as a field-keyed `DomainRuleViolation`, so no caller can bypass it. Where text is derived (prefix, truncation), compute the budget from one constant and test the maximum-length input end to end. A format string counts too: limit its widths before rendering it, because `{seq:0999999999d}` is 17 characters long and renders a billion (certificates PR A).

### L91. Every value Terraform passes to an app is checked against the file that reads it

- **Mistake.** The website launch infrastructure named settings modules (`config.settings.production`, `.staging`) that never existed, gave the renderer `NEXT_PUBLIC_API_BASE_URL`, which it never reads, routed port 3001 to an image listening on 3000, and probed `/api/health` routes neither frontend had. The API's `/healthz` could never pass behind the ALB under `prod.py` (the probe's IP Host got `DisallowedHost` or the SSL redirect), and a `NEXT_PUBLIC_` value read by server code would have been frozen into the promoted image at build.
- **Check.** For every environment variable, port, settings module and health path Terraform passes to an app, open the file that reads or serves it. A health path must pass under the production middleware with an IP `Host` and no `X-Forwarded-Proto`. No per-environment value may be a `NEXT_PUBLIC_*`, which `next build` inlines into server bundles too.

### L92. An edit form keeps only reference ids that still resolve, and resends them only when changed

- **Mistake.** The announcement and notice forms prefilled a saved class audience and sent `audience_filter` on every `PATCH`. A class deactivated since then is not in the picker's active list, and the server answers an id it cannot find with `404` (G5), so a title fix failed with an error the author could not clear (PR #210 review).
- **Check.** When an edit form prefills ids that point at other records (classes, sections, campuses), compare them with the list the picker loads: show how many no longer resolve, drop them on any change, and send the field only when the user changed it (L72). Test it with a saved id missing from the mocked list: an unrelated edit's body omits the field, and a changed one carries only live ids.
- **Again.** The admissions campaign form (PR #221) sent its whole body on every edit, so a campaign holding a deactivated target class refused even a seats-only change (422). For a form with many such fields, build the PATCH from `formState.dirtyFields` (read it during render: it is a proxy) and keep each saved id that no longer resolves visible, ticked, so it can be unticked (`buildCampaignUpdateInput`, `campaign-target-fields.tsx`).
- **Again.** The draft certificate form sent every value back, so saving one field put back the old text of another that a colleague had changed (certificates PR G). A test had pinned it.

### L93. The shared test wrapper mounts every context the shell does

- **Mistake.** The My notifications page test rendered `app/(app)/communication/preferences/page.tsx` through `renderWithProviders`, assuming the shell `Container`'s `usePreference` worked without a provider. It throws outside `<PreferencesProvider>`, which only the app shell mounts; CI's Jest job caught it (PR #211).
- **Mistake (again, certificates PR G).** `DocumentsScreen` renders `Container` itself, so rendering the feature component did not help: 90 tests in 6 suites failed on the missing provider, and one CI run told us nothing else.
- **Check.** The render helpers in `apps/dashboard/src/test-utils.tsx` now mount `PreferencesProvider` with the defaults, so a new test needs no mock of `Container`. When a screen first uses a context the shell mounts, read what its hook does without a provider, and add the provider to `TestProviders` there, never per test file.

### L94. A provider's error text carries PII: mask it before storing

- **Mistake.** `deliver_notifications` stored `str(exc)` from the email provider in `delivery_logs.error_message`. Providers quote the recipient ("550 mailbox full for parent@example.test"), so the full address reached the delivery dashboard, beside a `recipient_address` that was masked (PR #211 review).
- **Check.** Before storing or showing any third-party error text, replace every PII value the call was given (address, phone, name) with its masked form, and keep the exception's class name for triage. Test it with an adapter that raises an error containing the value.

### L95. A singleton service's deployment percentages are code, not a comment

- **Mistake.** `infra/terraform/modules/ecs-service/main.tf` said celery-beat deploys "stop-then-start instead of rolling", but `aws_ecs_service.this` set `deployment_maximum_percent = 200` and `deployment_minimum_healthy_percent = 100` for every service; the beat-only `deployment_controller { type = "ECS" }` changes neither. Every beat deploy would briefly run two schedulers and double-fire periodic tasks. Found while planning the deploy pipeline; fixed in `c55eb29f` and pinned by `ecs_service.tftest.hcl`'s `beat_never_overlaps`.
- **Check.** For a service that must never run twice, read `deployment_maximum_percent` ≤ 100 (and `deployment_minimum_healthy_percent = 0`) in the module code, not in its comment, and confirm a test asserts it.

### L120. A test that stubs object URLs unmounts before it restores them

- **Mistake.** The SEO share-image test called `restoreUrls()` while the form was still mounted, so `ImageFileField`'s unmount cleanup called a `URL.revokeObjectURL` jsdom does not have, and the suite failed after its last assertion (website CMS PR H, fixed in `f73081a6`).
- **Check.** In a test that calls `stubObjectUrls`, unmount first (`cleanup()` or the render's `unmount()`), then restore; or restore in an `afterEach` that runs after RTL's own cleanup.

### L121. A dashboard test that renders the shell toolbar mocks `next/navigation`

- **Mistake.** The settings, navigation, domains and read-gate suites rendered screens whose heading is `ToolbarHeading`, which reads `usePathname()`. Without a mock it is null outside the app router, and `use-menu`'s `pathname.startsWith` threw in every test (website CMS PR H, fixed in `26d6a9c5`).
- **Check.** A suite rendering a screen with `Toolbar`/`ToolbarHeading` has `jest.mock("next/navigation", … createNavigationMock())` and `setUrl(<the screen's path>)` in `beforeEach`, as the news and students suites do.

### L122. A new `Services` domain is added to the services index test's key list

- **Mistake.** Registering `Services.customDomains` failed `services/__tests__/index.test.ts`, whose sorted list of domains is exact (website CMS PR H, fixed in `e88a0f8b`).
- **Check.** In the commit that registers a domain in `services/index.ts`, add its key to that list and a `typeof … === "function"` line for one of its actions.

### L123. A theme-schema fixture mirrors a shipped theme: a required text has `minLength: 1`

- **Mistake.** A settings test's second theme marked `motto` required with no `minLength`. JSON Schema `required` only demands the key, so `""` is valid on the server and, by design, in `schema-zod.ts`; the test expected "This field is required." that the form could never show (website CMS PR H, fixed in `00cf82b6`).
- **Check.** A fixture schema copies the keywords of the shipped `themes/default.json` property it stands for; a required text gets `minLength: 1`. Before asserting a client refusal, find the server rule that makes the value invalid.

### L124. `get_throttles` that replaces a bucket returns a new list

- **Mistake.** The preview reads were meant to spend their own `public_preview` bucket instead of the per-host machine quota, but appending to `super().get_throttles()` still spent the machine quota too: DRF calls `allow_request` on every throttle in the list (website CMS PR E review, fixed in `22539083`).
- **Check.** To replace a bucket, return a list without it (`[PreviewThrottle()]`); to add one, append. Test that a request in the replacing branch leaves the other bucket's cache count unchanged.

### L125. A multi-tenant renderer never uses Next Draft Mode for preview

- **Mistake.** `/api/preview` enabled Draft Mode, whose `__prerender_bypass` cookie is one value for the whole build. Copied to any school's host, it switched every read to uncached renders there and drained that host's machine quota; it cannot be scoped to a tenant (website CMS PR E, fixed in `c2b2835a`). Security-relevant.
- **Check.** Preview state in the renderer is an app-owned, host-only, httpOnly cookie carrying a token the API verifies for one school, sent only on the reads that need it. Grep `draftMode(` in `apps/website`: it must not appear.

### L126. A throttle keys on `client_ip`, never DRF's `get_ident`

- **Mistake.** The public form throttle used DRF's `get_ident`, which trusts `X-Forwarded-For` unless `NUM_PROXIES` is set, so a client could rotate the header to escape its limit (website CMS PR C, fixed in `07446368`).
- **Check.** Every throttle and stored IP reads `core.api.client_ip.client_ip`. A throttle test sends two requests with different `X-Forwarded-For` values from one address and expects the second refused, with `NUM_PROXIES` unset and set.

### L127. A test reads a tenant row back inside `tenant_context`

- **Mistake.** Admissions campaign tests called `refresh_from_db()` after a request, outside any tenant context. The tenant-scoped manager fails closed with no tenant bound, so the read raised `DoesNotExist` (admissions PR B, B2, fixed in `c0e4934c`; caught again before push in `8b116659`).
- **Check.** Every ORM read or write in a test body after the request, `refresh_from_db()` included, goes inside `with tenant_context(<the row's tenant>.id):`. For a cross-tenant "untouched" check, that is the other tenant's id.

### L128. A RED push includes the new package's `__init__.py`

- **Mistake.** Admissions B3 pushed its failing tests under `enquiries/tests/` and `leads/tests/` before `enquiries/__init__.py` and `leads/__init__.py` existed. Django's runner does not descend into a directory that is not a package, so none of those tests ran and the RED run failed only on the cross-tenant module (`cf04938a`, rerun with the packages in `e27cb39e`).
- **Check.** A RED commit for a new resource package carries `<resource>/__init__.py` as well as `<resource>/tests/__init__.py`. Before calling a run RED, find one test name from each new test module in its log.

### L129. A second record named in a body resolves through the viewset's scoped queryset

- **Mistake.** Admissions B3's `:merge` took `drop_id` as a `PrimaryKeyRelatedField(queryset=Enquiry.objects)`. RLS kept it inside the school, but not inside the caller's record scope, so an own-scope user could merge, and read, any enquiry in the school (ADR-0031; fixed in review round 1).
- **Check.** When an action takes the id of another row of the same resource, look it up with `get_object_or_404(self.get_queryset(), pk=...)`, never the model manager, and add an own-scope test that expects a 404 with nothing changed.

### L130. L129 holds across resources: a related id in a body resolves through its own viewset's scope

- **Mistake.** After L129, admissions PR B still resolved `admission_campaign_id` on enquiries, leads and `:convert` through `AdmissionCampaign.objects`, so a campus-B user could convert into a campus-A campaign and probe campaign ids (change-reviewer, PR #216).
- **Check.** For every foreign key a write accepts, ask which viewset serves that model. If it narrows by record scope, resolve the id with `scope_queryset(..., **ThatViewSet.scope_kwargs())` (see `admissions/campaigns/reach.py`), and test a campus- or own-scoped caller naming an out-of-scope row.

### L131. A test helper that sets defaults resets the state you built

- **Mistake.** Two admissions C4 campus tests cleared the applicant's campus with `DecisionsTestCase.ready(application, campus=None)`. `ready()` also writes its defaults (`status=under_review`), so the accepted applicant stopped being accepted, `:enroll` answered 409, and the tests never reached the campus rule they named (CI caught it; fixed in `8255d6d4`).
- **Check.** Before changing one field through a shared helper, read the helper: if it writes defaults, pass every field the test depends on (`ready(app, campus=None, status=ApplicationStatus.ACCEPTED)`), or use `Model.objects.filter(pk=...).update(field=...)`. Then assert the response's error `code` or field, not only its status, so a test failing for another reason shows it.

### L132. Before a fix commit, the staged paths match what its message says it fixes

- **Mistake.** Admissions C4's follow-up fix `a7e62651` described the fail-closed `HoldsAlsoRequiredKeys` rule, but its `apps/admissions/views.py` edit was never staged, so the test it added stayed red and needed a second fix commit, `e0899d04` (api run 48636528467). L80 is the opposite case: a path staged that should not be.
- **Check.** Before every `fix` commit, run `git diff --cached --stat` and tick each file the message names, or the fix needs, against that list; then confirm `git status --short` shows nothing of the fix left unstaged.

### L133. A client-supplied string inside a signed S3 policy or key is not data

- **Mistake.** Admissions D3 built the POST-policy key from `original_name`. botocore turns a key ending in `${filename}` into a `starts-with $key` condition, so `original_name="a${filename}"` widened the exact-key policy to the whole tenant prefix for 15 minutes (change-reviewer, PR #219; fixed by `storage_key_for` in `core/files/storage.py`).
- **Check.** Never put a client string into an object key, policy condition or header. Build keys from a uuid plus a whitelisted extension, keep the name in the database, and assert the policy's `conditions` hold the exact key. Test the helper with `$`, `{`, `}`, `/`, `..`, unicode and no extension.

### L134. A derived flag's fixtures disagree with the values it is derived from

- **Mistake.** Admissions PR F replaced the lead queue's own overdue rule with the server's `is_follow_up_due`, but every Jest and e2e fixture paired a past date with `true` and a future date with `false`, so a client still recomputing from the date passed them all (final review, PR #221).
- **Check.** For each server-derived field a client renders, give the test one row where the source says yes and the flag says no, and one the other way round (a future date with `true`, a past date with `false`). Then name the change that fails it: replacing the flag with the client's own computation.

### L135. A cross-tenant test fails only when tenant scope is the thing refusing

- **Mistake.** The admissions cross-tenant export-download test used an intruder who was not the job's requester, so the requester filter alone returned the 404 and the test would have passed with tenant scoping removed (fixed in `325c30dd`).
- **Check.** In a cross-tenant test, make the intruder pass every other filter on the route (own the row, hold the permission, sit in the campus) so tenant scope is the only reason left for the 404. Assert the response's message or `code`, then name the change that fails it: dropping the tenant filter.

### L136. An `AnyOf` never lists a `.view` key

- **Mistake.** The hr-leave plan keyed `/leave-types` reads on `AnyOf("attendance.leave-request.view", …)` and `/leave-balances` reads on `AnyOf("hr.leave-balance.view", "hr.leave-balance.update")`. `test_an_any_of_never_lists_a_read_key` (`apps/api/tests/test_endpoint_contracts.py:185`) failed the build both times (hr-leave PR A, Tasks A2 `f3537e8e` and A3 `276de2cf`).
- **Check.** Before a plan or viewset names an `AnyOf`, confirm no key in it ends in `.view`. To let a wider key read too, declare the narrower key as the read key and widen the rows in `get_queryset` by the wider key's scope (`apps/hr_leave/leave_balances/viewset.py`); for reads several roles share, list their non-view keys (`/leave-types`).

### L137. A new `# noqa` grows the lint baseline: fix the cause

- **Mistake.** The year-close job caught `Exception` with `# noqa: BLE001`. Repo-hygiene's "Lint baselines only shrink" check (`.github/scripts/check_baselines_shrink.py`) rejected the grown backend baseline (hr-leave PR A, Task A4, fixed in `e2b8926d`).
- **Check.** Never add a `noqa`, `eslint-disable` or baseline entry to pass a rule (stop rule 2). Satisfy the rule instead: here, `logger.exception(...)` plus `mark_failed(...)` makes the broad catch a handled, logged failure.

### L138. A serializer field's queryset on a tenant-scoped manager is built per request

- **Mistake.** `LeavePolicySerializer` declared `PrimaryKeyRelatedField(queryset=LeaveType.objects.alive())`. `.alive()` runs the scoped manager's `get_queryset` at import, with no tenant bound, so the field held `.none()` and every policy create was a 400 (hr-leave PR A final fix, CI on `9edbf24e`). A bare `LeaveType.objects` works only because DRF calls `.all()` on a Manager per request.
- **Check.** Never call `.alive()`, `.filter()` or any QuerySet method on a tenant-scoped manager in a class body. To narrow a related field, subclass it and override `get_queryset()` (`leave_policies/serializers.py` `_AliveLeaveTypeField`).

### L139. `is_feature_enabled` in a sweep runs under `tenant_atomic`

- **Mistake.** The hr-leave sweeps checked `module.hr` with `is_feature_enabled` before binding the tenant. `tenant_feature_overrides` has RLS, so the override was invisible and every school looked off; the sweeps did nothing (hr-leave PR A final fix, `test_tasks.py` on `9edbf24e`). The request path hides this: the middleware binds the tenant first.
- **Check.** Outside a request, call `is_feature_enabled` inside `tenant_atomic(tenant_id)`, as `website_cms/custom_domains/services.py` does. A test grants the flag through an override, so an unbound read fails it.

### L140. A savepoint test raises a database error, not a Python one

- **Mistake.** `FailureIsolationTests` patched `_close_balance` to raise `RuntimeError`. A Python exception never aborts the Postgres transaction, so the test still passed with the per-balance savepoint removed (hr-leave PR A, change-reviewer on `2e8aaf65`).
- **Check.** To prove a savepoint isolates a failure, make the failure a real database error (`cursor.execute("SELECT 1/0")`, or an `IntegrityError`), run it both before and after the unit that must survive, and state the result the test gets without the savepoint.

### L141. A permission check reads validated data, never raw `request.data`

- **Mistake.** `PATCH /hr-settings` refused `hr_staff` a leave year change when `"leave_year" in request.data`. A form body (`leave_year.basis=fiscal`) has no such key, but DRF's nested serializer still parses it, so the check was skipped (hr-leave PR A review, fixed in `d0240f5d`). Security-relevant.
- **Check.** Decide a field-level permission after `is_valid()`, on `validated_data`, and only when the value actually changes. Pin `parser_classes = [JSONParser]` on a route that has no use for form bodies. Test it with a form-encoded body.

### L142. A file field checks who uploaded it unless the purpose is private to the record kind

- **Mistake.** Staff leave attachments shared `attendance.leave-attachment` with student leave. The student submit path calls `assert_file_usable(uploaded_by=None)` for any non-portal caller, so a staff document of that purpose could be attached to a student request and read through it (hr-leave PR B final review, finding 1). `uploaded_by=None` accepts anyone's upload: it fails open.
- **Check.** Pass `uploaded_by` on every attach unless every file of the purpose is one the caller may read anyway. Give each record kind whose readers differ its own upload purpose, and filter the download on that purpose. Test that a file of the other purpose is a 422 on the field.

### L143. A beat sweep's notice dedupes on (event, source) before sending

- **Mistake.** The escalation sweep sent `hr.leave-escalation` every time it ran on a due day,
  so a redelivered or re-run beat repeated the notice (hr-leave PR C, task C1, fixed in
  `a3fa964a`). Celery beat delivers at least once; a sweep is not run exactly once a day.
- **Check.** Before a sweep sends, it skips any (event key, source record) already notified:
  the step and the wait for an escalation, the request for a coverage notice. Test it by
  running the sweep twice for the same day and expecting the second to send 0.

### L144. Notice recipients pass the same scope check as the reader

- **Mistake.** The escalation and coverage sweeps sent to every `hr_staff` or `school_admin`
  role holder in the school, so HR scoped to campus A was told about campus-B staff leave it
  could not open (hr-leave PR C final review, items 1 and 2).
- **Check.** Pick notice recipients by the permission key that reads the record, filtered by
  the same scope check the reader passes (`holders_of_permission` plus
  `scope_reaches_campus`, as `leave_requests.services.hr_recipients`), never by role slug.
  Test that a campus-A-scoped holder is not told about a campus-B record and an `all` holder is.

### L145. An aggregate a scoped reader sees covers only rows that reader can read

- **Mistake.** The AI-HRL-01 lateness rule put the department's peer mean and standard
  deviation in each anomaly's evidence, so a campus-scoped `hr.report.view` holder read
  statistics computed over colleagues on campuses it cannot open (hr-leave PR D, task D2).
- **Check.** An aggregate or evidence field returned to a scoped reader is computed only over
  rows that reader can read, or reveals no peer statistic at all. Test the response of a
  campus-scoped reader for the absence of every peer figure.

### L146. A feature-gated endpoint checks its flag before any data read

- **Mistake.** `POST /hr-reports/{kind}:summarize` built the report rows before the AI
  gateway checked `ai.hr-report-summaries`, so a school with the feature off still paid for
  a full report read (hr-leave PR D, task D1, fixed in `d4dc0ee7`).
- **Check.** Read the flag (and `ai.gateway` for an AI feature, through
  `core.ai.features.ai_feature_enabled`) first, in the same transaction, and skip every
  query when it is off. Test it by asserting the row builder is not called with the flag off.

### L147. A "fails when" line names a mutation its test actually catches

- **Mistake.** The task-D1 report listed "fails when" lines that did not hold: the named
  change would still have passed the test, given that test's own setup (hr-leave PR D, D1
  review).
- **Check.** For each line, re-read the test's setup and assertions and confirm the named
  mutation changes an asserted value. If it would not, change the test or drop the line;
  never write one from the test's name alone.

### L148. An AI ranking uses only the outcome its narrative describes

- **Mistake.** The leave-register summary ranked people by every requested day, rejected and
  cancelled included, so the model was told someone who asked and was refused "took" the most
  leave (hr-leave PR D, task D1, fixed in `d4dc0ee7`).
- **Check.** The column a summary ranks or cuts by counts only the outcome the narrative
  names (approved leave for "leave taken"). Test with a long rejected request and a short
  approved one, and expect the approved one first.

### L149. A list read with a narrowing filter carries the filter in its query key

- **Mistake.** `balance-cards.tsx` fetched `/leave-balances` with `{ mine: true }` under `queryKeys.list("leave-balances", "list")`, the key an unfiltered balances list would use, so HR's list and My leave would have shared one cache entry (hr-leave PR E review; fixed in `9dba583d`).
- **Check.** For every `useQuery` whose `queryFn` passes a filter, the key's resource (`…_MINE_RESOURCE`) or its params name that filter. Test that the key differs from the unfiltered list's.

### L150. A "my X" screen narrows explicitly when the endpoint's visible set is wider than own

- **Mistake.** My leave listed `/staff-leave-requests` and `/leave-balances` as returned. Their `get_queryset` also unions the requests whose step the caller decides and, for HR, every row in scope, so a manager saw their reports' requests and HR saw everyone's (hr-leave PR E, ruling 43).
- **Check.** Before building a "my" screen, read the endpoint's `get_queryset`. If it returns more than the caller's own rows, send `mine=true`; if the filter does not exist, add it with backend tests (a manager, scoped HR, and a plain user's own row) and regenerate the contract.

### L151. A list's paging and its mocks follow the viewset's `pagination_class`

- **Mistake.** HR's balances, leave policies and adjustment history were wired to cursor paging, and their Jest and e2e mocks answered with cursor pages. The viewsets use `PageNumberPagination`, so only page 1 ever rendered and every test passed (hr-leave PR F, #224).
- **Check.** Before wiring a list or mocking it, read the viewset's `pagination_class` (no attribute means the default `CursorPagination`). Page-numbered lists use `usePagedList` and `pageOf`/`numberedPage`; cursor lists use `useCollectionList` and `cursorPageOf`/`cursorPage`. Add a test that a page-2 request sends `page: 2`.

### L152. A list that feeds a form is readable by every key that can save the form

- **Mistake.** `GET /leave-policies/approver-roles` fills the role picker of every approval chain, but it was gated on `hr.leave-policy.create` alone. `/hr-settings` and policy edits also save chains, so `school_owner`, `it_admin` and update-only roles got a 403 and could neither pick nor see a role step (hr-leave PR F, fixed in `9325da12`).
- **Check.** For each list endpoint a form reads for its options, list every endpoint that saves that form and its permission key. Gate the list with an `AnyOf` of all of them, and add a backend test that each key alone gets a 200.

### L153. A failed job shows a fixed, translated message, never its raw `error`

- **Mistake.** The year-close dialog rendered `job.error`, which `hr_leave/tasks.py` fills with `str(exc)`: a raw exception string, untranslated and possibly naming internals (hr-leave PR F, fixed in `e6e8a8c8`).
- **Check.** A job's failure shows a message key of its own (`…failed`). Use the payload only for documented, name-free fields such as a result's counts. Test that a job with an `error` string shows the fixed message and not that string.

### L154. After merging stacked branches, grep the barrels for a name exported twice

- **Mistake.** Merging PR E into PR F left `e2e/src/mocks/domains/hr-leave.ts` and F's `hr-approvals.ts`/`hr-config.ts` exporting the same record types and builders. The `export *` barrel then failed with TS2308, seen only on push (hr-leave PR F, fixed in `3e81d916`).
- **Check.** After merging a stacked branch, list the names each module behind an `export *` barrel exports (`apps/dashboard/src/services/`, `e2e/src/mocks/domains/`) and confirm none appears twice. Import a shared type from one module, and rename builders that build different shapes.

### L155. A field made required on the wire is added to every fixture builder in the same commit

- **Mistake.** PR F made `subject_user_id` (staff leave requests) and `staff_user_id` (balances) required on the wire, but PR E's fixture builders, merged in later, still built the old shape. The typecheck failed on push (hr-leave PR F, fixed in `90375d77`).
- **Check.** When a regenerated contract turns a field required, grep every builder of that type (`test-fixtures/`, `__tests__/*fixtures*`, `e2e/src/mocks/`) and add the field in the same commit. Repeat after merging a branch that adds builders.

### L156. A new screen's branches are tested before its first push

- **Mistake.** The HR reports screens landed with the staff-history tab, its staff picker and its columns untested. Dashboard branch coverage fell to 84.98% against the 85% global floor, and the Jest job failed on push (hr-leave PR G, fixed in `24c33183`).
- **Check.** Before pushing a new screen, list its branches: each kind or tab, each permission gate, loading, empty and error states, each row shape. Name the test that reaches each one. A branch with no test gets one in the same commit; the floor is global, so one untested screen fails every PR after it.

### L157. A badge beside a title sits outside the title element

- **Mistake.** The AI summary card put its "AI-generated, read-only" badge inside `CardTitle`. The title's accessible name became "AI summaryAI-generated, read-only", so the E2E heading locator never matched (hr-leave PR G, fixed in `c147a590`).
- **Check.** Put a badge, count or status label in a wrapper beside the title element, never inside it (`hr-anomalies-panel.tsx` and `hr-report-summary-panel.tsx` do this). Locate the title by its exact name in a test, so a label that leaks into it fails.

### L158. "Today" is the school's date, not the server's

- **Mistake.** hr-leave read "today" from `timezone.localdate()`. `TIME_ZONE` is UTC, so before 05:00 in Karachi balances, year close, notice checks, reminders, staff history and the anomaly report all used yesterday (hr-leave PRs A to D, review finding).
- **Check.** In tenant code, take today from `request.tenant.local_date()` in a view and `core.tenancy.dates.local_date_for(tenant_id)` elsewhere; date a timestamp with `timezone.localdate(ts, timezone=zone)`, where `zone` is `request.tenant.zone` or `zone_for(tenant_id)`. Never add a module-local copy of these. Test with `core.tenancy.tests.clock.school_clock()` at 02:00 Karachi, where the UTC date is the day before, and with `zone=` a west-of-UTC zone in the evening.

### L159. A form that PATCHes sends every field it shows, blanks included

- **Mistake.** Admissions PR E's application form left a blank email and gender out of the body (`...(email ? { guardian_email: email } : {})`). The draft is saved with a partial PATCH, so clearing a field kept the old value. The campaign select also stayed editable after the draft existed, though only the create sends `campaign_id` (automated review, PR #226).
- **Check.** For each optional field a PATCH form renders, write a test that restores a value, clears it, saves, and asserts the body carries `""`. Lock or hide every control whose field the PATCH serializer does not accept.

### L160. A provider's idempotency key covers everything that makes the request different

- **Mistake.** Siteverify's `idempotency_key` was derived from the client's `Idempotency-Key` alone, so one solved CAPTCHA passed for any number of bodies sent before the first stored its replay record (admissions, PRs #221 and #226).
- **Check.** When a single-use credential is verified under a retry key, derive that key from the client key and the request fingerprint (and the target resource when the body is empty). Claim it in your own store when the provider's reuse detection is eventually consistent, and test with a provider stub that accepts both.

### L161. An action on a record that moves through steps sends the step the user saw

- **Mistake.** HR PR F's approve, reject, reassign and decide-as-admin calls sent no step level. The request stays `pending` between steps, so an approver whose queue still showed step 1 decided step 2, including the final approval, and the "already decided" 409 never fired (review of PR #224).
- **Check.** For each action on a record with a step, version or status pointer, send the value the user saw and refuse a mismatch with 409 under the row lock (ADR-0051). Test it with a different user who could act on the next step, not with the same user repeating, whom an earlier rule may already refuse. The screen keeps that value with what it showed: a background refetch must not replace it, and a retry after a lost answer sends the first one again. After the 409, show what changed and wait for a new confirmation.
- **Mistake (again, certificates PR C).** The service compared the step loaded at the start of the request with the locked one. That catches two calls at the same moment, but not a screen that is minutes old.
- **Check.** For each action on a record with a step, version or status pointer, send the value the user saw and refuse a mismatch with 409 under the row lock (ADR-0051). Test it with a different user who could act on the next step, not with the same user repeating, whom an earlier rule may already refuse.

### L162. A form over a list of references shows a stored id whose record is gone

- **Mistake.** HR PR F's leave-policy applicability field drew a checkbox only for departments, campuses and designations that still exist. A deleted one stayed in the form value with nothing to untick, the server refused it, and no edit to that policy could be saved (review of PR #224).
- **Check.** For each multi-select over references, render a selected id that has no option as a visible, removable entry, including when the option list is empty. Never drop it silently: removing the last value of an applicability list widens it to everyone. On the server, accept ids the record already stores; refuse only newly added unknown ones.

### L163. An audit entry's `before` is read under the lock that protects the write

- **Mistake.** Certificates PR A built `before` from the row the view fetched, then the service locked and re-read it. An edit committed in between was missing from the log, which then showed a change that never happened.
- **Check.** When a service locks and re-reads a row, it also returns the state it read, and the view audits that. Test it by handing the view a stale copy (patch `get_object`) and asserting the stored values are in `before`.

### L164. A read key does not cover every asset inside the response

- **Mistake.** `:preview` on certificate templates needed only the view key and embedded the real signature image, which any reader could copy out of the PDF (certificates PR A).
- **Check.** For each rendered or composed response, list the files and personal data inside it and name the key that protects each. Where the route's key is weaker, leave the item out or print a placeholder, make that an explicit argument without a default, and test a caller on each side.

### L165. A viewset's class-level `queryset` is the bare manager

- **Mistake.** `/generated-documents` declared `queryset = GeneratedDocument.objects.select_related(...)`. The class body runs at import, when no tenant is bound, so the tenant manager returned `.none()` and every list was empty and every detail a 404 (certificates PR B, `3c4a2efd`, 50 tests failed in CI).
- **Check.** Declare `queryset = Model.objects` and chain `select_related`, `filter` and the rest in `get_queryset()` on `super().get_queryset()`. Before pushing, grep the diff for `queryset = \w+\.objects\.`; any match in a class body on a tenant-scoped model is this bug.

### L166. An audit row names what changed, never the typed value

- **Mistake.** `/generated-documents` and `/my-certificates` wrote `merge_data` and the purpose into `before` and `after`, so a national ID typed on a certificate stayed in a table nobody can delete from (certificates PR B review).
- **Check.** Give `record_audit` ids, statuses and field names, not a response serializer's output. For free text, record only that it was given or changed. Test it by posting a recognisable value through every write route and asserting it is in no audit row.

### L167. A per-person scope check over a group belongs in a task

- **Mistake.** A guardian's request ran `holds_key_for` twice for every staff member with the key before it answered, so its cost grew with the size of the school (certificates PR B review).
- **Check.** When a write must find everyone who may see a record, queue a task with `transaction.on_commit` and do the search there. Make the task safe to deliver twice, and test that the request's query count is the same with one holder and with several.

### L168. "Already told" is per assignment, not per record

- **Mistake.** `notify_step_waiting` left out anyone with an earlier notice for the step, to be safe on redelivery. A step for A, B and C reassigned to B told nobody, though only B could now decide it (certificates PR C review).
- **Check.** Name the event a notice belongs to (this assignment, this reminder) and deduplicate on that. Test three cases: the same task delivered twice, a new assignee who was told before, and A to B and back to A.

### L169. A log line does not carry a database error's text

- **Mistake.** Bulk approve logged a failed document with `logger.exception`. A PostgreSQL constraint error says "Failing row contains (...)", and that row holds the certificate's merge values (certificates PR C review).
- **Check.** Where a catch-all covers writes to a row with personal data, log the record's id and `type(exc).__name__`, with `exc_info=False`. Test it with a real database error whose message holds a marker, and assert that the marker is not in the `assertLogs` output.

### L170. The row lock comes before the idempotency lookup

- **Mistake.** `:issue-duplicate` looked the `Idempotency-Key` up first and locked the certificate inside the action. Two requests with one key at the same moment both found no record, so they made two duplicates (certificates PR D review). The test sent the two one after the other, which passes either way.
- **Check.** For an action that no constraint makes unique, open a transaction, lock the row, then call `replay_or_execute` inside it. Test it through the endpoint with both callers sharing one key and one transaction held open (L30), and compare the two answers.

### L171. A lock order sorts by the key that is locked

- **Mistake.** `:bulk-issue` sorted its documents by the template's serial format, but the counter's key is that format with the student's session and the year filled in. Two batches with students of two sessions could take the counters in opposite orders and deadlock (certificates PR E review).
- **Check.** Find the exact key of the row being locked and sort by it, with the function that builds the key, never a second copy of its rules or a value that usually matches. Test it with two connections that need the same two keys in opposite row orders (L30).

### L172. `AuditLog.objects` returns every tenant's rows

- **Mistake.** A cross-tenant test expected no `AuditLog` row for the other school, but `AuditLog` keeps a plain manager because platform rows have no tenant. The query also returned the caller's own row, and the test failed in CI (certificates PR E).
- **Check.** An isolation test on `AuditLog` asserts the `tenant_id` of the rows it finds. Before you rely on a tenant-scoped manager, open the model and read its base class and manager.

### L173. A failed refetch keeps the screen that is already loaded

- **Mistake.** `new-template.tsx` showed its error card on `userQuery.isError` alone. TanStack Query sets `isError` when a background refetch fails and keeps `data`, so one failed refetch replaced the editor and lost the typed wording (certificates PR F review).
- **Check.** An error state that replaces content is gated on `isError && !data`, for every query on the screen. Test it: load, type, make the reads fail, refetch, and assert that the text is still there.

### L174. An edit form follows the record it was filled from

- **Mistake.** The template editor filled its form once. A refetch brought a colleague's edit into the cache but not into the form, so the next save erased it and nothing told the user (certificates PR F review).
- **Check.** Keep the `updated_at` the form was filled from. When a later one arrives, refill a form with nothing unsaved, and otherwise show a notice and let the user choose. Set the stored value from the user's own save, and compare with "later than", because an older read can arrive after the save. Test a clean form, a changed one and an own save.
- **Mistake (again, certificates PR G).** The draft edit dialog filled its form once too. It also waited for `isFetchedAfterMount`, which is true after a refetch that failed, so it could open on an old cached copy.
- **Check.** Reuse `useChangedElsewhere` (`hooks/use-changed-elsewhere.ts`) and `ChangedElsewhereNotice` (`components/changed-elsewhere-notice.tsx`). A field the API replaces whole (`form_data`) is built from the latest read plus the user's own changes. A form that must start from a fresh read waits for `isFetchedAfterMount && isSuccess`, then stays open when a later read fails (L173). Test the opening read failing over a cached copy.

### L175. A limit on each part does not limit the whole

- **Mistake.** Each table cell could span 50 columns at most, but a row could hold any number of cells, so one saved template could take gigabytes at preview (certificates PR A review). The limit then counted cells only, and thousands of `<col>` elements got round it, because the renderer sizes a table from them too.
- **Check.** For untrusted input, name the resource the consumer allocates (rows times columns, pages, depth) and limit that. Test many small parts as well as one large one.

### L176. A test helper sets only what the real flow sets

- **Mistake.** The `leave()` helper gave a graduate an `end_date`, which a promotion run never did, so the test passed while no real graduate could get a transfer certificate (certificates PR B review).
- **Check.** For each field a helper writes on another module's row, find the service that writes it in production. If there is none, the test hides a gap: fix the service and assert the field in its own test.

### L177. Check who acts, not only whom they act on

- **Mistake.** Reassigning a step refused a preparer as the new approver but let a preparer choose the approver (certificates PR C review).
- **Check.** For each separation-of-duties rule, list every action that changes the outcome (decide, reassign, cancel, edit the chain) and test the barred person as the actor and as the target.

### L178. Work that outlives a dialog is followed from outside it

- **Mistake.** The group preparation dialog said "You can close this", but it held the job's polling. Closing it stopped the watch, so the list never reloaded and the people left out could not be seen again (certificates PR G review).
- **Check.** When a dialog may close before its job ends, the screen that opened it holds the watch and offers the result again (`bulk-prepare-run.tsx`). Test it: close the dialog, end the job, then assert the reload and the reopened result.
- **Mistake (again, certificates PR H).** The issue, duplicate and revoke dialogs could be closed while their request was out. The late answer closed whichever dialog was open by then, with a toast that named no certificate. Reopening made a new `Idempotency-Key`, so a second numbered duplicate could be issued.
- **Check.** A dialog whose answer matters can't be closed while pending: ignore Escape, disable Cancel, hide the X (`holdOpenWhilePending` on `FormDialogLayout`; `DecisionDialog`, `ReasonDialog` and `ResponsiveAlertDialog` already do it). Its toast names the record. Test each way out with the request held.

### L179. Check a job's shared input before it starts

- **Mistake.** `:bulk-generate` accepts blank required fields and answers 202, and the dialog left the check to the server, as the single form does. The job then failed once per person, each time for the same reason (certificates PR G review).
- **Check.** For each async endpoint a form calls, read what the view checks before it answers 202. Whatever only the job checks, and is the same for every item, the form checks first. Test that nothing is sent.

### L180. A skip-if-exists check with no unique index behind it needs a lock taken before the check

- **Mistake.** The catalogue import looked for a title by name, authors and edition and created it when absent. No unique index covers those columns, so two imports running at once each found nothing and created the title twice (library PR D, review of the import task).
- **Check.** For every "look it up, else create it", name the unique index that refuses the second insert. If there is none, lock a row both callers share before the lookup, as `import_title_row` does with the school's `tenants` row, and add a two-connection test in the module's `test_concurrency.py`.

### L181. A submit waits for the read that decides which fields it has

- **Mistake.** The issue dialog left the expiry date out while the template loaded, with Issue already enabled. A quick click issued a certificate that never expires, and the user never saw that a date was possible (certificates PR H review).
- **Check.** When a read decides whether a field shows, hold the submit and show the field's place as loading until the read ends. A failed read counts as ended: offer the field and let the server refuse it. Test with that read held pending, and with it failed.

### L182. A job that never ends is judged by its own times

- **Mistake.** The PDF status followed its render job and called it "preparing" for as long as it was `running`. A killed worker leaves a job `running` for good, so Retry never came back in that tab. A 403 on the poll had the same effect, because only a 404 was handled (certificates PR H review).
- **Check.** Compare a non-final job's `started_at` (or `created_at` while queued) with the job's time limit, never with a date on the record it works on. Treat every poll error that is not `isTransient` as "unknown". Test an old `running` job on a new record, and a 403.

### L183. A table's columns don't depend on data that loads later

- **Mistake.** The registry's columns printed a date with `useSchoolDate()`, whose function changes when the school settings load. The `useMemo` then built new `cell` functions. `flexRender` renders each as a component, so React replaced every cell, and a click or keyboard focus on the old button was lost. Fourteen tests failed on it (certificates PR H, CI).
- **Check.** For each dependency of a columns `useMemo`, ask what changes it after the first row shows. Read late data inside a component the cell renders (`<SchoolDate>`), not in the hook that builds the columns. Test it: hold that read, focus a row's button, answer, then assert the same button still has focus. Don't fix the lost click with a wait in the test.

### L184. A row more people may read hides what one person typed

- **Mistake.** `/my-certificates` lists a guardian's own requests and every certificate issued to the child. Its serializer returned `purpose` on both, so one guardian could read the other's reason ("Custody hearing"), and a family read notes of the office. The tests compared field names only (certificates PR I review).
- **Check.** When a queryset joins "mine" with "shared", list every free-text field and who wrote it. Return it to its writer only, and test the value as a second reader. If somebody else can edit that field, the writer reads their text: say so on their form (`purposeSeenByFamily`), and test the edited value too. A serializer that depends on the reader gets its context at every call, `create` and custom actions included.

### L185. An answer leaves the screen when its question changes

- **Mistake.** `/verify` kept "This certificate is valid" on screen while a second code was typed and after a blank submit was refused, so the verdict for one paper could be read as another's (certificates verify page review).
- **Check.** For a screen that asks and answers, list what changes the question: typing, a refused submit, the address. Each clears the answer and keeps the address in step. Test each from a shown answer, and an answer that arrives after the question changed.

### L186. A job keeps what it was started with, and its watcher outlives the view

- **Mistake.** The report export buttons read the download route from the report on screen when the job finished. Run another report meanwhile, and its table got the first one's file. A change of tab unmounted the buttons and dropped the export (certificates PR H review; attendance, exams, fees, admissions and HR had the same buttons).
- **Check.** Copy the report's label, download route and query when the job starts, key its state by that query, and hold the watcher above everything that can switch (`ReportExportsProvider`). Test it: start the job, switch the view, end the job, then assert whose file and label it was. A link's `download` name is only a hint: the server's `Content-Disposition` wins, so don't tell the user a file name. When the watch stops early, the way to resume must not live in the view either.

### L187. A test of "nothing happens" needs its opposite in the same setup

- **Mistake.** "Ignores Escape while pending" passed, but `AlertDialogContent` blocks Escape always, by design. The test beside it expected an idle confirm to close, and failed in CI (certificates PR H).
- **Check.** Before you write that a state blocks an action, read what the primitive does without that state. If both cases do the same, test them together and don't credit the state.

### L188. A control that removes itself hands its focus on first

- **Mistake.** "Try again" on `/verify` disappeared while the check ran, so keyboard focus fell back to the top of the page (certificates verify page review).
- **Check.** When a click unmounts or disables the control that was clicked, move focus first to something that stays, such as the result region with `tabIndex={-1}`. Assert it with `toHaveFocus` or `toBeFocused`.

### L189. A header or cookie is checked through the CDN's Terraform, not only the app

- **Mistake.** The docs said `/verify` sends `no-referrer` and remembers the language. In production CloudFront overrides that header and forwards no cookies to the dashboard (certificates verify page review).
- **Check.** Before writing that a page sends a header or reads a cookie, read `infra/terraform/modules/cdn/main.tf`: which behaviour serves the path, what it forwards, and which response headers have `override = true`.

### L190. Offer a row action only in the states where the server can accept it

- **Mistake.** The loans list offered "Add fine" on every ended student loan. Marking a book lost, or returning it damaged, already drafts that fine, and a loan holds one per type, so the button always ended in a 409 (PR #262, review).
- **Check.** For each row action, read the service it calls and list the states it refuses. Hide or disable the action in each one the row's data can show, and test one refused state per action.

### L191. Optional text is `NOT NULL DEFAULT ''`, and a unique index on it excludes `''`

- **Mistake.** `apps/library/models.py` declared nine optional text columns with `null=True`. A blank barcode saved as `""` then clashed with the next blank one, because the unique index skipped only NULL. Turning blanks into NULL hid that until ruff's `DJ001` refused the commit (library PR A).
- **Check.** Declare optional text as `blank=True, default=""`, with no `null=True` and no `noqa`. A column added to an existing table also needs `db_default=""` and a row in `apps/api/tests/test_column_db_defaults.py`. A unique constraint on it carries `condition=~Q(<column>="")`, and an exact-match search skips an empty term. Test that two blank rows are accepted, two equal values are refused, and `""` on PATCH clears a stored value.

### L192. A new signed-URL field is added to the audit redaction list

- **Mistake.** `BookTitleSerializer.cover_url` is a signed link, and `TenantScopedViewSetMixin` records `serializer.data` in the audit row, so every edit of a title with a cover stored a working link to the file (library PR A review). Security-relevant.
- **Check.** A serializer field that returns a signed URL is added to `_REDACTED_FIELDS` in `core/audit/services.py` in the same commit, with a test that the audit row's `before` and `after` hold `[redacted]` for it.

### L193. A function taking `**fields` makes its record argument positional-only

- **Mistake.** `update_title(title, **fields)` in `apps/library/titles/services.py` received the serializer's `title` field as well, so renaming a book raised `TypeError` and would have returned 500. The test helper `patch(self, title, **body)` had the same clash, so its own error came first (library PR A, caught by CI).
- **Check.** When a service or test helper takes a record plus `**fields`, write `def update_x(x, /, **fields)`. Each update service has a test that edits every kind of field through the API, including one that shares the record's name.

### L194. A colon action on another package's resource goes in that resource's `urls.py`

- **Mistake.** `book-copies/<uuid:pk>:issue` was declared in `apps/library/circulation/urls.py`, which `apps/library/urls.py` includes after `copies/urls.py`. The `book-copies` router's detail pattern `[^/.]+` accepts a colon, so it matched first and every issue request would have returned 405. The path still appeared in `openapi.yaml` (library PR B review).
- **Check.** Declare the path in the `urls.py` that registers the resource's router, before `*router.urls`, importing the other package's viewset (`apps/library/copies/urls.py`). Never rely on include order. Have one test send the request to the URL: a service test or the generated contract does not show the clash. An app that student-management may not import (ADR-0013) goes before it in `config/api_v1.py`, with a comment. `RouteReachabilityTests` fails for any hidden plain path (router-generated routes are skipped).

### L195. A queue of writes keeps every failure on screen until it is resolved

- **Mistake.** The stock audit's scan panel kept only the latest result. When one scan failed and the next succeeded, the failure vanished, so a book on the shelf counted as missing and could be closed as lost (PR #264, review).
- **Check.** Where writes can queue, list each failure until it is retried or dismissed, count the ones still waiting, and block any step that cannot be undone while either is open. Test a failure followed by a success.

### L196. An index on a function is not used under forced row-level security unless the function is leakproof

- **Mistake.** The catalogue import looked titles up with `iexact`, which had no index. The index first proposed for it, on `upper(title)`, would not have been used: PostgreSQL applies the tenant policy before a condition on a function that is not leakproof, as `upper` is not. A `models.GeneratedField` for the upper-cased title then made every management command need a database, because its system check connects, and the OpenAPI job in `api.yml` has none (library PR D, second review).
- **Check.** Index a stored generated column created with `RunSQL`, as `library/migrations/0006_title_upper.py` does, and compare against that column. Add a test that reads the query's `EXPLAIN` as the app role. After a model change, run `apps/api/scripts/generate-openapi.sh` with no database running.

### L197. A read-only or disabled input drops a scanner's keys without a trace

- **Mistake.** The lending desk made its boxes read-only during a request. A code scanned at that moment lost its first keys, and the rest, with its Enter, was submitted as a whole code, which could lend another book. Moving the focus when an answer arrived cut codes scanned elsewhere in the same way (library PR G, second review).
- **Check.** For an input fed by a scanner, test a code that starts before the answer and ends after it, with the focus in that box, in another box and outside the form. Never move the focus on an answer without checking where the user is typing.

### L198. A component that owns a running job is not rendered behind a loading, error or tab condition

- **Mistake.** The library reports screen drew its export buttons only after the report had loaded, so changing a date or a tab unmounted them and the export in progress never downloaded. Fixing the file name at the job's start then gave exam papers the previous paper's title, because their caller set the title in the same click (PR #264, second review).
- **Check.** Start the job, change each input on the page, then finish it, and assert the download and its file name. A value the job needs is passed to `run`, not read from state set in the same handler.

### L199. An invisible element still widens the page

- **Mistake.** `ResponsiveTabsList` lays out every tab at full width in an `invisible absolute` row to measure them. In a sheet the parent clips that row. On the documents page nothing did, so a phone scrolled 258px sideways (certificates PR G, Playwright).
- **Check.** An off-screen or `invisible` measuring element clips its own overflow. Before using a shared component in a new kind of container, check what its earlier parents did for it, and give the screen a 390px overflow test.

### L200. A row lock on a parent uses `no_key=True` unless its key changes

- **Mistake.** Changing a category's parent locked the school's `asset_categories` rows with a plain `select_for_update()`, and a supplier PATCH locked its row the same way (inventory PR A, caught in review). PostgreSQL checks a foreign key by taking `FOR KEY SHARE` on the referenced row, and `FOR UPDATE` conflicts with it. An ordinary insert that references the row then waits, and with deferred foreign keys the wait comes at commit, where two transactions can deadlock.
- **Check.** For each `select_for_update()` on a table other tables reference, use `select_for_update(no_key=True)` unless the transaction deletes the row or changes its key. It still conflicts with itself, so two writers still take turns. L52 states the same rule for jobs.

### L201. An audit row that names a user also names the operator impersonating them

- **Mistake.** `record_system_audit` gained an `actor_id` parameter, so its rows named a user, but it left `impersonated_by` empty. A module expense recorded during an impersonation session looked like the user's own act ([ADR-0037](../decisions/0037-impersonation-grants.md); inventory PR A, caught in review).
- **Check.** When a helper writes an audit row with an actor and has no request, set `impersonated_by` from the current grant, as `record_system_audit` does in `core/audit/services.py`. Test it with a grant bound, and assert `None` without one.

### L202. A service names a nested list field the way DRF does

- **Mistake.** The inventory settings service built `po_approval_tiers[0].role_ids` by hand, while the serializer's own errors for the same list come out as `po_approval_tiers.0.role_ids`. A form would have had to map two spellings of one field (inventory PR A, caught by CI).
- **Mistake (again, #332).** The one-off invoice service built `lines[1].fee_head`. The journal form's mapping, its Jest tests and its E2E stub had assumed brackets too, so a real refusal of a journal line never showed under that line: every test of it was fed the wrong path.
- **Check.** An error path into a nested list uses dots: `field.0.sub`. Test one serializer refusal and one service refusal on the same row and expect the same path. Before a form or a stub copies an error path, find the backend test that asserts it, or add one.

### L203. After waiting for a lock, fetch through the caller's scoped queryset

- **Mistake.** Inventory's asset actions checked the caller's campus scope, waited for the row lock, then read the row by its bare id. An asset moved to another campus during the wait was still changed by a user who could no longer reach it (inventory PR B, caught in review, fixed in `d7752c48`).
- **Check.** Take the lock through the caller's scoped queryset, never through `Model.objects` with an id, and answer 404 when the row is gone. When a parent row is locked first, read the child again through the scoped queryset. Test it with a second connection whose campus move commits while the request waits.

### L204. An out-of-scope id and an unknown one fail at the same step

- **Mistake.** The asset import gave a campus out of the user's scope the message of an unknown one, but refused it in a later step. With a second error in the row, the unknown code was still listed and the out-of-scope one was not, so a user could learn which campus codes exist (inventory PR C, caught in review).
- **Check.** Apply the scope where the id or code is looked up, so an out-of-scope one is not found there. Test the two side by side with a second error in the same row, and expect equal error lists.

### L205. An idempotency lookup covers everything the documented refusal covers

- **Mistake.** ADR-0048 and the module doc said a reused `Idempotency-Key` with other values answers 422. The stock ledger looked the key up by item and movement type, so the same key on another item, or with another type, posted a second movement (inventory PR D, caught in review).
- **Check.** List the fields the lookup filters on. For each one, test the same key with another value of that field, and a key first used on each other route that shares the ledger. Expect a refusal and no new row, and keep a true retry in the test as the control.

### L206. A guard for typed text checks the original value, not its string

- **Mistake.** `core/exports/tabular.py` turned every cell into text before the formula guard, so `Decimal("-2.00")` got the apostrophe meant for a typed `-2+3`. In the audit variance CSV a surplus opened as a number and a shortage as text, so a SUM left the shortages out. The implementer saw it and listed it only as a doubt. The first fix removed the apostrophe but still wrote every XLSX number as text, so a SUM there gave 0, while its test compared strings and passed (inventory PR F, both caught in review).
- **Check.** For each guard on exported values, decide by the type of the value before it becomes a string. Test a negative `Decimal`, a negative `int` and a string starting with `-` in every format. In XLSX assert the cell's type (`data_type == "n"`) and its number format, not its text. A new report that can hold negative figures gets one test that reads a negative figure from the file.

### L207. An edit form follows the live record, and a list it sends whole needs its own guard

- **Mistake.** The inventory settings form started from the cached settings, which another screen had read, and ignored the refetch that followed. The approval tiers go out as one list, so ticking one role would have put back tiers a colleague had just changed. The module doc promised the opposite, because "send only what changed" holds between fields and not inside a list (inventory PR G, caught in review). Its action dialogs also refreshed on success only, so a refusal left the page offering the same action.
- **Check.** Pass the live record to every edit form, and test two refetches: one into an untouched form, one into an edited form. For each field sent as a whole list, say what happens when the server's copy changes during the edit. Give each action dialog an `onError` that reads the record again, and test what the page offers after a refusal. In the inventory module, `useGuardedList` guards such a list. The purchase order draft's `lines` repeated this mistake in PR I, because its test refetched only `notes`: refetch the list itself.

### L208. A form's picker must list something for every role that may submit it

- **Mistake.** The stock request form took its campuses from `GET /campuses`. A teacher holds that key, but `assigned` scope makes the list empty, so the one role the form was built for could not send it. The tests passed because their mock gave every role the same campuses (inventory PR H, caught in review).
- **Check.** For each role that holds the form's create key, ask what each picker's endpoint returns at that role's default scope. Where it can be empty, serve the choices from the same rule the create service checks, and test the form with the general list empty.

### L209. After a lost answer, neither a new key nor an old row

- **Mistake.** The dialogs that move stock could be closed or edited while a request was out or after its answer was lost, and the next attempt went out under a new `Idempotency-Key` from an old balance, so the same stock could move twice. The request issue was fixed first and alone; issue, return and transfer had the same fault (inventory PR H, caught twice in review).
- **Check.** For each write that cannot be undone, try: slow answer then close, lost answer then edit, lost answer then close and reopen. Hold the dialog while it is under way, lock what was sent until an answer comes, and start the next attempt from a fresh read. Use `useLedgerSubmit` (`features/inventory/shared/`), and look for the same fault in every dialog that writes to the same ledger. Try it offline too: TanStack Query holds a mutation back until the connection returns, so a held dialog needs `networkMode: "always"`.

### L210. What is known of a lost write outlives the dialog that sent it

- **Mistake.** The receive-goods dialog kept its `Idempotency-Key` and the "may already be recorded" state inside itself. After a lost answer, an edit or a reopen dropped both, and a partial delivery of 4 of 10 could be recorded twice, because the server accepts another 4 of the 6 still owed. An unanswered success also closed whichever dialog was open by then (inventory PR I, caught in review).
- **Check.** For each write that can be lost, test the cases of L209 and one more, the answer arriving while another dialog is open. Without an idempotency key on the route, look the record up before sending again, or warn through `useMayExist` in every form that creates one: the asset and maintenance forms were missed. Close a dialog through the `close` of `useFormDialogSubmit` or `useConfirmAction`, not from `onSuccess`.

### L211. A parser of uploaded files refuses every damaged file, on opening and on reading

- **Mistake.** `core/imports/tabular.py` caught three exceptions when it opened a workbook and none while it read the rows. A `.docx` renamed to `.xlsx`, broken XML or an active chart sheet raised something else, so the asset, student and staff uploads answered 500. The CSV reader had the same fault, and the first fix looked at the CSV alone (inventory PR I, caught in QA and in review).
- **Check.** Read the installed library's source for what opening and reading can raise, and turn all of it into the module's own error. Test each format with a file of another kind under the right extension, a part cut short, and a fault that shows only once rows are read. Build these files in the test.

### L212. A foreign key to a record with a delete guard has a named reverse relation

- **Mistake.** `Asset.campus` used `related_name="+"`. The campus delete guard (`_live_dependents` in `school_organization/services.py`) loops over `_meta.related_objects`, which leaves hidden relations out, and `PROTECT` never fires on a soft delete. A campus full of assets could be deleted (inventory PR B, caught in review).
- **Check.** For each foreign key to a model whose viewset uses `BlockingDestroyMixin` (campus, department, class, section, subject, house, class subject), give it a real `related_name`, and test that deleting the parent answers 422 and names the dependents.

### L213. A field that gives stored numbers their meaning is fixed while any table stores one

- **Mistake.** A stock item's unit was fixed only once the item had a movement. Requests, adjustments and audit counts store a bare quantity too, so changing `box` to `pcs` turned an open request for 10 boxes into 10 pieces (inventory PR D, review of PR #247).
- **Check.** When a field is the unit, currency or scale of numbers in other tables, list every table with a foreign key to its row and decide for each whether an open row blocks the change. Every writer of such a number locks the row before it inserts, including a step that moves the number from one table to another (closing an audit). Test one refusal per table, and one race per writer.

### L214. The reason for an exception goes to the person who decides on it

- **Mistake.** An invoice above the received goods needed a note, but the note stayed on the invoice, which the accountant who approves the expense cannot open (inventory PR E, caught in review).
- **Check.** For each required reason, name who decides next, and test that the record they open holds the reason.

### L215. Every query field a component may need is read on every render

- **Mistake.** After a 409 the issue form read `query.fetchStatus` behind a `refused === version &&`. TanStack Query re-renders only for the fields a render has read, so a read that started before the next render went unnoticed, and the form called old figures up to date (inventory PR H, caught by CI).
- **Check.** Destructure the query fields at the top of the component or helper, before any condition. Test the state between the refusal and the new read with a paused read.

### L216. A new top-level path is searched for in every module before it is registered

- **Mistake.** Inventory and library both registered `/stock-audits`. Django serves the first match, so one module's list would have answered for the other. Only the equal schema name `StockAudit` stopped the OpenAPI generator; two paths alone raise nothing (inventory's merge of `main`).
- **Check.** Search `router.register("<path>"` in all of `apps/api/apps`, and in the open pull requests of parallel modules. Put the module's name in front of a general word: `library-members`, `inventory-stock-audits`.

### L217. An audit `before` is read after the row is locked

- **Mistake.** Staff `:exit` serialized the audit's `before`, then called a service that locked and reloaded the row. A change committed in between appeared in the audit log as part of the exit (library PR B's follow-up, caught in review).
- **Check.** In an action whose service locks a row, take the lock first, read the row again through `get_object()` (L203), then serialize `before`. Test it with a change made between loading and locking.

### L222. A type error is read before it is fixed

- **Mistake.** The pre-push hook says only that mypy failed. The first fix was guessed from the code, changed two files that were not the cause, and was reported as done. The cause was `created_by`, which may be empty, passed to a `pk` lookup (reporting PR C).
- **Check.** Read the message first. The hook's own run leaves it in `apps/api/.mypy_cache/3.14/*.db`, table `files2`, in the row ending `.meta_ex.ff`. `created_by` and `updated_by` are `UUID | None` on every tenant table: handle the empty case before a lookup.

### L223. A live spec works on rows of its own and deletes them even when it fails

- **Mistake:** `reporting-journey.spec.ts` looked for the seeded student on page 1 of a shared class's report, and it and `tenant-isolation.spec.ts` left their saved reports behind. On a stack that stays up, both lists grow until the row a spec needs is on page 2.
- **Check:** in `tests/live/`, a row the spec looks for is run-unique, and the list is searched or filtered down to it first. What the spec creates and the API can delete goes in a fixture's teardown (`savedReportName`) or a `finally`, not in the last step of the test.

### L250. A test reads the real message before it asserts on it

- **Mistake.** Transport PR F's vehicle and route page tests clicked a button named "Retry". `LoadErrorCard` renders `common.retry`, which reads "Try again"; the name came from the message key and the component's comment (review of PR #263).
- **Check.** For every label, button name or message a new test or page object looks up, find the exact text in `messages/en.json` (or the API's message constant). After writing the tests, search the catalogue for each quoted string; one that is not there is test data or a mistake.

### L251. A change that waits for approval leaves the present state running

- **Mistake.** With approval on, asking to move a student to another route ended their current ride at once. A late or rejected request left the child with no transport (transport PR C, caught in review). The same PR approved requests without checking again that the route, campus and enrollment still allowed them.
- **Check.** For each request that replaces something, test the state between the request and the decision, then the rejection. Test that approving re-checks every rule the request was admitted on, and that rejecting still works when one now fails.

### L252. A money rule is tested through cancel, regenerate and mid-year rollout

- **Mistake.** Transport billing was tested forwards only. Cancelling and regenerating the first invoice after a route change billed 3000.00 where 5000.00 was owed, a charge released by a cancelled invoice was never billed again, and switching the module on in December would have charged every month since April (transport PR D, caught in review).
- **Check.** For each rule that prices a period, write the sequence test: bill, change, bill, cancel the first, bill again, and assert the period's total. Add one test that turns the feature on after months were already invoiced. When a second case of the same rule fails, stop fixing cases: put the rule in one pure function, state its invariants, and check them over every short sequence of events (`transport/tests/test_settle_month.py`). Never infer a past fact from amounts ("an invoiced charge exists, so the discount was given"); store it.

### L256. A final record that later entries are checked against needs a correction path

- **Mistake.** Completed maintenance could not change, and each new odometer reading had to fit the older ones. One mistyped reading would have refused every true one after it (transport PR E, caught in review).
- **Check.** When a rule compares new rows with stored ones, enter a wrong row first and ask how the user recovers. Give the one field an audited correction under the same lock and rule.

### L257. A daily notice about today's running reads the school calendar

- **Mistake.** The uncovered-route sweep told managers about routes on weekends and holidays, and its tests would have changed result by weekday (transport PR E, caught in review).
- **Check.** A scheduled notice about today's work skips closed days with one `working_day_map` call, by campus. Its tests set the working week, plus a holiday case and a campus-holiday case.

### L258. A form select ignores an empty change, and a double-click test holds its reply

- **Mistake.** The ride form set the current session at the moment the session list arrived. Radix's hidden native select did not hold that option yet, so it reported `""`, and the default was wiped. Separately, three "sent once" tests used a reply that resolved at once, so the first request had finished before the second click (PR G, first CI run).
- **Check.** `FormSelectField` drops `""`, which no option can hold; give a raw `Select` inside a form the same guard. In a double-click test, keep the request pending until both clicks have landed (`heldReply`).

### L259. A screen that states a fact checks every record the fact rests on

- **Mistake.** The portal told families that a child was "Riding", with a bus and driver, on a route the school had switched off. It named someone who was no longer a driver or whose licence had expired, and said that "the current ride continues" about a ride with an early last day (transport PR H, caught in review). The code read the ride's own status and little else.
- **Check.** For each sentence on the screen, list the records that can make it false (route, vehicle, driver, the replaced ride). Give each one a test in the state that does.

### L260. A money amount goes through `formatMoney`, and a spec reads the format from the screen

- **Mistake.** The portal's fee pages used `formatDecimal` ("3,500") while its ride card and the staff screens used `formatMoney` ("3,500.00"). A live spec expected one text on both, and no test read a fee amount (transport PR H, caught in review).
- **Check.** Search the area you touch for `formatDecimal` on an amount. Before a spec expects a formatted value, open the component that prints it.

### L261. A detail route's query parameter must not share a list filter's name

- **Mistake.** `GET /routes/{id}/manifest?shift=morning` answered 404 for every route that runs both shifts. `get_object()` applies the viewset's list filters, and the routes list also filters by `shift` (transport PR E, caught by CI).
- **Check.** For a detail `GET` with query parameters, compare their names with the viewset's `filterset_class`, `search` and `ordering`. Route it with `filter_backends=[]` when one matches; the tenant and role scope is in `get_queryset()`.

### L262. "Was it looked at already?" asks every process that looks

- **Mistake.** Transport's invoice run settles earlier months again in each later month's run, but it compared a ride only with the invoice of the month being settled. A ride that October's run had found no price for was billed by November's, and changing the part-month rule reopened every settled month (transport PR D review).
- **Check.** When a run skips what an earlier run already decided, list every run that could have decided it, not only the one named after the period. Test three runs in a row with a price set between the second and third, and with a rule changed there.

### L263. A page left open asks again when someone comes back to it

- **Mistake.** "My route" read the riders once, when the card mounted. The app switches `refetchOnWindowFocus` off, so a driver who unlocked the phone the next morning saw yesterday's riders, and the page still offered yesterday's run (transport PR G review).
- **Check.** For a screen about today, set `refetchOnWindowFocus: true` on every query it reads, and work out anything taken from the clock again at the same moment (`focusManager.subscribe`). Test it by dispatching `visibilitychange` and expecting a second read, on a client that has the app's `refetchOnWindowFocus: false` (`src/test-utils.tsx`): with the library's default the test passes without the fix.

### L264. A write marks every list it changes on the server

- **Mistake.** An invoice run and a cancelled invoice both change student charges, and a completed vehicle job files an expense. Each reloaded only its own module, so the other list showed old rows (transport PR G review).
- **Check.** For each write, read the service it calls and list the tables it changes. Invalidate the query module of every list that shows one of them, and assert each module in a test.

### L270. Every assignment of a restricted role names its scope

- **Mistake.** The portal invite called `UserRole.objects.create` without a `scope`. The column defaults to `all`, so an invited parent could read the whole school's records through the API. Seeded accounts had `own`, so every test looked right (Phase 2 exit audit, B1).
- **Check.** Pass `scope=` whenever you create a `UserRole`. Test the endpoint with an account made by the real flow, not one from a factory or a seed. After narrowing a scope, list every key the role holds and check that each model says what `own` means: one that does not returns an empty list, not an error.

### L271. Changing where an account's link goes is giving away what the account holds

- **Mistake.** Role changes were limited to roles the caller could give, but a resent invitation goes to the staff record's current email. Anyone who edits staff records could put their own address on an owner who had not accepted yet, resend, and sign in as owner (staff roles PR A, caught in review).
- **Check.** For each rule about who may give a role, list every other way to obtain it: re-addressing an invitation, a password reset, linking an existing account. Apply the same check there, show who will receive a role given later, and test it with an account that holds more than the caller.

### L272. A test that waits for a lock looks only at its own database

- **Mistake.** Twelve race tests waited on `pg_locks`, which covers the whole server. Under `--parallel`, a test could see another worker's waiter, commit early and pass without proving the lock (PR #309 review).
- **Check.** Inherit `LockWaitMixin` or `RaceMixin` from `core/tenancy/tests/concurrency.py`. A query on `pg_locks` of your own filters by the current database.

### L253. A new file purpose is closed, and a key granted to everyone for their own record is checked against the record

- **Mistake.** `/files` hid only the purposes whose module set `module_gated=True`, and three job files had no registered purpose. Any staff login could download exam papers and whole rosters. `staff.document.view` was given to all staff "for their own", with nothing limiting it to their own (audit C1 and C2, open for three months while new modules copied the default).
- **Check.** Register each purpose with `module_gated=True` and a `:download` in its module, unless every staff member may read the files: then add it to the list in `core/files/tests/test_upload_purposes.py` and say why. For a key that all staff hold for their own record, test a second staff member's record and expect 404, at scope `all`. Before you gate a purpose that was open, search for stored references to its files, such as expense receipts, and keep them opening.

### L273. A count of enrollments leaves out deleted students

- **Mistake.** The close check counted active enrollments with `StudentEnrollment.objects.alive()` alone. A deleted student can keep a live enrollment, so the school would have been asked about a student no screen shows (ADR-0064, caught in review).
- **Check.** A query that counts or lists students through `StudentEnrollment` also filters `student__deleted_at__isnull=True`, with a test that deletes the student and keeps the enrollment.

### L274. A confirm that waits for a read is held by a failed reload too

- **Mistake.** `useYearEndReadiness` held the confirm on `!data`. TanStack Query keeps `data` when a refetch fails (L173), so after a refusal and a failed reload the button was enabled over an answer the server had just denied (caught in review).
- **Check.** Where an action depends on fresh data, ask about `error` as well as `data`, and test a good read followed by a failed one.

### L279. A loop over several models filters only on columns every one of them has

- **Mistake.** The check that fixes a school's currency filtered `deleted_at` on each model in a list. `LedgerEntry` and `StockMovement` are append-only and have no such column, so every currency change would have answered 500 (new-school defaults, caught in review).
- **Check.** For a list of models, look up each one's base (`TenantOwnedModel` or `AppendOnlyTenantModel`) before filtering, and write one test per base where only that model has a row.

### L280. A dashboard test resets its service mocks, never every mock

- **Mistake.** The designations and staff-records tests called `jest.resetAllMocks()` in `beforeEach`. That also wipes the `matchMedia` mock from `jest.setup.ts`, so every test that opened a dialog would have crashed (caught in review).
- **Check.** Call `mockReset()` on the mocked `Services` functions only (`clearMocks` already clears the rest), as `stubTransport` does. `git grep -n resetAllMocks -- apps/dashboard/src` should show no new file.

### L281. A test over the whole repository is green only against the current `main`

- **Mistake:** #323 added a test that lists every scheduled job, and the reporting stack added two jobs. Each pull request was green alone; with both merged, `main` and every open pull request failed.
- **Check:** before asking for a merge, if the pull request adds or changes a test over everything of a kind (jobs, routes, purposes, keys), merge the current `main` into it and wait for CI again.

### L275. A test's starting row is one the code can produce

**Mistake:** The stale-import sweep (#293) found jobs by the file in their payload. Its test made a
`running` job that still held the file, but `claim_import_job` removes the file as the job starts, so
the sweep missed every import whose worker died and the test passed.

**Check:** Bring a row to its state through the service that puts it there (`claim_import_job`), not
by setting columns in a factory.

### L276. A match must remember what it learned, and a filler is not a key

**Mistake:** The student import (#294) linked an ID-less guardian to a row that gave an ID, but did
not keep that ID. The next row with a different ID linked to the same person, so two parents merged,
or not, depending on the row order. A national ID of `N/A` also counted as an ID, so everybody
typed that way was one person.

**Mistake (again, #294).** The fix covered national IDs only. `N/A` as an admission number was still
saved, on a number that cannot be changed afterwards.

**Check:** For any matching key, test the rows in every order (none, first, second), and test a
filler value (`N/A`, `0`, `-`) shared by two different people. Do so for every number column.

### L277. Look somebody up by the same values you save them with

- **Mistake.** The student import saved a guardian with a national ID that another row had given, but looked for an existing guardian with this row's cells only. When an earlier row failed, or somebody added that ID meanwhile, a second person got the same ID (student import PR C review).
- **Check.** Before a create that follows a "does this exist?" lookup, compare the two sets of values field by field. A value added between the lookup and the create belongs in the lookup too. Do every lookup of a transaction before its first insert, and compare a cached match with the locked record before linking it. Test each with the first row refused.

### L278. An approval covers one exact thing, so keep that thing

- **Mistake.** The student import screen (#305) offered "Import" when some check had finished and some file was chosen. A check that finished late could approve another file, a refetch could change the year between check and import, and the kept `File` still pointed at a document the clerk might edit.
- **Check.** For any "check, then confirm" screen, store what was checked (a copy of the bytes, the answers, the job id) in one object and confirm that object only. Test a late answer from an unmounted screen and a refetch between the two steps.

### L290. An assertion must fail when the thing it names is wrong

**Mistake:** Three tests of the student import (#305, #307) passed with their behaviour broken. One
picked a row by a text containing "section", then asserted the row contains "section". One checked
the page for a raw error but not the mocked toast, where it would show. One used `not.toEqual` on a
list, which an empty list also passes.

**Check:** For each assertion, name the wrong value that would still pass: the text used to find the
element, an output that is mocked, an empty list. Then assert the exact value.

### L291. Jobs merged into one share a workspace

- **Mistake.** A plan ran the secret scan before Prettier in one job. gitleaks-action writes `results.sarif` into the workspace, which Prettier would have failed on for every PR (hygiene one-job plan, caught in review).
- **Check.** Before turning jobs into steps, list what each one writes to the workspace, and run the writers after the steps that scan it, or point them at `$RUNNER_TEMP`.

### L292. Taking a key from a default role needs a migration

- **Mistake.** The non-teaching roles kept `students.student.view` and `exams.result.view` from the day the keys were written, and editing `default_roles` alone would have changed new databases only: `sync_default_roles` adds grants and never removes one (ADR-0036). The first migration test also called the live models, whose signals evict the cache, so it would have passed with no eviction in the migration (caught in plan review).
- **Check.** When you narrow `default_roles`, delete the grant from the shared roles in a data migration, and evict the holders' caches there, because historical models send no signals. Run its test on `MigrationLoader(connection).project_state(...)`, with a holder whose keys are already cached. Then search the dashboard for reads the role can no longer make.

### L293. An isolation test needs a foreign record that would show up

- **Mistake.** The cross-tenant test of the invitation list (#335) gave both schools a guardian whose child was not enrolled. Neither could be selected, so the "no foreign guardian in the selection" check would have passed with no isolation at all. It failed in CI only because it also expected the school's own guardian.
- **Check.** In a cross-tenant or scope test, give both sides the same record, one that passes every other filter, and assert that the caller's own one is returned.

### L294. A logged traceback quotes the test's own source lines

- **Mistake.** A test that a log holds no email address (#336) wrote the address in its SQL string. The code hid the error's text, but the logged traceback quotes the test's source line, so the test failed on its own literal.
- **Check.** When a test asserts that a log lacks a value, pass that value in as a variable.

### L295. Wait for a menu to finish opening before clicking inside it

- **Mistake.** `openInGroup` clicked a sidebar link 60 ms after opening its group. Playwright scrolled the half-open group to reach the link, the group kept growing, and the link moved 36 px between mouse-down and mouse-up, so nothing opened (e2e-live run 52184095228). Four earlier runs passed by luck.
- **Check.** When a page object opens an animated container and then clicks inside it, wait for the container's `getAnimations()` to finish first. To diagnose a click that did nothing, compare scroll positions in the trace's `input@` and `after@` snapshots.

### L296. Test a warning again after the user follows its advice

- **Mistake.** The invoice run warned about riders with no fee head, but judged each month as if it had never been invoiced. Once the head was chosen, a repeated run skipped every student and warned about nobody, and no later run billed them (`transport/charges.py`, `billing_notes`).
- **Check.** For every warning or refusal, write the test that does what the message says and then repeats the action. The result must be the problem solved or a message saying what is left, never silence.

### L297. Send a notice after commit with `robust=True`

- **Mistake.** Bill now queued the family's notice with a plain `transaction.on_commit(...)`. The callback runs as the caller's `with tenant_atomic(...)` ends, so with the queue down its error reached the bulk job, which reported an invoice that was already committed as "could not be billed" (`fees_finance/bill_now.py`).
- **Check.** Pass `robust=True` where a failed notice must not fail the work, as `transport/notifications.py` does. Test it in a `TransactionTestCase` with `.delay` raising: under `TestCase` the callback never runs.

### L298. A job does not know who was impersonating its user

- **Mistake.** Bulk Bill now wrote each invoice's audit row from the worker, where no impersonation is bound, so `impersonated_by` was empty although the one-student action records the operator (`fees_finance/bill_now.py`, review of #358).
- **Check.** A job that writes audit rows stores the operator's id in its payload at request time, from `get_current_impersonation()` and never from the body, and passes it to `record_system_audit(impersonated_by=...)`. Test it with an impersonation token on the request and nothing bound when the task runs.

### L300. Changing what a report accepts breaks what was saved before

- **Mistake.** The plan to take the date off the aging report listed seven places that read a stored configuration and missed an eighth: copying a saved report sends the stored one through the same check as a request, so every copy of an old report would have been a 422 (found while building ADR-0075).
- **Check.** When a stored configuration's rules change, follow each stored value (`SavedReport.config`, `ReportDelivery.config`, an export job's payload) to everything that reads it, not only the callers of the parser. Test each with a value stored under the old rule: run, copy, schedule, sweep, delivery, queued export, download.

### L306. A report that counts passes uses the rule that decides them

- **Mistake.** `reports.subject_performance` had its own SQL for a pass and compared only the theory, while `processing.compute` also fails a student on the practical, so the report's pass rate was higher than the results (late-modules audit, m14). The first fix shared the pass rule but not which rows count, so drafts were still in (caught in review).
- **Check.** Before a query decides an outcome (passed, overdue, unpaid), find the code that decides it for real. Put the SQL form beside that rule and test both on the same rows, a null and each optional field included. Share the filter on which rows count too.

### L307. "Can still use it" and "may be told" both start with opening the page

- **Mistake.** An overseer could delete a schedule only when its owner had lost the export keys, and its notices went to any active owner. Someone who had lost the schedule keys, or was only a guardian now, kept the schedule locked and got notices whose link opens nothing (late-modules audit, m16 and m17, caught in review).
- **Check.** For a rule about whether a person can still use a record, read the viewset: the key `get_queryset` needs, then the key of each action. Send a notice only to people who hold the key of the page it links to. Grant tests the full set of keys, never the one under test alone.

### L322. Every refusal of a sign-in must hash the same number of times

- **Mistake.** `IdentifierBackend` hashed once for an unknown address but twice for a wrong password on a real account, because the "nobody matched" branch ran the dummy hash as well. The first lockout plan then skipped the hash for a locked account and hashed under the row lock (caught in plan review). Each difference shows in the response time which addresses exist.
- **Check.** For any endpoint that must not reveal an account, list its refusals and count the slow calls (hash, email, provider) on each. Test the count per path, by patching the hasher's `encode`, as `HashCountTests` does. Hash before you lock a row, then read the row again under the lock. `User.check_password` also saves an upgraded hash, which locks the row: use `verify_password` and upgrade later.

### L299. A test's dates must work on the 1st of the month

- **Mistake.** A staff history test wrote attendance on the 1st, 2nd and 3rd of the current month, and the timeline stops at today. It passed from the 3rd of each month on, and turned `main` red on 1 January 2027 (fixed in #373).
- **Check.** For a test that builds dates from today, ask what it does on the 1st, on the last day and in January. Where the code leaves out the future, use a month that has ended, or freeze the date.

### L326. A rule that starts refusing an input breaks the tests that used it

- **Mistake.** `:bulk-mark` began to refuse every locked day (ADR-0081). One test in the same file as an edited one still marked a date 210 days back and expected 200 (`test_register_api.py`, caught in review). The register screen also kept a sentence written for the old refusal, "Submit again to save the rest", under the new one.
- **Check.** When an endpoint starts refusing something it accepted, search for every caller and test of that endpoint, not for the name of the rule, and check the input each one sends. Then read the text each screen adds to that status code, and ask whether it is true for the new reason too.

### L327. Requests in an array literal have all started

- **Mistake.** A live test looped over `[client.get(...), client.post(...)]` and awaited each refusal in turn. Both requests had already gone out, the second failed while the first was being awaited, and Node reported it as unhandled: "ApiError: Not found", with no line of the test named (`attendance-marking.spec.ts`, run 53195785166).
- **Check.** Await each call that is expected to fail where it is made, or put functions in the array, not promises.

## 4. Adding a lesson

1. Number it next (`L14`) and give it a short title that states the rule.
2. Write **Mistake** (what happened, with the file, commit or PR) and **Check** (what to do, concrete enough to run). Two to four lines each.
3. Add it to the §2 checklist if it applies to every hand-back.
4. If it overlaps an existing lesson, extend that one instead.
5. If a lint rule, CI job or test now catches it, delete the lesson and link the check from [`tooling.md`](tooling.md) instead.
