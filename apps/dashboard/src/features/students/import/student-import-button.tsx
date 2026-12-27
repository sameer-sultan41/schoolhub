"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { useUrlParams } from "@/hooks/use-url-params";
import {
  STUDENT_IMPORT_URL_PARAM,
  STUDENT_IMPORT_URL_VALUE,
} from "@/services/modules/students/students-constant";
import { StudentImportDialog } from "./student-import-dialog";

/**
 * The toolbar's Import. `?import=1` (the onboarding wizard's students step) opens it too, for a
 * holder of the import key only; then the key leaves the URL, so a reload or a shared link doesn't
 * reopen it.
 */
export function StudentImportButton({
  canImport,
  title,
}: {
  /** Undefined until the user's permissions are known. */
  canImport: boolean | undefined;
  /** Why the button is disabled. */
  title: string | undefined;
}) {
  const t = useTranslations("students");
  const [open, setOpen] = useState(false);
  // Kept mounted once opened: closing must not lose an import running in the background.
  const [wasOpened, setWasOpened] = useState(false);
  function show() {
    setWasOpened(true);
    setOpen(true);
  }

  // State is adjusted during render, not in an effect.
  const { searchParams, setParams } = useUrlParams();
  const importRequested =
    searchParams.get(STUDENT_IMPORT_URL_PARAM) === STUDENT_IMPORT_URL_VALUE &&
    canImport !== undefined;
  const [importParamSeen, setImportParamSeen] = useState(false);
  if (importRequested && !importParamSeen) {
    setImportParamSeen(true);
    if (canImport) show();
  } else if (!importRequested && importParamSeen) {
    setImportParamSeen(false);
  }
  useEffect(() => {
    if (importRequested) setParams({ [STUDENT_IMPORT_URL_PARAM]: null });
  }, [importRequested, setParams]);

  return (
    <>
      {/* On a wrapping `<span>`: a disabled button gets no hover, so it can't show its `title`. */}
      <span title={title}>
        <Button variant="outline" disabled={!canImport} onClick={show}>
          {t("import.button")}
        </Button>
      </span>
      {wasOpened ? <StudentImportDialog open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}
