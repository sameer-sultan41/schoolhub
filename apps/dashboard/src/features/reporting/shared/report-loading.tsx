import { Skeleton } from "@schoolhub/ui";

/** A named placeholder while a reporting read is under way. */
export function ReportLoading({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-72 w-full" />
    </div>
  );
}
