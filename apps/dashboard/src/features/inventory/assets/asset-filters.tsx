"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Checkbox,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@schoolhub/ui";

import { FilterSelect } from "@/components/filter-select";
import { SearchInput } from "@/components/search-input";
import { ASSET_STATUS_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { withStoredOption } from "@/features/inventory/shared/stored-option";
import { useActiveRooms } from "@/features/timetable/use-active-rooms";
import { useCurrentUser } from "@/hooks/use-current-user";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { hasPermission } from "@/lib/permissions";
import {
  ASSET_STATUSES,
  type ASSETS_URL_FILTERS,
  NEEDS_DETAILS_ON,
} from "@/services/modules/inventory/assets/assets-constant";
import { roomOptions } from "@/services/modules/rooms/rooms-helper";
import { StaffPicker, type PickedStaff } from "./staff-picker";
import { useAssetLookups } from "./use-asset-lookups";

export type AssetFilterValues = Record<keyof typeof ASSETS_URL_FILTERS, string>;

export interface AssetFiltersProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  filters: AssetFilterValues;
  onChange: (updates: Partial<AssetFilterValues>) => void;
  /** The filtered staff member's name, from the rows they hold; a shared link has only the id. */
  staffName?: string;
}

/** The register's search box and filters. The holder is a staff member or a room, never both; a
 * room is picked within the chosen campus. */
export function AssetFilters({
  searchInput,
  onSearchInputChange,
  filters,
  onChange,
  staffName,
}: AssetFiltersProps) {
  const t = useTranslations("inventory");
  const { categories, campuses, suppliers } = useAssetLookups();
  const { data: user } = useCurrentUser();
  const needsDetailsId = useId();
  const [pickedStaff, setPickedStaff] = useState<PickedStaff | null>(null);
  const canReadStaff = hasPermission(user, "staff.staff.view");
  const canReadRooms = hasPermission(user, "timetable.timetable.view");
  const rooms = useActiveRooms(canReadRooms ? filters.campus : "");
  const unavailable = t("assets.unavailable");

  const staff: PickedStaff | null = filters.staff
    ? {
        id: filters.staff,
        name:
          pickedStaff?.id === filters.staff
            ? pickedStaff.name
            : (staffName ?? t("assets.filters.chosenStaff")),
      }
    : null;

  const lookupFilters = [
    {
      key: "category",
      lookup: categories,
      note: categories.isTruncated
        ? t("assets.form.categoriesTruncated", { count: categories.options.length })
        : undefined,
    },
    { key: "campus", lookup: campuses, note: undefined },
    {
      key: "supplier",
      lookup: suppliers,
      note: suppliers.isTruncated
        ? t("assets.form.suppliersTruncated", { count: suppliers.options.length })
        : undefined,
    },
  ] as const;

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearchInputChange}
        ariaLabel={t("assets.filters.search")}
        placeholder={t("assets.filters.searchPlaceholder")}
        clearLabel={t("assets.filters.clearSearch")}
      />
      <Select
        value={filters.status}
        onValueChange={(status) => {
          onChange({ status });
        }}
      >
        <SelectTrigger className="w-full sm:w-40" aria-label={t("assets.filters.status")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FILTER_ALL}>{t("assets.filters.allStatuses")}</SelectItem>
          {ASSET_STATUSES.map((status) => (
            <SelectItem key={status} value={status}>
              {enumLabel(t, ASSET_STATUS_LABEL_KEY, status)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {lookupFilters.map(({ key, lookup, note }) => (
        <LookupGate
          key={key}
          canRead={lookup.canRead}
          noAccess={t(`assets.lookups.${key}.noAccess`)}
          loadError={t(`assets.lookups.${key}.loadError`)}
          query={lookup.query}
          note={note}
        >
          <FilterSelect
            label={t(`assets.filters.${key}`)}
            allLabel={t(`assets.filters.${key}All`)}
            value={filters[key]}
            onChange={(value) => {
              // A room belongs to one campus, so it goes with it.
              onChange(key === "campus" ? { campus: value, room: "" } : { [key]: value });
            }}
            options={withStoredOption(lookup.options, filters[key], unavailable)}
          />
        </LookupGate>
      ))}
      {user && !canReadStaff ? (
        <p className="w-full text-sm text-muted-foreground sm:w-40">
          {t("assets.lookups.staff.noAccess")}
        </p>
      ) : (
        <div className="w-full sm:w-48">
          <StaffPicker
            value={staff}
            onChange={(next) => {
              setPickedStaff(next);
              onChange({ staff: next?.id ?? "", room: "" });
            }}
            triggerLabel={t("assets.filters.staff")}
            includeLeft
          />
        </div>
      )}
      {filters.campus === "" ? (
        <FilterSelect
          label={t("assets.filters.room")}
          allLabel={t(
            filters.room === "" ? "assets.filters.roomNeedsCampus" : "assets.filters.roomAll",
          )}
          value={filters.room}
          onChange={(room) => {
            onChange({ room });
          }}
          // A link can hold a room without its campus: it stays visible, and can be cleared.
          options={withStoredOption([], filters.room, unavailable)}
          disabled={filters.room === ""}
        />
      ) : (
        <LookupGate
          canRead={canReadRooms}
          noAccess={t("assets.lookups.room.noAccess")}
          loadError={t("assets.lookups.room.loadError")}
          query={rooms}
        >
          <FilterSelect
            label={t("assets.filters.room")}
            allLabel={t("assets.filters.roomAll")}
            value={filters.room}
            onChange={(room) => {
              onChange({ room, staff: "" });
            }}
            options={withStoredOption(roomOptions(rooms.data ?? []), filters.room, unavailable)}
          />
        </LookupGate>
      )}
      <div className="flex items-center gap-2">
        <Checkbox
          id={needsDetailsId}
          checked={filters.needs_details === NEEDS_DETAILS_ON}
          onCheckedChange={(checked) => {
            onChange({ needs_details: checked === true ? NEEDS_DETAILS_ON : "" });
          }}
        />
        <Label htmlFor={needsDetailsId} className="font-normal">
          {t("assets.filters.needsDetails")}
        </Label>
      </div>
    </>
  );
}
