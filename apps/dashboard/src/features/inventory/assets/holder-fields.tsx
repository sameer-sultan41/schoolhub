"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { FormField, FormItem, RadioGroup, RadioGroupItem } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FieldGroup } from "@/features/inventory/shared/field-group";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { useActiveRooms } from "@/features/timetable/use-active-rooms";
import type { AssignFormValues } from "@/services/modules/inventory/assets/assets.schema";
import { roomOptions } from "@/services/modules/rooms/rooms-helper";
import { StaffPicker, type PickedStaff } from "./staff-picker";

interface HolderFieldProps {
  form: UseFormReturn<AssignFormValues>;
}

/** The switch between a staff member and a room. */
export function AssigneeTypeField({ form }: HolderFieldProps) {
  const t = useTranslations("inventory.assets.assign");
  return (
    <FormField
      control={form.control}
      name="assignee_type"
      render={({ field }) => (
        <FormItem>
          <RadioGroup
            aria-label={t("assigneeType")}
            value={field.value}
            onValueChange={field.onChange}
            className="flex flex-wrap gap-4"
          >
            {(["staff", "room"] as const).map((type) => (
              <label key={type} className="flex items-center gap-2 text-sm">
                <RadioGroupItem value={type} />
                {t(`to.${type}`)}
              </label>
            ))}
          </RadioGroup>
        </FormItem>
      )}
    />
  );
}

export interface StaffFieldProps extends HolderFieldProps {
  canRead: boolean;
  /** Held by the dialog, so a look at the rooms does not lose the name. */
  picked: PickedStaff | null;
  onPick: (staff: PickedStaff | null) => void;
}

export function StaffField({ form, canRead, picked, onPick }: StaffFieldProps) {
  const t = useTranslations("inventory.assets");
  if (!canRead) {
    return <p className="text-sm text-muted-foreground">{t("lookups.staff.noAccess")}</p>;
  }
  return (
    <FormField
      control={form.control}
      name="staff_id"
      render={({ field }) => (
        <FormItem>
          <FieldGroup label={t("assign.staff")}>
            <StaffPicker
              value={picked}
              onChange={(staff) => {
                onPick(staff);
                field.onChange(staff?.id ?? "");
              }}
              triggerLabel={t("assign.chooseStaff")}
            />
          </FieldGroup>
        </FormItem>
      )}
    />
  );
}

export interface RoomFieldProps extends HolderFieldProps {
  canRead: boolean;
  /** The assets' one campus, or `""` when they are on several: no room can take them all. */
  campusId: string;
}

export function RoomField({ form, canRead, campusId }: RoomFieldProps) {
  const t = useTranslations("inventory.assets");
  const rooms = useActiveRooms(canRead ? campusId : "");
  if (canRead && campusId === "") {
    return <p className="text-sm text-muted-foreground">{t("assign.severalCampuses")}</p>;
  }
  return (
    <LookupGate
      label={t("assign.room")}
      canRead={canRead}
      noAccess={t("lookups.room.noAccess")}
      loadError={t("lookups.room.loadError")}
      query={rooms}
    >
      <FormSelectField
        form={form}
        name="room_id"
        label={t("assign.room")}
        placeholder={t("assign.chooseRoom")}
        description={t("assign.roomHint")}
        options={roomOptions(rooms.data ?? [])}
      />
    </LookupGate>
  );
}
