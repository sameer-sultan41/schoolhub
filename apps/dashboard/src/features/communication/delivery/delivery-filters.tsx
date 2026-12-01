"use client";

import { useTranslations } from "next-intl";

import { DateRangeInputs } from "@/components/date-range-inputs";
import { FilterSelect } from "@/components/filter-select";
import {
  DELIVERY_STATUS_LABEL_KEY,
  NOTIFICATION_CHANNEL_LABEL_KEY,
} from "@/features/communication/communication-labels";
import { enumLabel } from "@/lib/enum-label";
import { DELIVERY_STATUSES } from "@/services/modules/delivery-logs/delivery-logs-constant";
import { NOTIFICATION_CHANNELS } from "@/services/modules/notification-preferences/notification-preferences-constant";

/** The URL filter keys this component writes (`DELIVERY_URL_FILTERS`). */
export interface DeliveryFilterValues {
  channel: string;
  status: string;
  provider: string;
  template_code: string;
  notification_id: string;
  from: string;
  to: string;
}

export interface DeliveryFiltersProps {
  values: DeliveryFilterValues;
  onChange: (updates: Partial<DeliveryFilterValues>) => void;
  /** Every registered template code (`:defaults`), or `undefined` for a viewer without
   * `communication.template.view`, who gets no template filter. */
  templateCodes: readonly string[] | undefined;
  /** The providers deliveries have gone through (`:summary?group_by=provider`). */
  providers: readonly string[];
}

/**
 * The delivery log's filters: channel, status, provider, template code and a day range. A
 * notification filter, set from a delivery's sheet, shows as a chip to clear.
 */
export function DeliveryFilters({
  values,
  onChange,
  templateCodes,
  providers,
}: DeliveryFiltersProps) {
  const t = useTranslations("communication.delivery.filters");
  const tCommunication = useTranslations("communication");

  return (
    <>
      <FilterSelect
        label={t("channel")}
        allLabel={t("all")}
        value={values.channel}
        options={NOTIFICATION_CHANNELS.map((channel) => ({
          id: channel,
          name: enumLabel(tCommunication, NOTIFICATION_CHANNEL_LABEL_KEY, channel),
        }))}
        onChange={(channel) => {
          onChange({ channel });
        }}
      />
      <FilterSelect
        label={t("status")}
        allLabel={t("all")}
        value={values.status}
        options={DELIVERY_STATUSES.map((status) => ({
          id: status,
          name: enumLabel(tCommunication, DELIVERY_STATUS_LABEL_KEY, status),
        }))}
        onChange={(status) => {
          onChange({ status });
        }}
      />
      <FilterSelect
        label={t("provider")}
        allLabel={t("all")}
        value={values.provider}
        options={providers.map((provider) => ({ id: provider, name: provider }))}
        onChange={(provider) => {
          onChange({ provider });
        }}
      />
      {templateCodes && (
        <FilterSelect
          label={t("template")}
          allLabel={t("all")}
          value={values.template_code}
          options={templateCodes.map((code) => ({ id: code, name: code }))}
          onChange={(templateCode) => {
            onChange({ template_code: templateCode });
          }}
        />
      )}
      <DateRangeInputs
        from={values.from}
        to={values.to}
        fromLabel={t("from")}
        toLabel={t("to")}
        onChange={onChange}
      />
      {values.notification_id !== "" && (
        <button
          type="button"
          className="text-sm text-primary hover:underline"
          onClick={() => {
            onChange({ notification_id: "" });
          }}
        >
          {t("clearNotification")}
        </button>
      )}
    </>
  );
}
