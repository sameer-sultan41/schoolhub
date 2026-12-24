import { z } from "zod";
import { ApplicationForm as ApplicationFormBody } from "@/components/application-form/form";
import { PlatformLinkCard } from "@/components/platform-link-card";
import { TRACKING_PATH } from "@/lib/application-token";
import { admissionsEnabled } from "@/lib/admissions-page";
import { env } from "@/lib/env";
import { isCustomDomainHost, platformSiteUrl } from "@/lib/host";
import { COPY } from "@/themes/default/copy";
import type { SectionProps } from "@/themes/types";

const schema = z.object({
  heading: z.string().default("Apply online"),
  intro: z.string().optional(),
  /** A blank value lets the parent choose among the open campaigns. */
  campaign_id: z.string().nullish(),
});

/**
 * The online application (admissions E1). The form posts from the browser to the public API
 * behind Turnstile, whose one widget is registered for the platform apex; on a school's custom
 * domain this renders a link to the platform subdomain instead (D2b).
 */
export function ApplicationForm({ section, tenant, host, pagePath }: SectionProps) {
  // Without the module every admissions call is a 404: render nothing rather than an error.
  if (!admissionsEnabled(tenant)) return null;
  const parsed = schema.safeParse(section.props);
  if (!parsed.success) return null;
  const { heading, intro, campaign_id: campaignId } = parsed.data;
  const copy = COPY.admissions.platformCard;

  return (
    <section className="mx-auto max-w-3xl space-y-6 px-6 py-16">
      <div className="space-y-3">
        <h2 className="font-heading text-2xl font-semibold text-foreground">{heading}</h2>
        {intro ? <p className="text-foreground/75">{intro}</p> : null}
      </div>
      {isCustomDomainHost(tenant.custom_domain, host) ? (
        <PlatformLinkCard
          body={copy.body}
          links={[
            {
              href: platformSiteUrl(tenant.slug, env.PLATFORM_DOMAIN, pagePath),
              label: copy.apply,
            },
            {
              href: platformSiteUrl(tenant.slug, env.PLATFORM_DOMAIN, TRACKING_PATH),
              label: copy.track,
            },
          ]}
        />
      ) : (
        <ApplicationFormBody
          apiOrigin={env.API_PUBLIC_ORIGIN}
          siteKey={env.TURNSTILE_SITE_KEY}
          tenantSlug={tenant.slug}
          campaignId={campaignId || null}
        />
      )}
    </section>
  );
}
