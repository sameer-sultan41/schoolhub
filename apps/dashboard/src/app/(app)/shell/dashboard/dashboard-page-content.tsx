"use client";

import { Fragment } from "react";
import { useTranslations } from "next-intl";

import { Container } from "@/app/(app)/shell/partials/common/container";
import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { ChannelStats } from "@/app/(app)/shell/dashboard/channel-stats";
import { EarningsChart } from "@/app/(app)/shell/dashboard/earnings-chart";
import { EntryCallout } from "@/app/(app)/shell/dashboard/entry-callout";
import { Highlights } from "@/app/(app)/shell/dashboard/highlights";
import { TeamMeeting } from "@/app/(app)/shell/dashboard/team-meeting";
import { Teams } from "@/app/(app)/shell/dashboard/teams";
import { SetupCard } from "@/features/onboarding/setup-card";
import { TodayRow } from "@/features/reporting/home/today-row";

// The staff home. The widget grid's layout is Metronic's Demo1 landing page; every widget reads
// this school's own data.
export function DashboardPageContent() {
  const t = useTranslations("dashboard");

  return (
    <Fragment>
      <Container>
        <Toolbar>
          <ToolbarHeading title={t("title")} />
        </Toolbar>
      </Container>
      <Container>
        <div className="grid gap-5 lg:gap-7.5">
          {/* Onboarding's "Finish setting up" card, first on the page while setup is unfinished
              (platform-admin §20: a rebuilt home page keeps it). It renders nothing otherwise. */}
          <SetupCard />
          <TodayRow />
          <div className="grid items-stretch gap-y-5 lg:grid-cols-3 lg:gap-7.5">
            <div className="lg:col-span-1">
              <div className="grid h-full grid-cols-2 items-stretch gap-5 lg:gap-7.5">
                <ChannelStats />
              </div>
            </div>
            <div className="lg:col-span-2">
              <EntryCallout className="h-full" />
            </div>
          </div>
          <div className="grid items-stretch gap-5 lg:grid-cols-3 lg:gap-7.5">
            <div className="lg:col-span-1">
              <Highlights limit={3} />
            </div>
            <div className="lg:col-span-2">
              <EarningsChart />
            </div>
          </div>
          <div className="grid items-stretch gap-5 lg:grid-cols-3 lg:gap-7.5">
            <div className="lg:col-span-1">
              <TeamMeeting />
            </div>
            <div className="lg:col-span-2">
              <Teams />
            </div>
          </div>
        </div>
      </Container>
    </Fragment>
  );
}
