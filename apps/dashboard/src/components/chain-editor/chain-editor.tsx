"use client";

import { useId, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  Alert,
  AlertDescription,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@schoolhub/ui";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";

import {
  canMoveChainStep,
  CHAIN_ANY_KIND,
  CHAIN_FIRST_ONLY_KIND,
  CHAIN_MAX_STEPS,
  CHAIN_ROLE_KIND,
  chainKindsAt,
  type ChainStepFormValue,
} from "@/lib/approval-chain";

/** A role a step may name, whichever module's `approver-roles` it came from. */
export interface ChainRole {
  id: string;
  name: string;
}

export interface ChainEditorProps {
  value: readonly ChainStepFormValue[];
  onChange: (steps: ChainStepFormValue[]) => void;
  /** The roles a role step may name, from the caller's own `approver-roles` endpoint. */
  roles: readonly ChainRole[];
  /** The roles could not be read: a role step cannot be chosen. */
  rolesUnavailable?: boolean;
  /** The viewer may not read role names: a role step says so and stays as it is, and no new one is
   * offered. */
  rolesHidden?: boolean;
  /** False where the subject has no manager: `reports_to` is not offered, and a stored one is
   * reported on its step, never dropped. */
  allowReportsTo: boolean;
  /** A short note shown with an allowed `reports_to` step. */
  reportsToNote?: ReactNode;
  disabled?: boolean;
}

/**
 * An approval chain's ordered steps. `reports_to` is offered only to the first step, where the
 * caller allows it, and no move can put it lower; a role step names a role by id. 1-5 steps, the server's own limits.
 */
export function ChainEditor({
  value,
  onChange,
  roles,
  rolesUnavailable = false,
  rolesHidden = false,
  allowReportsTo,
  reportsToNote,
  disabled = false,
}: ChainEditorProps) {
  const t = useTranslations("approvalChain");
  const hintId = useId();

  const update = (index: number, step: ChainStepFormValue) => {
    onChange(value.map((current, i) => (i === index ? step : current)));
  };
  const move = (from: number, to: number) => {
    const next = [...value];
    const [step] = next.splice(from, 1);
    if (step) next.splice(to, 0, step);
    onChange(next);
  };
  const remove = (index: number) => {
    onChange(value.filter((_, i) => i !== index));
  };
  const add = () => {
    onChange([...value, { kind: rolesHidden ? CHAIN_ANY_KIND : CHAIN_ROLE_KIND, role_id: "" }]);
  };

  return (
    <div className="space-y-2">
      <ol className="space-y-2" aria-label={t("label")}>
        {value.map((step, index) => {
          const position = index + 1;
          const kinds = chainKindsAt(index, { allowReportsTo }).filter(
            (kind) => !rolesHidden || kind !== CHAIN_ROLE_KIND || step.kind === kind,
          );
          const isReportsTo = step.kind === CHAIN_FIRST_ONLY_KIND;
          const isRefused = isReportsTo && !allowReportsTo;
          const hint = isRefused ? t("reportsToNotAllowed") : isReportsTo && reportsToNote;
          const stepHintId = `${hintId}-${String(index)}`;
          return (
            <li
              // Steps carry no id; the position is the identity the editor reorders by.
              key={index}
              className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2"
            >
              <span className="w-6 text-sm text-muted-foreground">{position}.</span>
              <Select
                value={step.kind}
                disabled={disabled}
                onValueChange={(kind) => {
                  update(index, { kind: kind as ChainStepFormValue["kind"], role_id: "" });
                }}
              >
                <SelectTrigger
                  className="w-full sm:w-44"
                  aria-label={t("kindLabel", { position })}
                  aria-invalid={isRefused || undefined}
                  aria-describedby={hint ? stepHintId : undefined}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {/* A refused stored kind stays listed, disabled, so the trigger can name it. */}
                  {isRefused && (
                    <SelectItem value={step.kind} disabled>
                      {t(`kinds.${step.kind}`)}
                    </SelectItem>
                  )}
                  {kinds.map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {t(`kinds.${kind}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {step.kind === CHAIN_ROLE_KIND && (
                <Select
                  // `""` lets the trigger show its placeholder: an id with no option shows nothing.
                  value={rolesHidden ? "" : step.role_id}
                  disabled={disabled || rolesUnavailable || rolesHidden}
                  onValueChange={(roleId) => {
                    update(index, { kind: step.kind, role_id: roleId });
                  }}
                >
                  <SelectTrigger
                    className="w-full sm:w-48"
                    aria-label={t("roleLabel", { position })}
                  >
                    <SelectValue placeholder={t(rolesHidden ? "roleHidden" : "rolePlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {roles.map((role) => (
                      <SelectItem key={role.id} value={role.id}>
                        {role.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <div className="ms-auto flex gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  mode="icon"
                  size="sm"
                  aria-label={t("moveUp", { position })}
                  disabled={disabled || !canMoveChainStep(value, index, index - 1)}
                  onClick={() => {
                    move(index, index - 1);
                  }}
                >
                  <ArrowUp aria-hidden />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  mode="icon"
                  size="sm"
                  aria-label={t("moveDown", { position })}
                  disabled={disabled || !canMoveChainStep(value, index, index + 1)}
                  onClick={() => {
                    move(index, index + 1);
                  }}
                >
                  <ArrowDown aria-hidden />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  mode="icon"
                  size="sm"
                  aria-label={t("remove", { position })}
                  disabled={disabled}
                  onClick={() => {
                    remove(index);
                  }}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
              {hint && (
                <p
                  id={stepHintId}
                  role={isRefused ? "alert" : undefined}
                  className={
                    isRefused
                      ? "basis-full text-xs text-destructive"
                      : "basis-full text-xs text-muted-foreground"
                  }
                >
                  {hint}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {rolesUnavailable && (
        <Alert variant="warning">
          <AlertDescription>{t("rolesUnavailable")}</AlertDescription>
        </Alert>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || value.length >= CHAIN_MAX_STEPS}
        onClick={add}
      >
        <Plus aria-hidden />
        {t("add")}
      </Button>
    </div>
  );
}
