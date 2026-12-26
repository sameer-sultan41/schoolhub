import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { AuditPage } from "@/features/inventory/stock-audits/audit-page";
import { isUuid } from "@/lib/helpers";

// A segment that isn't a UUID can't name a count. Keyed by the count, so the counts typed on one
// never carry over to another.
export default async function StockCountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  return (
    <Container>
      <AuditPage key={id} auditId={id} />
    </Container>
  );
}
