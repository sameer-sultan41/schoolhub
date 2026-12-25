import type { ReactNode } from "react";

import { LocaleSwitch } from "@/features/verify/locale-switch";
import { PLATFORM_NAME } from "@/lib/constants";

/** Pages for anyone, with no session and no school: no app shell, and no link into the app. */
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-muted/40">
      <header className="mx-auto flex w-full max-w-xl items-center justify-between gap-4 px-4 pt-6">
        <span className="text-base font-semibold">{PLATFORM_NAME}</span>
        <LocaleSwitch />
      </header>
      <main className="mx-auto w-full max-w-xl grow px-4 py-8 sm:py-12">{children}</main>
    </div>
  );
}
