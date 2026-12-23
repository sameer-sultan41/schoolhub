import { notFound } from "next/navigation";
import { Container } from "@/app/(app)/shell/partials/common/container";
import { TemplatePage } from "@/features/certificates/templates/editor/template-page";
import { isUuid } from "@/lib/helpers";

// A segment that isn't a UUID can't name a template, so it is a 404 here rather than a request the
// API would refuse. Keyed by the template, so one's unsaved changes never carry over to another.
export default async function CertificateTemplatePage({
  params,
}: {
  params: Promise<{ templateId: string }>;
}) {
  const { templateId } = await params;
  if (!isUuid(templateId)) notFound();

  return (
    <Container>
      <TemplatePage key={templateId} templateId={templateId} />
    </Container>
  );
}
