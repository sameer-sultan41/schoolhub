"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Archive, Pencil, RotateCcw, SearchX, Undo2, UserPlus } from "lucide-react";

import { ReasonDialog } from "@/features/fees/shared/reason-dialog";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type AssetAssignmentRecord, type AssetRecord } from "@/services";
import { ASSET_ASSIGNMENTS_RESOURCE } from "@/services/modules/inventory/asset-assignments/asset-assignments-constant";
import { ASSET_REASON_MAX } from "@/services/modules/inventory/assets/assets-constant";
import { isActionAllowed } from "@/services/modules/inventory/assets/assets-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { AssetFormDialog } from "./asset-form-dialog";
import { AssignAssetsDialog } from "./assign-assets-dialog";
import { PrintLabelsButton } from "./print-labels-button";
import { ReturnAssetDialog } from "./return-asset-dialog";

/** The actions that ask for a reason, and what each sends. */
const REASON_ACTIONS = {
  dispose: (id: string, reason: string) => Services.assets.disposeAsset(id, "disposed", reason),
  markLost: (id: string, reason: string) => Services.assets.disposeAsset(id, "lost", reason),
  recover: (id: string, reason: string) => Services.assets.recoverAsset(id, reason),
};
type ReasonAction = keyof typeof REASON_ACTIONS;
type OpenDialog = "edit" | "assign" | ReasonAction | null;

const REASON_FIELDS = ["reason"] as const;

/** The asset page's actions, each shown only to its key and from a status that allows it. */
export function AssetActions({ asset }: { asset: AssetRecord }) {
  const t = useTranslations("inventory.assets");
  const tCommon = useTranslations("common");
  const { data: user } = useCurrentUser();
  const [dialog, setDialog] = useState<OpenDialog>(null);
  // Held while its dialog is open: a refused return reads the assignment again, and may find none.
  const [returning, setReturning] = useState<AssetAssignmentRecord | null>(null);
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);

  const canUpdate = hasPermission(user, "inventory.asset.update");
  const canAssign = hasPermission(user, "inventory.asset.assign");
  const canDispose = hasPermission(user, "inventory.asset.dispose");

  // The assignment, not the status, says whether there is something to return: an asset under
  // repair can still be assigned.
  const activeParams = { page: 1, pageSize: 1, assetId: asset.id, status: "active" as const };
  const active = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, ASSET_ASSIGNMENTS_RESOURCE, activeParams),
    queryFn: () => Services.assetAssignments.fetchAssignmentPage(activeParams),
    enabled: canAssign,
  });
  const assignment = active.data?.items[0];

  const tag = asset.asset_tag ?? "";
  const reasonAction =
    dialog !== null && dialog in REASON_ACTIONS ? (dialog as ReasonAction) : null;
  const onOpenChange = (open: boolean) => {
    if (!open) setDialog(null);
  };
  const open = (next: OpenDialog) => () => {
    setDialog(next);
  };

  return (
    <>
      {canUpdate && (
        <>
          <Button variant="outline" onClick={open("edit")}>
            <Pencil aria-hidden="true" />
            {tCommon("edit")}
          </Button>
          <PrintLabelsButton assetIds={[asset.id]} label={t("actions.printLabel")} />
        </>
      )}
      {canAssign && isActionAllowed("assign", asset.status) && (
        <Button variant="primary" onClick={open("assign")}>
          <UserPlus aria-hidden="true" />
          {t("actions.assign")}
        </Button>
      )}
      {canAssign && assignment && (
        <Button
          variant="primary"
          onClick={() => {
            setReturning(assignment);
          }}
        >
          <Undo2 aria-hidden="true" />
          {t("actions.return")}
        </Button>
      )}
      {canAssign && active.isError && asset.holder_name && (
        <Button
          variant="outline"
          onClick={() => {
            void active.refetch();
          }}
        >
          <RotateCcw aria-hidden="true" />
          {t("actions.retryReturn")}
        </Button>
      )}
      {canDispose && isActionAllowed("recover", asset.status) && (
        <Button variant="outline" onClick={open("recover")}>
          <RotateCcw aria-hidden="true" />
          {t("actions.recover")}
        </Button>
      )}
      {canDispose && isActionAllowed("markLost", asset.status) && (
        <Button variant="outline" onClick={open("markLost")}>
          <SearchX aria-hidden="true" />
          {t("actions.markLost")}
        </Button>
      )}
      {canDispose && isActionAllowed("dispose", asset.status) && (
        <Button variant="destructive" onClick={open("dispose")}>
          <Archive aria-hidden="true" />
          {t("actions.dispose")}
        </Button>
      )}
      {dialog === "edit" && <AssetFormDialog open onOpenChange={onOpenChange} record={asset} />}
      {dialog === "assign" && <AssignAssetsDialog assets={[asset]} onOpenChange={onOpenChange} />}
      {returning && (
        <ReturnAssetDialog
          assignment={returning}
          onOpenChange={(isOpen) => {
            if (!isOpen) setReturning(null);
          }}
        />
      )}
      {reasonAction && (
        <ReasonDialog
          open
          onOpenChange={onOpenChange}
          title={t(`${reasonAction}.title`, { tag })}
          intro={t(`${reasonAction}.intro`)}
          reasonLabel={t("reason")}
          reasonMax={ASSET_REASON_MAX}
          submitLabel={t(`${reasonAction}.submit`)}
          doneMessage={t(`${reasonAction}.done`, { tag })}
          queryModule={INVENTORY_QUERY_MODULE}
          action={(reason) => REASON_ACTIONS[reasonAction](asset.id, reason)}
          onError={invalidateInventory}
          knownFields={REASON_FIELDS}
        />
      )}
    </>
  );
}
