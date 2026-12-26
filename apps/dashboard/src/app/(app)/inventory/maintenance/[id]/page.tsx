import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { MaintenancePage } from "@/features/inventory/maintenance/maintenance-page";
import { isUuid } from "@/lib/helpers";

// A segment that isn't a UUID can't name a record, so it is a 404 here rather than a request the
// API would refuse. Keyed by its record, so one record's dialogs never carry over to another.
export default async function InventoryMaintenanceRecordPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  return (
    <Container>
      <MaintenancePage key={id} recordId={id} />
    </Container>
  );
}
