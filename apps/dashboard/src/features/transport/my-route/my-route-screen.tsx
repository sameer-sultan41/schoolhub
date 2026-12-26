"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, Card, EmptyState, Skeleton } from "@schoolhub/ui";
import { Route as RouteIcon } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { Paths } from "@/config/paths";
import { useActiveRoutes } from "@/features/transport/assignments/use-active-routes";
import { ALL_ROUTES_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasAnyPermission } from "@/lib/permissions";
import { MyRouteCard } from "./my-route-card";

/** `/transport/my-route`: today's riders of each route the driver or attendant runs. The API gives
 * a crew member only their own routes; a viewer who gets every route is sent to Routes instead. */
export function MyRouteScreen() {
  const t = useTranslations("transport.myRoute");
  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
      </Toolbar>
      <MyRoutes />
    </>
  );
}

function MyRoutes() {
  const t = useTranslations("transport.myRoute");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: currentUser, isError: isUserError } = useCurrentUser();
  const seesAllRoutes = hasAnyPermission(currentUser, ALL_ROUTES_KEYS);
  // A phone keeps this page open overnight, so coming back to it reads today's routes.
  const routes = useActiveRoutes({
    enabled: currentUser !== undefined && !seesAllRoutes,
    refetchOnWindowFocus: true,
  });

  if (seesAllRoutes) {
    return (
      <Card>
        <EmptyState
          icon={RouteIcon}
          title={t("notCrewTitle")}
          description={t("notCrewDescription")}
          action={
            <Button variant="outline" asChild>
              <Link href={Paths.TRANSPORT_ROUTES}>{t("openRoutes")}</Link>
            </Button>
          }
        />
      </Card>
    );
  }
  if (isUserError) {
    return (
      <Card>
        <p className="p-6 text-sm text-muted-foreground">{tCommon("permissionsLoadFailed")}</p>
      </Card>
    );
  }
  if (routes.data === undefined && routes.error) {
    return (
      <LoadErrorCard
        message={resolveErrorMessage(routes.error, tErrors, t("loadError"))}
        onRetry={() => {
          void routes.refetch();
        }}
      />
    );
  }
  if (routes.data === undefined) {
    return (
      <div role="status">
        <span className="sr-only">{tCommon("loading")}</span>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (routes.data.length === 0) {
    return (
      <Card>
        <EmptyState icon={RouteIcon} title={t("emptyTitle")} description={t("emptyDescription")} />
      </Card>
    );
  }
  return (
    <div className="space-y-5">
      {routes.data.map((route) => (
        <MyRouteCard key={route.id} route={route} />
      ))}
    </div>
  );
}
