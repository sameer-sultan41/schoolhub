import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { ApplicationPage } from "@/features/admissions/applications/application-page";
import { isUuid } from "@/lib/helpers";

// Next 16 hands `params` over as a promise. A segment that isn't a UUID can't name an
// application, so it is a 404 here rather than a request the API would refuse. The page is keyed
// by its application, so one application's dialogs never carry over to another.
export default async function ApplicationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  return (
    <Container>
      <Suspense>
        <ApplicationPage key={id} applicationId={id} />
      </Suspense>
    </Container>
  );
}
