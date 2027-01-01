"use client";

import { useTranslations } from "next-intl";

import { isOwnGrant } from "@/features/fees/shared/grant-decision";
import type { DiscountRecord } from "@/services";

export interface GrantStatusNoteProps {
  grant: Pick<DiscountRecord, "requested_by" | "decision_note">;
  isUndecided: boolean;
  currentUserId: string | undefined;
}

/** Under a grant's status: who has to act on a waiting one the viewer added, or why it was rejected. */
export function GrantStatusNote({ grant, isUndecided, currentUserId }: GrantStatusNoteProps) {
  const t = useTranslations("fees");
  const text =
    isUndecided && isOwnGrant(grant, currentUserId)
      ? t("grants.decision.waiting")
      : grant.decision_note && t("grants.decision.note", { note: grant.decision_note });
  if (!text) return null;
  return (
    <span className="block max-w-64 text-xs whitespace-normal text-muted-foreground">{text}</span>
  );
}
