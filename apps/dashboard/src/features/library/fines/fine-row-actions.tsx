"use client";

import { useTranslations } from "next-intl";

import { RowTextAction } from "@/features/library/shared/row-text-action";
import type { StaffLibraryFineRecord } from "@/services";
import { isAccruing, isUnpriced } from "@/services/modules/library/fines/library-fines-helper";

export interface FineActionsOptions {
  /** The signed-in user, who may not waive a fine whose amount they set. */
  viewerId: string | undefined;
  canEdit: boolean;
  canPost: boolean;
  canWaive: boolean;
  onEdit: (fine: StaffLibraryFineRecord) => void;
  onPost: (fine: StaffLibraryFineRecord) => void;
  onWaive: (fine: StaffLibraryFineRecord) => void;
}

/** The id of the note saying why some of a fine's actions are disabled. */
export const fineNoteId = (fineId: string) => `fine-${fineId}-note`;

/** A pending fine's actions; any other status has none here. All wait while an overdue fine is not
 * final, and Post waits for an amount. The API enforces every rule again. */
export function FineRowActions({
  fine,
  viewerId,
  canEdit,
  canPost,
  canWaive,
  onEdit,
  onPost,
  onWaive,
}: FineActionsOptions & { fine: StaffLibraryFineRecord }) {
  const t = useTranslations("library");
  if (fine.status !== "pending") return null;

  const names = { title: fine.book_title, name: fine.member_name };
  const waiting = isAccruing(fine);
  const cannotPost = waiting || isUnpriced(fine);
  const noteId = fineNoteId(fine.id);
  const describedBy = waiting ? noteId : undefined;
  return (
    <div className="flex items-center gap-1">
      {canEdit && (
        <RowTextAction
          text={t("fines.actions.edit")}
          label={t("fines.actions.editRow", names)}
          disabled={waiting}
          describedBy={describedBy}
          onClick={() => {
            onEdit(fine);
          }}
        />
      )}
      {canPost && (
        <RowTextAction
          text={t("fines.actions.post")}
          label={t("fines.actions.postRow", names)}
          disabled={cannotPost}
          describedBy={cannotPost ? noteId : undefined}
          onClick={() => {
            onPost(fine);
          }}
        />
      )}
      {canWaive && fine.assessed_by_id !== viewerId && (
        <RowTextAction
          destructive
          text={t("fines.actions.waive")}
          label={t("fines.actions.waiveRow", names)}
          disabled={waiting}
          describedBy={describedBy}
          onClick={() => {
            onWaive(fine);
          }}
        />
      )}
    </div>
  );
}
