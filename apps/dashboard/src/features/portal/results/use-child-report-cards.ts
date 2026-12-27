import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { fetchAllPages } from "@/features/portal/fetch-all-pages";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type ReportCardRecord } from "@/services";
import { PARENT_PORTAL_QUERY_MODULE } from "@/services/modules/parent-portal/parent-portal-constant";
import { isReportCardDownloadable } from "@/services/modules/report-cards/report-cards-helper";

/** A child's report cards that have a PDF, by exam. The API answers a family with published cards
 * only, so an exam has at most one. Nothing is asked for without the key. */
export function useChildReportCards(studentId: string) {
  const { data: user } = useCurrentUser();
  const query = useQuery({
    queryKey: queryKeys.list(PARENT_PORTAL_QUERY_MODULE, "report-cards", { studentId }),
    queryFn: () =>
      fetchAllPages((cursor) =>
        Services.reportCards.fetchReportCardsPage({ studentId, cursor, pageSize: 100 }),
      ),
    enabled: hasPermission(user, "exams.report-card.view"),
  });

  const byExam = useMemo(() => {
    const cards = new Map<string, ReportCardRecord>();
    for (const card of query.data ?? []) {
      if (card.exam_id && isReportCardDownloadable(card)) cards.set(card.exam_id, card);
    }
    return cards;
  }, [query.data]);

  return {
    byExam,
    // A failed re-read keeps the buttons it already has.
    isError: query.isError && query.data === undefined,
    refetch: query.refetch,
  };
}
