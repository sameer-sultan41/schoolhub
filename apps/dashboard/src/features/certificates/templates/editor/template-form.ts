import type { UseFormReturn } from "react-hook-form";

import type { CertificateTemplateFormValues } from "@/services/modules/certificates/certificates.schema";

export type TemplateForm = UseFormReturn<CertificateTemplateFormValues>;

export interface TemplateSectionProps {
  form: TemplateForm;
  /** False for a version that isn't a draft, and for a viewer who may not edit. */
  editable: boolean;
}
