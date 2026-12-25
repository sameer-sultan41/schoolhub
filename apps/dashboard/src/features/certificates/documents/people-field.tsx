"use client";

import type { UseFormReturn } from "react-hook-form";
import { FormField, FormItem, FormLabel, FormMessage } from "@schoolhub/ui";

import { StaffPicker } from "@/components/staff-picker";
import { StudentPicker } from "@/components/student-picker";
import { RemovableChip } from "@/features/communication/messages/removable-chip";
import type { CertificateBulkFormValues } from "@/services/modules/certificate-documents/certificate-documents.schema";

export interface PeopleFieldProps {
  form: UseFormReturn<CertificateBulkFormValues>;
  name: "student_ids" | "staff_ids";
  label: string;
}

/** Students or staff picked one by one, each shown as a chip that takes it back out. */
export function PeopleField({ form, name, label }: PeopleFieldProps) {
  const Picker = name === "student_ids" ? StudentPicker : StaffPicker;
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <Picker
            value={null}
            onChange={(picked) => {
              if (!picked || field.value.some((person) => person.id === picked.id)) return;
              field.onChange([...field.value, picked]);
            }}
          />
          {field.value.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {field.value.map((person) => (
                <RemovableChip
                  key={person.id}
                  label={person.name}
                  onRemove={() => {
                    field.onChange(field.value.filter((other) => other.id !== person.id));
                  }}
                />
              ))}
            </div>
          )}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
