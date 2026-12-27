import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { SchedulePage } from "@/features/reporting/schedules/schedule-page";
import { isUuid } from "@/lib/helpers";

// The API's notices link here, so the path cannot change. A segment that isn't a UUID can't name a
// schedule, so it is a 404 here rather than a request the API would refuse.
export default async function ReportSchedulePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  return (
    <Container>
      <Suspense>
        <SchedulePage key={id} scheduleId={id} />
      </Suspense>
    </Container>
  );
}
