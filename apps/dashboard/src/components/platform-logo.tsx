import { GraduationCap } from "lucide-react";

import { PLATFORM_NAME } from "@/lib/constants";

/** The platform's mark on its own, for the collapsed sidebar and the phone header. */
export function PlatformMark() {
  return (
    <span
      role="img"
      aria-label={PLATFORM_NAME}
      className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"
    >
      <GraduationCap className="size-4.5" aria-hidden="true" />
    </span>
  );
}

/**
 * The platform's mark and name. The name is real text, so it follows the theme's colours. It is a
 * brand name, so it stays in Latin letters in every language.
 */
export function PlatformLogo() {
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden="true">
        <PlatformMark />
      </span>
      <span className="text-lg font-semibold text-foreground">{PLATFORM_NAME}</span>
    </span>
  );
}
