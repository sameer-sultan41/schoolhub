"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";

export interface UnsavedChangesGuardProps {
  isDirty: boolean;
  title: string;
  description: string;
  leaveLabel: string;
}

/** The app path a plain click would leave this page for, or `null` for any other click. */
function leavingPath(event: MouseEvent): string | null {
  const isPlain =
    event.button === 0 && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (!isPlain || !link?.href || link.target === "_blank" || link.hasAttribute("download")) {
    return null;
  }
  const url = new URL(link.href);
  if (url.origin !== window.location.origin || url.pathname === window.location.pathname) {
    return null;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Asks before unsaved input is lost: the browser's own prompt on a reload or a closed tab, a
 * dialog on a link inside the app. The browser's Back button inside the app is not covered: the
 * App Router offers no way to hold it, so the page keeps a draft (`useCountDraft`).
 */
export function UnsavedChangesGuard({
  isDirty,
  title,
  description,
  leaveLabel,
}: UnsavedChangesGuardProps) {
  const router = useRouter();
  const [path, setPath] = useState<string | null>(null);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    // In the capture phase, so it runs before the link's own handler, which honours it.
    const onClick = (event: MouseEvent) => {
      const leaving = leavingPath(event);
      if (leaving === null) return;
      event.preventDefault();
      setPath(leaving);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [isDirty]);

  if (path === null) return null;
  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={(open) => {
        if (!open) setPath(null);
      }}
      title={title}
      description={description}
      confirmLabel={leaveLabel}
      variant="destructive"
      isPending={false}
      onConfirm={() => {
        setPath(null);
        router.push(path);
      }}
    />
  );
}
