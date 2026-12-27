"""Routes for the examinations module — examinations.md §16.

Explicit `path()` entries come before `*router.urls` so a colon-action is not
swallowed by the router's detail pattern (`grading-scales/<pk>` matches
`<uuid>:set-default` quite happily otherwise), matching every other module.

**Grade bands are hand-routed rather than registered.** §16 nests them under
their scale (`/grading-scales/{id}/grade-bands`), and `SimpleRouter` cannot
express a nested collection. Two `path()` entries — collection and detail — are
the whole of what the nesting costs, and they are clearer than a router plugin
for one resource. `scale_pk` is the kwarg `GradeBandViewSet.get_scale` reads.

**Some actions sit under `/exams` but belong to other viewsets.**
`:publish-schedule` and `/schedule-conflicts` are `ExamScheduleViewSet`'s, and
`:issue-admit-cards` is `AdmitCardViewSet.issue`, because in each case the
*exam* is what the caller addresses while the logic and the permission key
belong to the resource being produced. Routing them from the owning viewset
keeps each action's `required_permission_map` beside the rest of its
resource's.
"""

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.examinations.views import (
    AdmitCardViewSet,
    ExamReportDownloadViewSet,
    ExamReportView,
    ExamScheduleViewSet,
    ExamSubjectViewSet,
    ExamViewSet,
    GradeBandViewSet,
    GradingScaleViewSet,
    MarksImportViewSet,
    MarksViewSet,
    QuestionBankViewSet,
    QuestionPaperDownloadViewSet,
    QuestionViewSet,
    ReportCardViewSet,
    ResultViewSet,
)

router = SimpleRouter(trailing_slash=False)
router.register("grading-scales", GradingScaleViewSet, basename="grading-scales")
router.register("exams", ExamViewSet, basename="exams")
router.register("exam-subjects", ExamSubjectViewSet, basename="exam-subjects")
router.register("exam-schedules", ExamScheduleViewSet, basename="exam-schedules")
router.register("admit-cards", AdmitCardViewSet, basename="admit-cards")
router.register("marks", MarksViewSet, basename="marks")
router.register("results", ResultViewSet, basename="results")
router.register("report-cards", ReportCardViewSet, basename="report-cards")
router.register("question-banks", QuestionBankViewSet, basename="question-banks")

urlpatterns = [
    path(
        "reports/exam-summary",
        ExamReportView.as_view(),
        name="exam-report-summary",
    ),
    path(
        "exam-report-exports/<uuid:pk>:download",
        ExamReportDownloadViewSet.as_view({"post": "download"}),
        name="exam-report-exports-download",
    ),
    path(
        "question-banks/<uuid:pk>:assemble-paper",
        QuestionBankViewSet.as_view({"post": "assemble_paper"}),
        name="question-banks-assemble-paper",
    ),
    path(
        "question-papers/<uuid:pk>:download",
        QuestionPaperDownloadViewSet.as_view({"post": "download"}),
        name="question-papers-download",
    ),
    path(
        "question-banks/<uuid:bank_pk>/questions",
        QuestionViewSet.as_view({"get": "list", "post": "create"}),
        name="questions",
    ),
    path(
        "question-banks/<uuid:bank_pk>/questions/<uuid:pk>",
        QuestionViewSet.as_view(
            {"get": "retrieve", "patch": "partial_update", "delete": "destroy"}
        ),
        name="questions-detail",
    ),
    path(
        "question-banks/<uuid:bank_pk>/questions/<uuid:pk>:approve",
        QuestionViewSet.as_view({"post": "approve"}),
        name="questions-approve",
    ),
    path(
        "exams/<uuid:pk>:process-results",
        ResultViewSet.as_view({"post": "process"}),
        name="exams-process-results",
    ),
    path(
        "exams/<uuid:pk>:approve-results",
        ResultViewSet.as_view({"post": "approve"}),
        name="exams-approve-results",
    ),
    path(
        "exams/<uuid:pk>:send-results-back",
        ResultViewSet.as_view({"post": "send_back"}),
        name="exams-send-results-back",
    ),
    path(
        "exams/<uuid:pk>:publish-results",
        ResultViewSet.as_view({"post": "publish"}),
        name="exams-publish-results",
    ),
    path(
        "results/<uuid:pk>:withhold",
        ResultViewSet.as_view({"post": "withhold"}),
        name="results-withhold",
    ),
    path(
        "exams/<uuid:pk>:generate-report-cards",
        ReportCardViewSet.as_view({"post": "generate"}),
        name="exams-generate-report-cards",
    ),
    path(
        "exams/<uuid:pk>:publish-report-cards",
        ReportCardViewSet.as_view({"post": "publish"}),
        name="exams-publish-report-cards",
    ),
    path(
        "report-cards/<uuid:pk>:download",
        ReportCardViewSet.as_view({"post": "download"}),
        name="report-cards-download",
    ),
    path(
        "marks/grid",
        # Not a list: one section's whole roll, no page and no filters.
        MarksViewSet.as_view({"get": "grid"}, pagination_class=None, filter_backends=[]),
        name="marks-grid",
    ),
    path(
        "marks:bulk-entry",
        MarksViewSet.as_view({"post": "bulk_entry"}),
        name="marks-bulk-entry",
    ),
    path(
        "marks-imports",
        MarksImportViewSet.as_view({"post": "create"}),
        name="marks-imports",
    ),
    path(
        "exam-subjects/<uuid:pk>:lock-marks",
        MarksViewSet.as_view({"post": "lock"}),
        name="exam-subjects-lock-marks",
    ),
    path(
        "exam-subjects/<uuid:pk>:unlock-marks",
        MarksViewSet.as_view({"post": "unlock"}),
        name="exam-subjects-unlock-marks",
    ),
    path(
        "exams/<uuid:pk>/marks-progress",
        MarksViewSet.as_view({"get": "progress"}, pagination_class=None, filter_backends=[]),
        name="exams-marks-progress",
    ),
    path(
        "exams/<uuid:pk>:publish-schedule",
        ExamScheduleViewSet.as_view({"post": "publish"}),
        name="exams-publish-schedule",
    ),
    path(
        "exams/<uuid:pk>/schedule-conflicts",
        # Not a list: no page and no filters, so the contract shows neither.
        ExamScheduleViewSet.as_view(
            {"get": "schedule_conflicts"}, pagination_class=None, filter_backends=[]
        ),
        name="exams-schedule-conflicts",
    ),
    path(
        "exams/<uuid:pk>:issue-admit-cards",
        AdmitCardViewSet.as_view({"post": "issue"}),
        name="exams-issue-admit-cards",
    ),
    path(
        "admit-cards/<uuid:pk>:revoke",
        AdmitCardViewSet.as_view({"post": "revoke"}),
        name="admit-cards-revoke",
    ),
    path(
        "admit-cards/<uuid:pk>:download",
        AdmitCardViewSet.as_view({"post": "download"}),
        name="admit-cards-download",
    ),
    path(
        "grading-scales/<uuid:pk>:set-default",
        GradingScaleViewSet.as_view({"post": "set_default"}),
        name="grading-scales-set-default",
    ),
    path(
        "grading-scales/<uuid:scale_pk>/grade-bands",
        GradeBandViewSet.as_view({"get": "list", "post": "create"}),
        name="grade-bands",
    ),
    path(
        "grading-scales/<uuid:scale_pk>/grade-bands/<uuid:pk>",
        GradeBandViewSet.as_view(
            {"get": "retrieve", "patch": "partial_update", "delete": "destroy"}
        ),
        name="grade-bands-detail",
    ),
    *router.urls,
]
