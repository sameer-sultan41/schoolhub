"use client";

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

import type { ApproverRoleRecord, ChainStepFormValue } from "@/services";
import {
  CHAIN_MAX_STEPS,
  CHAIN_ROLE_KIND,
} from "@/services/modules/leave-policies/leave-policies-constant";
import {
  canMoveChainStep,
  chainKindsAt,
} from "@/services/modules/leave-policies/leave-policies-helper";

export interface ChainEditorProps {
  value: readonly ChainStepFormValue[];
  onChange: (steps: ChainStepFormValue[]) => void;
  /** The roles a role step may name (`approver-roles`). */
  roles: readonly ApproverRoleRecord[];
  /** The roles could not be read: a role step cannot be chosen. */
  rolesUnavailable?: boolean;
  disabled?: boolean;
}

/**
 * An approval chain's ordered steps. `reports_to` is offered only to the first step, and no move
 * can put it lower; a role step names a role by id. 1-5 steps, the server's own limits.
 */
export function ChainEditor({
  value,
  onChange,
  roles,
  rolesUnavailable = false,
  disabled = false,
}: ChainEditorProps) {
  const t = useTranslations("hr.chain");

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
    onChange([...value, { kind: CHAIN_ROLE_KIND, role_id: "" }]);
  };

  return (
    <div className="space-y-2">
      <ol className="space-y-2" aria-label={t("label")}>
        {value.map((step, index) => {
          const position = index + 1;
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
                <SelectTrigger className="w-full sm:w-44" aria-label={t("kindLabel", { position })}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {chainKindsAt(index).map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {t(`kinds.${kind}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {step.kind === CHAIN_ROLE_KIND && (
                <Select
                  value={step.role_id}
                  disabled={disabled || rolesUnavailable}
                  onValueChange={(roleId) => {
                    update(index, { kind: step.kind, role_id: roleId });
                  }}
                >
                  <SelectTrigger
                    className="w-full sm:w-48"
                    aria-label={t("roleLabel", { position })}
                  >
                    <SelectValue placeholder={t("rolePlaceholder")} />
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
