"use client";

import { useLocale, useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { EXPENSE_METHOD_LABEL_KEY } from "@/features/fees/shared/expense-labels";
import {
  MAINTENANCE_EXPENSE_MEANING_KEY,
  MAINTENANCE_TYPE_LABEL_KEY,
} from "@/features/inventory/inventory-labels";
import { Fact, FactCard } from "@/features/inventory/shared/fact";
import { useExpenseCategories } from "@/features/inventory/shared/use-expense-categories";
import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import type { AssetMaintenanceRecord } from "@/services";
import { EXPENSE_PAYMENT_METHODS } from "@/services/modules/expenses/expenses-constant";
import {
  hasCost,
  isMaintenanceActionAllowed,
  isMaintenanceOpen,
} from "@/services/modules/inventory/asset-maintenance/asset-maintenance-helper";
import { ExpenseStatusBadge } from "./expense-status-badge";

/** The work and its dates, the reported fault, and the cost with what finance has done with it. */
export function MaintenanceFacts({ record }: { record: AssetMaintenanceRecord }) {
  const t = useTranslations("inventory");
  const locale = useLocale();
  const date = (value: string | null | undefined) => (value ? formatDate(value, locale) : null);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <FactCard title={t("maintenance.facts.title")}>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
          <Fact
            label={t("maintenance.columns.type")}
            value={enumLabel(t, MAINTENANCE_TYPE_LABEL_KEY, record.maintenance_type)}
          />
          <Fact label={t("maintenance.columns.supplier")} value={record.supplier_name} />
          <Fact label={t("maintenance.columns.scheduledOn")} value={date(record.scheduled_on)} />
          <Fact label={t("maintenance.columns.performedOn")} value={date(record.performed_on)} />
          <Fact label={t("maintenance.columns.nextDueOn")} value={date(record.next_due_on)} />
          <Fact label={t("maintenance.columns.createdAt")} value={date(record.created_at)} />
        </dl>
        <dl className="space-y-4 whitespace-pre-line">
          {record.fault_description !== "" && (
            <Fact label={t("maintenance.facts.fault")} value={record.fault_description} />
          )}
          <Fact label={t("maintenance.form.description")} value={record.description} />
        </dl>
      </FactCard>
      <CostCard record={record} />
    </div>
  );
}

function CostCard({ record }: { record: AssetMaintenanceRecord }) {
  const t = useTranslations("inventory.maintenance");
  const tInventory = useTranslations("inventory");
  const tFees = useTranslations("fees");
  const locale = useLocale();
  const categories = useExpenseCategories().query.data;
  const money = (value: string | null | undefined) => (value ? formatMoney(locale, value) : null);
  const category = categories?.find((option) => option.id === record.expense_category_id);
  const method = EXPENSE_PAYMENT_METHODS.find((option) => option === record.payment_method);
  const isUnsent = record.expense_id === null && isMaintenanceActionAllowed("postExpense", record);

  return (
    <FactCard title={t("cost.title")}>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
        <Fact label={t("cost.cost")} value={money(record.cost)} />
        <Fact label={t("cost.tax")} value={money(record.tax_amount)} />
        <Fact
          label={t("cost.category")}
          value={record.expense_category_id ? (category?.name ?? t("cost.categoryHidden")) : null}
        />
        <Fact
          label={t("cost.method")}
          value={method && enumLabel(tFees, EXPENSE_METHOD_LABEL_KEY, method)}
        />
      </dl>
      {record.expense_status && (
        <div className="space-y-1">
          <ExpenseStatusBadge status={record.expense_status} />
          <p className="text-sm text-muted-foreground">
            {enumLabel(tInventory, MAINTENANCE_EXPENSE_MEANING_KEY, record.expense_status)}
          </p>
        </div>
      )}
      {isUnsent && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{t("expense.notSent")}</AlertDescription>
        </Alert>
      )}
      {isMaintenanceOpen(record) && hasCost(record.cost) && (
        <p className="text-sm text-muted-foreground">{t("expense.sentOnComplete")}</p>
      )}
    </FactCard>
  );
}
