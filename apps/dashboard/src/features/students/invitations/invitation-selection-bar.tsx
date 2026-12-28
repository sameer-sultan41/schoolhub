"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Send } from "lucide-react";

import { MAX_GUARDIANS_PER_SEND } from "@/services/modules/guardian-invitations/guardian-invitations-constant";

export interface InvitationSelectionBarProps {
  count: number;
  /** How many the filters match, offered once the page is fully ticked; null when all are. */
  selectable: number | null;
  onSelectAll: () => void;
  isSelectingAll: boolean;
  onClear: () => void;
  onInvite: () => void;
  /** Another batch is still being sent. */
  isBusy: boolean;
}

export function InvitationSelectionBar({
  count,
  selectable,
  onSelectAll,
  isSelectingAll,
  onClear,
  onInvite,
  isBusy,
}: InvitationSelectionBarProps) {
  const t = useTranslations("students.invitations.selection");
  const isTooMany = selectable !== null && selectable > MAX_GUARDIANS_PER_SEND;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span role="status" className="text-sm text-muted-foreground">
        {t("count", { count })}
      </span>
      {selectable !== null && !isTooMany && (
        <Button variant="outline" size="sm" disabled={isSelectingAll} onClick={onSelectAll}>
          {t("selectAll", { count: selectable })}
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={onClear}>
        {t("clear")}
      </Button>
      <Button size="sm" disabled={isBusy || isSelectingAll} onClick={onInvite}>
        <Send aria-hidden="true" />
        {t("invite", { count })}
      </Button>
      {isTooMany && (
        <p className="basis-full text-sm text-muted-foreground">
          {t("tooMany", { max: MAX_GUARDIANS_PER_SEND })}
        </p>
      )}
      {isBusy && <p className="basis-full text-sm text-muted-foreground">{t("busy")}</p>}
    </div>
  );
}
