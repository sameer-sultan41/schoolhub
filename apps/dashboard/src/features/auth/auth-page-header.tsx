"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** The title and intro line every auth card opens with. `focusOnMount` is for a step that replaces
 * the button just pressed, so keyboard and screen-reader users land on the new step. */
export function AuthPageHeader({
  title,
  subtitle,
  focusOnMount = false,
}: {
  title: string;
  subtitle?: ReactNode;
  focusOnMount?: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnMount) headingRef.current?.focus();
  }, [focusOnMount]);

  return (
    <div className="space-y-1">
      <h1
        ref={headingRef}
        tabIndex={focusOnMount ? -1 : undefined}
        className="font-heading text-lg font-semibold text-foreground outline-none"
      >
        {title}
      </h1>
      {subtitle ? <p className="text-sm text-muted-foreground">{subtitle}</p> : null}
    </div>
  );
}
