"use client";

import { useTranslations } from "next-intl";

import { DeleteRecordDialog } from "@/components/delete-record-dialog";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { conflictMessage } from "@/lib/conflict-message";
import { Services } from "@/services";

export interface DeleteStudentDialogProps {
  onOpenChange: (open: boolean) => void;
  studentId: string;
  name: string;
}

/** Deletes a student record added by mistake. The server's 409 says what must be settled first. */
export function DeleteStudentDialog({ onOpenChange, studentId, name }: DeleteStudentDialogProps) {
  const t = useTranslations("students");
  const invalidateStudents = useInvalidateModule("students");
  const invalidateDashboard = useInvalidateModule("dashboard");

  return (
    <DeleteRecordDialog
      onOpenChange={onOpenChange}
      name={name}
      description={t("delete.description", { name, withdraw: t("actions.withdraw") })}
      remove={() => Services.students.deleteStudent(studentId)}
      onDeleted={() => {
        invalidateStudents();
        invalidateDashboard();
      }}
      describeError={conflictMessage}
    />
  );
}
