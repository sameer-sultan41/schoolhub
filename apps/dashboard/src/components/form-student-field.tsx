"use client";

import { useState } from "react";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";

import { FormPickerField } from "@/components/form-picker-field";
import { StudentPicker, type PickedStudent } from "@/components/student-picker";

export interface FormStudentFieldProps<TFieldValues extends FieldValues> {
  form: UseFormReturn<TFieldValues>;
  /** The string field that holds the picked student's id. */
  name: Path<TFieldValues>;
  label: string;
}

/** The student a record is for, stored as the id the API wants. The picked name is kept here only
 * to show on the chip. */
export function FormStudentField<TFieldValues extends FieldValues>({
  form,
  name,
  label,
}: FormStudentFieldProps<TFieldValues>) {
  const [picked, setPicked] = useState<PickedStudent | null>(null);

  return (
    <FormPickerField
      form={form}
      name={name}
      label={label}
      renderPicker={(onPick) => (
        <StudentPicker
          value={picked}
          onChange={(student) => {
            setPicked(student);
            onPick(student?.id ?? "");
          }}
        />
      )}
    />
  );
}
