import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlatformLinkCard } from "@/components/platform-link-card";
import { SiteChrome, UNAVAILABLE_METADATA, UnavailableNotice } from "@/app/site-shell";
import { admissionsEnabled } from "@/lib/admissions-page";
import { TRACKING_PATH } from "@/lib/application-token";
import { getSite } from "@/lib/content";
import { env } from "@/lib/env";
import { isCustomDomainHost, platformSiteUrl } from "@/lib/host";
import { resolveTenant } from "@/lib/tenant";
import { COPY } from "@/themes/default/copy";
import { TrackClient } from "./track-client";

/**
 * The private tracking page (admissions E2). A page about one applicant, so it is never indexed
 * and, with `Referrer-Policy: no-referrer` (next.config.ts), leaks nothing to links on it. It
 * reads the token in the browser; the server sees only the host.
 */
export async function generateMetadata(): Promise<Metadata> {
  const resolution = await resolveTenant();
  if (resolution.status !== "active") return UNAVAILABLE_METADATA;
  return { title: COPY.admissions.track.heading, robots: { index: false, follow: false } };
}

export default async function TrackPage() {
  const resolution = await resolveTenant();
  if (resolution.status === "unknown") notFound();
  if (resolution.status === "unavailable") return <UnavailableNotice />;

  const { tenant, host } = resolution;
  // Without the module every admissions call is a 404.
  if (!admissionsEnabled(tenant)) notFound();
  const site = await getSite(tenant.id, host);
  const card = COPY.admissions.platformCard;

  return (
    <SiteChrome tenant={tenant} site={site}>
      {isCustomDomainHost(tenant.custom_domain, host) ? (
        // Turnstile is registered for the platform apex only (D2b).
        <div className="mx-auto max-w-3xl px-6 py-16">
          <PlatformLinkCard
            body={card.body}
            links={[
              {
                href: platformSiteUrl(tenant.slug, env.PLATFORM_DOMAIN, TRACKING_PATH),
                label: card.track,
              },
            ]}
          />
        </div>
      ) : (
        <TrackClient
          apiOrigin={env.API_PUBLIC_ORIGIN}
          siteKey={env.TURNSTILE_SITE_KEY}
          tenantSlug={tenant.slug}
        />
      )}
    </SiteChrome>
  );
}
