"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { SEARCH_DEBOUNCE_MS } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { PICKER_RESULTS_PAGE_SIZE } from "@/services/modules/message-threads/message-threads-constant";
import { STUDENTS_QUERY_MODULE } from "@/services/modules/students/students-constant";

import { PickerPopover } from "@/features/communication/messages/picker-popover";
import { RemovableChip } from "@/features/communication/messages/removable-chip";

/** The student picked; `name` is kept for the chip, `id` is what is sent. */
export interface PickedStudent {
  id: string;
  name: string;
}

export interface StudentPickerProps {
  value: PickedStudent | null;
  onChange: (value: PickedStudent | null) => void;
  /** Set by a surrounding `FormControl` (`Slot`): ties the field's label and error to the trigger. */
  id?: string;
  /** The field label's id: the trigger is then named by the label and its own text. */
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

/** One student, searched through the students list (`?search=`). */
export function StudentPicker({
  value,
  onChange,
  id,
  "aria-labelledby": labelId,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: StudentPickerProps) {
  const t = useTranslations("communication.messages.picker");
  const tErrors = useTranslations("errors");
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const search = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);

  const students = useQuery({
    queryKey: queryKeys.list(STUDENTS_QUERY_MODULE, "search", { search }),
    queryFn: () =>
      Services.students.fetchStudentsPage({ page: 1, pageSize: PICKER_RESULTS_PAGE_SIZE, search }),
    enabled: open,
  });

  const options = (students.data?.items ?? []).map((student) => ({
    id: student.id,
    label: `${student.first_name} ${student.last_name}`,
    hint: student.admission_number,
  }));

  function pick(studentId: string) {
    const option = options.find((candidate) => candidate.id === studentId);
    if (option) onChange({ id: option.id, name: option.label });
  }

  return (
    <PickerPopover
      id={id}
      aria-labelledby={labelId}
      aria-describedby={ariaDescribedBy}
      aria-invalid={ariaInvalid}
      triggerLabel={t("chooseStudent")}
      open={open}
      onOpenChange={setOpen}
      searchLabel={t("searchStudents")}
      search={input}
      onSearchChange={setInput}
      options={options}
      isLoading={students.isPending}
      error={students.isError ? resolveErrorMessage(students.error, tErrors, t("failed")) : null}
      onPick={pick}
      closeOnPick
    >
      {value && (
        <RemovableChip
          label={value.name}
          className="w-fit"
          onRemove={() => {
            onChange(null);
          }}
        />
      )}
    </PickerPopover>
  );
}
