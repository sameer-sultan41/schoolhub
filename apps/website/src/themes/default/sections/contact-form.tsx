import { z } from "zod";
import { AdmissionEnquiryForm } from "@/components/admission-enquiry-form";
import { PlatformLinkCard } from "@/components/platform-link-card";
import { PublicEnquiryForm } from "@/components/public-enquiry-form";
import { admissionsEnabled } from "@/lib/admissions-page";
import { env } from "@/lib/env";
import { isCustomDomainHost, platformSiteUrl } from "@/lib/host";
import { COPY } from "@/themes/default/copy";
import type { SectionProps } from "@/themes/types";

const schema = z.object({
  heading: z.string().default("Contact us"),
  intro: z.string().optional(),
  /** Which public endpoint the browser posts to. */
  form: z.enum(["contact", "admission_enquiry"]).default("contact"),
});

/**
 * The form POSTs from the **browser** directly to the rate-limited public API endpoint —
 * never through the renderer's machine token (website-builder.md §6). This server component
 * only renders the shell and the tenant's contact details, and hands the form the API's public
 * origin, read here at runtime so one image serves every environment.
 */
export function ContactForm({ section, tenant, host, pageId, pagePath }: SectionProps) {
  const parsed = schema.safeParse(section.props);
  if (!parsed.success) return null;
  const { heading, intro, form } = parsed.data;
  const enquiry = renderEnquiry();

  function renderEnquiry() {
    // With admissions off, the enquiry has no endpoint: it falls back to a tagged contact message.
    if (form === "contact" || !admissionsEnabled(tenant)) {
      return (
        <PublicEnquiryForm
          apiOrigin={env.API_PUBLIC_ORIGIN}
          tenantSlug={tenant.slug}
          sourcePageId={pageId}
          kind={form}
        />
      );
    }
    // The enquiry sits behind Turnstile, registered for the platform apex only (D2b).
    if (isCustomDomainHost(tenant.custom_domain, host)) {
      return (
        <PlatformLinkCard
          body={COPY.admissions.platformCard.enquiryBody}
          links={[
            {
              href: platformSiteUrl(tenant.slug, env.PLATFORM_DOMAIN, pagePath),
              label: COPY.admissions.platformCard.enquire,
            },
          ]}
        />
      );
    }
    return (
      <AdmissionEnquiryForm
        apiOrigin={env.API_PUBLIC_ORIGIN}
        siteKey={env.TURNSTILE_SITE_KEY}
        tenantSlug={tenant.slug}
      />
    );
  }

  return (
    <section className="mx-auto grid max-w-5xl gap-10 px-6 py-16 md:grid-cols-2">
      <div className="space-y-3">
        <h2 className="font-heading text-2xl font-semibold text-foreground">{heading}</h2>
        {intro ? <p className="text-foreground/75">{intro}</p> : null}
        <address className="space-y-1 text-sm text-foreground/80 not-italic">
          {tenant.contact?.address ? <p>{tenant.contact.address}</p> : null}
          {tenant.contact?.phone ? (
            <p>
              <a href={`tel:${tenant.contact.phone}`} className="hover:underline">
                {tenant.contact.phone}
              </a>
            </p>
          ) : null}
          {tenant.contact?.email ? (
            <p>
              <a href={`mailto:${tenant.contact.email}`} className="hover:underline">
                {tenant.contact.email}
              </a>
            </p>
          ) : null}
        </address>
      </div>

      {enquiry}
    </section>
  );
}
