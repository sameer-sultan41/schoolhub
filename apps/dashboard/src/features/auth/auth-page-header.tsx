"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** The title and intro line every auth card opens with. `focusOnMount` is for a step that replaces
 * the button just pressed, so keyboard and screen-reader users land on the new step. */
export function AuthPageHeader({
  title,
  subtitle,
  focusOnMount = false,
  as: Heading = "h1",
}: {
  title: string;
  subtitle?: ReactNode;
  focusOnMount?: boolean;
  /** "h2" for a step shown inside a page that has its own title. */
  as?: "h1" | "h2";
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnMount) headingRef.current?.focus();
  }, [focusOnMount]);

  return (
    <div className="space-y-1">
      <Heading
        ref={headingRef}
        tabIndex={focusOnMount ? -1 : undefined}
        className="font-heading text-lg font-semibold text-foreground outline-none"
      >
        {title}
      </Heading>
      {subtitle ? <p className="text-sm text-muted-foreground">{subtitle}</p> : null}
    </div>
  );
}
