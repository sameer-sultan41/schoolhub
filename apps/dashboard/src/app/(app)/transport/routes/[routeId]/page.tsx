import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { RoutePage } from "@/features/transport/routes/route-page";
import { isUuid } from "@/lib/helpers";

// A segment that isn't a UUID can't name a route, so it is a 404 here rather than a request the
// API would refuse. Keyed by its route, so one route's dialogs never carry over to another.
export default async function TransportRoutePage({
  params,
}: {
  params: Promise<{ routeId: string }>;
}) {
  const { routeId } = await params;
  if (!isUuid(routeId)) notFound();

  return (
    <Container>
      <RoutePage key={routeId} routeId={routeId} />
    </Container>
  );
}
