"use client";

import { useId, type ReactNode } from "react";
import { Card, CardContent } from "@schoolhub/ui";

/** One titled card of the library page, announced as a region under its heading. */
export function LibrarySection({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <Card>
        <CardContent className="space-y-3">
          <h2 id={headingId} className="font-heading text-base font-semibold text-foreground">
            {title}
          </h2>
          {children}
        </CardContent>
      </Card>
    </section>
  );
}
