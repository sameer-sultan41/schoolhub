"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useFieldArray, type UseFormReturn } from "react-hook-form";
import {
  Alert,
  Button,
  Checkbox,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
  Label,
  Skeleton,
} from "@schoolhub/ui";
import { Plus, Trash2 } from "lucide-react";

import { LoadErrorCard } from "@/components/load-error-card";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type ApproverRole } from "@/services";
import {
  APPROVAL_TIERS_MAX,
  APPROVER_ROLES_RESOURCE,
} from "@/services/modules/inventory/inventory-settings/inventory-settings-constant";
import { emptyApprovalTier } from "@/services/modules/inventory/inventory-settings/inventory-settings-helper";
import type { InventorySettingsFormValues } from "@/services/modules/inventory/inventory-settings/inventory-settings.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { ChecklistField } from "@/features/inventory/shared/checklist-field";

type SettingsForm = UseFormReturn<InventorySettingsFormValues>;

interface TierRowProps {
  form: SettingsForm;
  index: number;
  /** The last tier takes any higher total, so it has no limit input. */
  isLast: boolean;
  canUpdate: boolean;
  /** `undefined` while the list loads or after it failed: the stored roles are then untouched. */
  roles: readonly ApproverRole[] | undefined;
  onRemove: () => void;
}

/** One tier: the highest total it covers and the roles that may approve it. */
function TierRow({ form, index, isLast, canUpdate, roles, onRemove }: TierRowProps) {
  const t = useTranslations("inventory.settings.tiers");
  const row = index + 1;

  return (
    <li className="space-y-3 rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{t("row", { index: row })}</p>
        {canUpdate && (
          <Button
            type="button"
            variant="ghost"
            mode="icon"
            size="sm"
            aria-label={t("remove", { index: row })}
            title={t("remove", { index: row })}
            onClick={onRemove}
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </Button>
        )}
      </div>
      {isLast ? (
        <p className="text-sm text-muted-foreground">{t("noLimit")}</p>
      ) : (
        <FormField
          control={form.control}
          name={`po_approval_tiers.${index}.up_to`}
          // Each limit is checked against the one before it, so the others are checked again.
          rules={{ deps: "po_approval_tiers" }}
          render={({ field }) => (
            <FormItem className="max-w-xs">
              <FormLabel>{t("upTo")}</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  inputMode="decimal"
                  aria-label={t("upToName", { index: row })}
                  disabled={!canUpdate}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      )}
      {roles && (
        <ChecklistField
          form={form}
          name={`po_approval_tiers.${index}.role_ids`}
          label={t("roles")}
          groupLabel={t("rolesName", { index: row })}
          options={roles}
          unlistedName={t("unavailableRole")}
          disabled={!canUpdate}
        />
      )}
    </li>
  );
}

export interface ApprovalTiersFieldProps {
  form: SettingsForm;
  canUpdate: boolean;
  /** The stored tiers cannot be used, so orders above the auto-approve limit are refused. */
  isMalformed: boolean;
  /** Set while the saved tiers are no longer the ones this form started from: loads them. */
  onLoadSaved?: () => void;
}

/**
 * The purchase order approval tiers, lowest limit first; the last one has none. Only roles that
 * may approve orders are offered. A stored role no longer among them shows as unavailable, never
 * as its id, and can be unticked.
 */
export function ApprovalTiersField({
  form,
  canUpdate,
  isMalformed,
  onLoadSaved,
}: ApprovalTiersFieldProps) {
  const t = useTranslations("inventory.settings.tiers");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "po_approval_tiers",
  });
  const roles = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, APPROVER_ROLES_RESOURCE),
    queryFn: () => Services.inventorySettings.fetchApproverRoles(),
  });

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-medium">{t("title")}</h3>
        <p className="text-sm text-muted-foreground">{t("hint", { max: APPROVAL_TIERS_MAX })}</p>
      </div>
      {onLoadSaved && (
        <>
          <Alert variant="warning" appearance="light">
            {t("outdated")}
          </Alert>
          <Button type="button" variant="outline" onClick={onLoadSaved}>
            {t("loadSaved")}
          </Button>
        </>
      )}
      {isMalformed && (
        <Alert variant="warning" appearance="light">
          {t("malformed")}
        </Alert>
      )}
      {roles.data?.isTruncated && (
        <Alert variant="warning" appearance="light">
          {t("rolesTruncated", { count: roles.data.items.length.toLocaleString(locale) })}
        </Alert>
      )}
      {roles.isPending && <Skeleton className="h-9 w-full" />}
      {roles.isError && !roles.data && (
        <LoadErrorCard
          message={resolveErrorMessage(roles.error, tErrors, t("rolesLoadError"))}
          onRetry={() => {
            void roles.refetch();
          }}
        />
      )}
      {roles.data?.items.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("noRoles")}</p>
      )}
      {fields.length === 0 ? (
        !isMalformed && <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ol className="space-y-3">
          {fields.map((item, index) => (
            <TierRow
              key={item.id}
              form={form}
              index={index}
              isLast={index === fields.length - 1}
              canUpdate={canUpdate}
              roles={roles.data?.items}
              onRemove={() => {
                remove(index);
              }}
            />
          ))}
        </ol>
      )}
      {isMalformed && canUpdate && fields.length === 0 && (
        <FormField
          control={form.control}
          name="drop_malformed_tiers"
          render={({ field }) => (
            <FormItem className="flex-row items-start gap-2">
              <Checkbox
                id="inventory-drop-malformed-tiers"
                checked={field.value}
                onCheckedChange={(checked) => {
                  field.onChange(checked === true);
                }}
              />
              <Label htmlFor="inventory-drop-malformed-tiers" className="font-normal">
                {t("dropMalformed")}
              </Label>
            </FormItem>
          )}
        />
      )}
      {canUpdate && (
        <Button
          type="button"
          variant="outline"
          disabled={fields.length >= APPROVAL_TIERS_MAX || !roles.data}
          onClick={() => {
            append(emptyApprovalTier());
          }}
        >
          <Plus aria-hidden="true" />
          {t("add")}
        </Button>
      )}
    </div>
  );
}
