import type { ApiSchemas } from "@schoolhub/api-client";
import { z } from "zod";

/**
 * The approval chain every module's settings and records share (HR leave, certificates): its
 * types, limits, rules and form mapping, mirroring `core/approvals/chain.py`. The editor is
 * `src/components/chain-editor/`; each module supplies its own roles.
 */

/** The generated wire shapes (ADR-0017). */
export type ChainStep = ApiSchemas["ChainStep"];
export type ChainStepKind = ApiSchemas["ApprovalStepKindEnum"];

/** One step as the chain editor holds it: a role step's role, or `""` for none yet. */
export interface ChainStepFormValue {
  kind: ChainStepKind;
  role_id: string;
}

/** Why a chain cannot be saved; `null` when it can. */
export type ChainProblem =
  "empty" | "tooMany" | "reportsToNotAllowed" | "reportsToNotFirst" | "roleMissing";

/** `allowReportsTo` is false where the subject has no manager. Defaults to true, as the server's
 * `validate_chain` does. */
export interface ChainRules {
  allowReportsTo?: boolean;
}

/** The chain's step kinds; `reports_to` may only be the first (hr-leave §7, decision 2). */
const STEP_KIND_SET: Record<ChainStepKind, true> = { reports_to: true, role: true, any: true };
export const CHAIN_STEP_KINDS = Object.keys(STEP_KIND_SET) as ChainStepKind[];
export const CHAIN_FIRST_ONLY_KIND: ChainStepKind = "reports_to";
export const CHAIN_ROLE_KIND: ChainStepKind = "role";
export const CHAIN_ANY_KIND: ChainStepKind = "any";
/** `MIN_CHAIN_STEPS` / `MAX_CHAIN_STEPS` (`core/approvals/chain.py`). */
export const CHAIN_MIN_STEPS = 1;
export const CHAIN_MAX_STEPS = 5;

/** One chain step as the form holds it. */
export const chainStepFormSchema = z.object({
  kind: z.enum(CHAIN_STEP_KINDS as [ChainStepKind, ...ChainStepKind[]]),
  role_id: z.string(),
});

/** The kinds a step may take at `index`: `reports_to` only as the first step, where allowed. */
export function chainKindsAt(
  index: number,
  { allowReportsTo = true }: ChainRules = {},
): ChainStepKind[] {
  return index === 0 && allowReportsTo
    ? CHAIN_STEP_KINDS
    : CHAIN_STEP_KINDS.filter((kind) => kind !== CHAIN_FIRST_ONLY_KIND);
}

/** Why the chain cannot be saved, mirroring `core/approvals/chain.py::validate_chain`; `null`
 * when it can. */
export function chainProblem(
  steps: readonly ChainStepFormValue[],
  { allowReportsTo = true }: ChainRules = {},
): ChainProblem | null {
  if (steps.length < CHAIN_MIN_STEPS) return "empty";
  if (steps.length > CHAIN_MAX_STEPS) return "tooMany";
  if (!allowReportsTo && steps.some((step) => step.kind === CHAIN_FIRST_ONLY_KIND)) {
    return "reportsToNotAllowed";
  }
  if (steps.some((step, index) => index > 0 && step.kind === CHAIN_FIRST_ONLY_KIND)) {
    return "reportsToNotFirst";
  }
  if (steps.some((step) => step.kind === CHAIN_ROLE_KIND && step.role_id === "")) {
    return "roleMissing";
  }
  return null;
}

/** Whether swapping steps `from` and `to` keeps `reports_to` first (or absent). */
export function canMoveChainStep(
  steps: readonly ChainStepFormValue[],
  from: number,
  to: number,
): boolean {
  if (to < 0 || to >= steps.length) return false;
  const moved = [...steps];
  const [step] = moved.splice(from, 1);
  if (!step) return false;
  moved.splice(to, 0, step);
  return chainProblem(moved) !== "reportsToNotFirst";
}

/** A stored chain as the editor's steps. */
export function chainToFormSteps(
  chain: readonly ChainStep[] | null | undefined,
): ChainStepFormValue[] {
  return (chain ?? []).map((step) => ({ kind: step.kind, role_id: step.role_id ?? "" }));
}

/** The editor's steps as the API's chain: a role id only on a role step. */
export function toChainBody(steps: readonly ChainStepFormValue[]): ChainStep[] {
  return steps.map((step) =>
    step.kind === CHAIN_ROLE_KIND
      ? { kind: step.kind, role_id: step.role_id }
      : { kind: step.kind },
  );
}
