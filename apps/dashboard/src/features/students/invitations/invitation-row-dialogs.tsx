"use client";

import { useRef } from "react";

import { GuardianFormDialog } from "@/features/students/guardian-form-dialog";
import { StudentDetailSheet } from "@/features/students/student-detail-sheet";
import { useOpenerFocus } from "@/hooks/use-opener-focus";
import type { GuardianRecord } from "@/services";
import type { StudentRow } from "@/services/modules/students/students-type";

/** What a row's button opens. Each is mounted only while open, and gives the focus back to it. */

export function GuardianEditorDialog({
  guardian,
  onClose,
  onSaved,
  onSavedFocus,
}: {
  guardian: GuardianRecord;
  onClose: () => void;
  onSaved: (guardian: GuardianRecord) => void;
  /** A saved guardian's row can leave the list, and its button with it. */
  onSavedFocus: () => void;
}) {
  const returnFocus = useOpenerFocus();
  const isSaved = useRef(false);
  return (
    <GuardianFormDialog
      open
      guardian={guardian}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onSaved={(saved) => {
        isSaved.current = true;
        onSaved(saved);
      }}
      onCloseFocus={() => {
        if (isSaved.current) onSavedFocus();
        else returnFocus();
      }}
    />
  );
}

const nothing = () => undefined;

export function OpenedStudentSheet({
  student,
  onClose,
}: {
  student: StudentRow;
  onClose: () => void;
}) {
  const returnFocus = useOpenerFocus();
  return (
    <StudentDetailSheet
      row={student}
      canUpdate={false}
      canWithdraw={false}
      canDelete={false}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onEdit={nothing}
      onWithdraw={nothing}
      onDelete={nothing}
      onCloseFocus={returnFocus}
    />
  );
}
