"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormField, FormItem } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { StaffPicker, type PickedStaff } from "@/features/inventory/assets/staff-picker";
import { FieldGroup } from "@/features/inventory/shared/field-group";
import { useCurrentUser } from "@/hooks/use-current-user";
import { formatDecimal } from "@/lib/format-decimal";
import { hasPermission } from "@/lib/permissions";
import { Services, type RecordableMovementType, type StockItemRecord } from "@/services";
import {
  STOCK_MOVEMENT_ERROR_FIELDS,
  STOCK_MOVEMENT_REFERENCE_MAX,
} from "@/services/modules/inventory/stock-movements/stock-movements-constant";
import {
  buildStockMovementInput,
  defaultStockMovementFormValues,
} from "@/services/modules/inventory/stock-movements/stock-movements-helper";
import {
  createStockMovementFormSchema,
  type StockMovementFormValues,
} from "@/services/modules/inventory/stock-movements/stock-movements.schema";
import { useMoveOutcome } from "./use-move-outcome";
import { useStockMoveSubmit } from "./use-stock-move-submit";

export interface StockMovementDialogProps {
  type: RecordableMovementType;
  /** The live item: its balance limits an issue. */
  item: StockItemRecord;
  onOpenChange: (open: boolean) => void;
}

/**
 * Issues stock, or takes it back, naming a staff member and a reference if there are any.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form
 * with its own idempotency key.
 */
export function StockMovementDialog({ type, item, onOpenChange }: StockMovementDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const [staff, setStaff] = useState<PickedStaff | null>(null);
  const isIssue = type === "issue_out";
  const verb = isIssue ? "issue" : "return";
  const outcome = useMoveOutcome(item.current_quantity);
  const { limit } = outcome;

  const schema = useMemo(
    () =>
      createStockMovementFormSchema(
        {
          quantityInvalid: t("stock.move.quantityInvalid"),
          aboveBalance: t("stock.move.aboveBalance", {
            quantity: formatDecimal(locale, limit),
            unit: item.unit,
          }),
          tooLong: t("form.tooLong"),
        },
        isIssue ? limit : undefined,
      ),
    [t, locale, isIssue, limit, item.unit],
  );
  const form = useForm<StockMovementFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultStockMovementFormValues(),
  });

  const { handleSubmit, formError, isPending } = useStockMoveSubmit({
    form,
    outcome,
    move: (values, key) =>
      Services.stockMovements.recordStockMovement(
        buildStockMovementInput(item.id, type, values),
        key,
      ),
    knownFields: STOCK_MOVEMENT_ERROR_FIELDS,
    onMoved: (movement) => {
      toast.success(
        t(`stock.${verb}.done`, {
          quantity: formatDecimal(locale, movement.quantity),
          unit: movement.unit,
        }),
      );
      onOpenChange(false);
    },
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t(`stock.${verb}.title`, { name: item.name })}
      description={t("stock.move.inStock", {
        quantity: formatDecimal(locale, item.current_quantity),
        unit: item.unit,
      })}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t(`stock.actions.${verb}`)}
    >
      <FormTextField
        form={form}
        name="quantity"
        label={t("stock.move.quantity")}
        inputMode="decimal"
      />
      {hasPermission(user, "staff.staff.view") ? (
        <FormField
          control={form.control}
          name="issued_to_staff_id"
          render={({ field }) => (
            <FormItem>
              <FieldGroup label={t(`stock.${verb}.staff`)}>
                <StaffPicker
                  value={staff}
                  onChange={(next) => {
                    setStaff(next);
                    field.onChange(next?.id ?? "");
                  }}
                  triggerLabel={t("stock.move.chooseStaff")}
                  // The API takes stock back from someone who has left, but issues them none.
                  includeLeft={!isIssue}
                />
              </FieldGroup>
            </FormItem>
          )}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{t("assets.lookups.staff.noAccess")}</p>
      )}
      <FormTextField
        form={form}
        name="reference"
        label={t("stock.move.reference")}
        maxLength={STOCK_MOVEMENT_REFERENCE_MAX}
      />
    </FormDialogLayout>
  );
}
