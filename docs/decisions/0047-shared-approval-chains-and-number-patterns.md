# 0047. Approval chains and number patterns are shared from `core/`; each module keeps its own approvals table and counters

- **Status:** Accepted
- **Date:** 2026-12-22
- **Enforced by:** `core/approvals/tests/test_chain.py` and `test_approvers.py`, `hr_leave/leave_policies/tests/test_chain.py` (the step rules), `core/tenancy/tests/test_number_patterns.py`, and `test_existing_counter_continues_after_the_move` in `fees_finance`, `communication/notices`, `staff_management/staff` and `student_management`

## Context

The certificates module needs a configurable approval chain and a serial number pattern. Both
already existed inside other modules:

- hr-leave stores a chain as JSON (`reports_to`, `role`, `any`; 1 to 5 steps) and validates it in
  `leave_policies/chain.py` ([ADR-0044](0044-hr-leave-approval-chains-balances-and-detectors.md)).
- Fees, notices, staff and student each had their own copy of the number-pattern code. The rule of
  three ([repo-structure §5](../02-architecture/repo-structure.md)) was already broken.

Another app may import only a module's `models` and `services`
([ADR-0013](0013-cross-app-dependencies.md)), and `core/` imports no app.

## Decision

1. **`core/approvals/` holds the generic half of a chain:** the step kinds, `validate_chain`,
   `assignable_roles`, and `approver_for(user_id, permission=...)`, which loads one user's scopes
   and roles for a named approve key. Which chain applies, and what a decision does, stay in the
   module.
2. **Each module keeps its own approvals table and engine.** hr-leave keeps `leave_approvals`;
   certificates get `certificate_approvals`.
3. **`reports_to` is optional per caller** (`allow_reports_to`). A student has no manager, so
   certificates accept the step only on templates whose subject is staff, and never in the
   tenant's default chain.
4. **`core/tenancy/number_patterns.py` holds pattern validation, the counter series and
   rendering,** on top of `core/tenancy/sequences.py`. Each caller keeps its settings key, default
   pattern, error field, counter scope and allocation functions. The series strings are unchanged,
   so live counters continue.
5. **Two differences between the old copies stay as parameters.** `require_seq`: fees and notices
   refuse a pattern without `{seq}`, staff and student accept one. `strict`: staff and student
   refuse any malformed token, fees and notices refuse only unknown names. Tightening the second
   pair could refuse a pattern a school has already saved.
6. **Certificate serials** use the tokens `{session}`, `{year}` and `{seq}`, with
   `{PREFIX}/{session}/{seq:05d}` as the default, where the prefix is a fixed text for the certificate's category.

## Alternatives considered

- **Import hr-leave's chain code from certificates.** Rejected: ADR-0013 does not allow it, and
  certificates would depend on the HR module.
- **Copy the chain validator.** Rejected: two validators for one JSON shape would drift, and the
  dashboard's chain editor needs one shape.
- **One shared approvals table.** Rejected: a generic foreign key loses the database-enforced link
  to the request, and `leave_approvals` would need a data migration.
- **A single approval step for certificates.** Rejected by the product owner, who chose chains.
- **A fifth copy of the numbering code.** Rejected: the four copies had already diverged.

## Consequences

- The API enum `LeaveApprovalStepKindEnum` is now `ApprovalStepKindEnum`; its values are unchanged.
- A change to the chain rules affects every module that stores a chain.
- A change to `series_for` restarts live numbering, so the per-module counter tests pin the exact
  stored strings.
- A new module that numbers documents or runs approvals starts from these two packages.
