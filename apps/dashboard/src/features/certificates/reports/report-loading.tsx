import { Skeleton } from "@schoolhub/ui";

/** A report on its way; `label` says so to a screen reader. */
export function ReportLoading({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-96 w-full" />
    </div>
  );
}
