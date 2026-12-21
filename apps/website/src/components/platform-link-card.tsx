export interface PlatformLink {
  href: string;
  label: string;
}

/**
 * Sends a custom-domain visitor to the school's platform-subdomain admissions pages: the one
 * Turnstile widget is registered for the platform apex only (admissions D2b).
 */
export function PlatformLinkCard({ body, links }: { body: string; links: PlatformLink[] }) {
  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-6 text-card-foreground">
      <p>{body}</p>
      <div className="flex flex-wrap gap-3">
        {links.map((link) => (
          <a
            key={link.href}
            href={link.href}
            className="inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            {link.label}
          </a>
        ))}
      </div>
    </div>
  );
}
