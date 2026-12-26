"use client";

import Link from "next/link";
import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge, Button } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import { useUnreadCount } from "@/features/notifications/use-unread-count";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";

/** The largest count the badge spells out; the link's name always carries the exact one. */
const MAX_BADGE_COUNT = 99;

/** The header's way to the viewer's inbox. Absent without the inbox key: a platform operator, or
 * a school's custom role that was never granted it. */
export function NotificationBell() {
  const { data: user } = useCurrentUser();
  return hasPermission(user, "platform.notification.view") ? <BellLink /> : null;
}

function BellLink() {
  const t = useTranslations("notifications");
  const unread = useUnreadCount().data?.unread ?? 0;

  return (
    <Button
      asChild
      variant="ghost"
      mode="icon"
      shape="circle"
      className="relative size-9 hover:bg-primary/10 hover:[&_svg]:text-primary"
    >
      <Link href={Paths.NOTIFICATIONS} aria-label={t("bell", { count: unread })}>
        <Bell aria-hidden="true" className="size-4.5!" />
        {unread > 0 && (
          <Badge
            aria-hidden="true"
            variant="destructive"
            size="xs"
            className="absolute -end-0.5 -top-0.5"
          >
            {unread > MAX_BADGE_COUNT ? `${String(MAX_BADGE_COUNT)}+` : unread}
          </Badge>
        )}
      </Link>
    </Button>
  );
}
