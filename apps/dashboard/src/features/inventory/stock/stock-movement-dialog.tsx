"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormField, FormItem } from "@schoolhub/ui";

import { FormTextField } from "@/components/form-text-field";
import { StaffPicker, type PickedStaff } from "@/features/inventory/assets/staff-picker";
import { FieldGroup } from "@/features/inventory/shared/field-group";
import { useLedgerSubmit } from "@/features/inventory/shared/use-ledger-submit";
import { useQuantity } from "@/features/inventory/shared/use-quantity";
import { useCurrentUser } from "@/hooks/use-current-user";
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
import { StockMoveLayout } from "./stock-move-layout";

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
 * and a new attempt.
 */
export function StockMovementDialog({ type, item, onOpenChange }: StockMovementDialogProps) {
  const t = useTranslations("inventory");
  const quantity = useQuantity();
  const { data: user } = useCurrentUser();
  const [staff, setStaff] = useState<PickedStaff | null>(null);
  const isIssue = type === "issue_out";
  const verb = isIssue ? "issue" : "return";
  const [isUnknown, setIsUnknown] = useState(false);
  // An unanswered attempt was within the balance as it was sent, and may be what lowered it since.
  const limit = isIssue && !isUnknown ? item.current_quantity : undefined;

  const schema = useMemo(
    () =>
      createStockMovementFormSchema(
        {
          quantityInvalid: t("stock.move.quantityInvalid"),
          aboveBalance: t("stock.move.aboveBalance", {
            quantity: quantity(item.current_quantity, item.unit),
          }),
          tooLong: t("form.tooLong"),
        },
        limit,
      ),
    [t, quantity, limit, item.current_quantity, item.unit],
  );
  const form = useForm<StockMovementFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultStockMovementFormValues(),
  });

  const submit = useLedgerSubmit({
    form,
    isUnknown,
    onUnknownChange: setIsUnknown,
    send: (values: StockMovementFormValues, key) =>
      Services.stockMovements.recordStockMovement(
        buildStockMovementInput(item.id, type, values),
        key,
      ),
    knownFields: STOCK_MOVEMENT_ERROR_FIELDS,
    onStored: (movement) => {
      toast.success(
        t(`stock.${verb}.done`, { quantity: quantity(movement.quantity, movement.unit) }),
      );
    },
    close: () => {
      onOpenChange(false);
    },
  });

  return (
    <StockMoveLayout
      item={item}
      form={form}
      submit={submit}
      isUnknown={isUnknown}
      onOpenChange={onOpenChange}
      title={t(`stock.${verb}.title`, { name: item.name })}
      submitLabel={t(`stock.actions.${verb}`)}
    >
      <FormTextField
        form={form}
        name="quantity"
        label={t("stock.move.quantity")}
        inputMode="decimal"
        readOnly={submit.isLocked}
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
                  disabled={submit.isLocked}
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
        readOnly={submit.isLocked}
      />
    </StockMoveLayout>
  );
}
