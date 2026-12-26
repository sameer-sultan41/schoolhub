import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { AssetPage } from "@/features/inventory/assets/asset-page";
import { isUuid } from "@/lib/helpers";

// A segment that isn't a UUID can't name an asset, so it is a 404 here rather than a request the
// API would refuse. Keyed by its asset, so one asset's dialogs never carry over to another.
export default async function AssetDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  return (
    <Container>
      <Suspense>
        <AssetPage key={id} assetId={id} />
      </Suspense>
    </Container>
  );
}
