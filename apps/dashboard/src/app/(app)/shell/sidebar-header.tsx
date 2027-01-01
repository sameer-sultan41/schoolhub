"use client";

import Link from "next/link";
import { ChevronFirst } from "lucide-react";

import { Button, cn } from "@schoolhub/ui";

import { PlatformLogo, PlatformMark } from "@/components/platform-logo";
import { Paths } from "@/config/paths";
import { useSettings } from "@/providers/settings-provider";

// Ported from packages/ui's layouts/demo1/components/sidebar-header.tsx, with our own logo. The
// `default-logo` and `small-logo` classes are how demo1.css swaps them when collapsed.
export function SidebarHeader() {
  const { settings, storeOption } = useSettings();

  const handleToggleClick = () => {
    storeOption("layouts.demo1.sidebarCollapse", !settings.layouts.demo1.sidebarCollapse);
  };

  return (
    <div className="sidebar-header relative hidden shrink-0 items-center justify-between px-3 lg:flex lg:px-6">
      <Link href={Paths.DASHBOARD}>
        <span className="default-logo">
          <PlatformLogo />
        </span>
        <span className="small-logo">
          <PlatformMark />
        </span>
      </Link>
      <Button
        onClick={handleToggleClick}
        size="sm"
        mode="icon"
        variant="outline"
        className={cn(
          "absolute start-full top-2/4 size-7 -translate-x-2/4 -translate-y-2/4 rtl:translate-x-2/4",
          settings.layouts.demo1.sidebarCollapse ? "ltr:rotate-180" : "rtl:rotate-180",
        )}
      >
        <ChevronFirst className="size-4!" />
      </Button>
    </div>
  );
}
