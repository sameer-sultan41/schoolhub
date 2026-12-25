import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { StockAuditPage } from "@/features/library/stock-audits/stock-audit-page";
import { isUuid } from "@/lib/helpers";

// Keyed by its audit, so one audit's marks and scans never carry over to another.
export default async function StockAuditDetailPage({
  params,
}: {
  params: Promise<{ auditId: string }>;
}) {
  const { auditId } = await params;
  if (!isUuid(auditId)) notFound();

  return (
    <Container>
      <Suspense>
        <StockAuditPage key={auditId} auditId={auditId} />
      </Suspense>
    </Container>
  );
}
