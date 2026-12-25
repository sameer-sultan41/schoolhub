import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@schoolhub/ui";

import { EMPTY_VALUE } from "@/lib/constants";

/** One labelled value of a record, inside a `<dl>`. */
export function Fact({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words">{value || EMPTY_VALUE}</dd>
    </div>
  );
}

export function FactCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}
