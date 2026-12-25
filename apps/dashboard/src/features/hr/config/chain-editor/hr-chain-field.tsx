"use client";

import type { FieldValues } from "react-hook-form";

import {
  FormChainField,
  type FormChainFieldProps,
} from "@/components/chain-editor/form-chain-field";
import { useApproverRoles } from "./use-approver-roles";

export type HrChainFieldProps<TFieldValues extends FieldValues> = Pick<
  FormChainFieldProps<TFieldValues>,
  "form" | "name" | "label" | "disabled"
>;

/** The shared chain field for staff leave: HR's approver roles, and "Their manager" allowed. */
export function HrChainField<TFieldValues extends FieldValues>(
  props: HrChainFieldProps<TFieldValues>,
) {
  const roles = useApproverRoles();
  return (
    <FormChainField
      {...props}
      roles={roles.data ?? []}
      rolesUnavailable={roles.isError}
      allowReportsTo
    />
  );
}
