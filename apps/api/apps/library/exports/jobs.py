"""The job types whose file `/library-exports/{job_id}:download` serves."""

from apps.library.views import CATALOGUE_EXPORT, FINE_REPORT_EXPORT, REPORT_EXPORT

CATALOGUE_EXPORT_JOB = "export.library"
LABELS_JOB = "library.copy-labels"
REPORT_EXPORT_JOB = "export.library-report"
FINE_REPORT_EXPORT_JOB = "export.library-fine-report"

#: The key that queues each job is the key that downloads its file.
DOWNLOAD_KEYS = {
    CATALOGUE_EXPORT_JOB: CATALOGUE_EXPORT,
    LABELS_JOB: CATALOGUE_EXPORT,
    REPORT_EXPORT_JOB: REPORT_EXPORT,
    FINE_REPORT_EXPORT_JOB: FINE_REPORT_EXPORT,
}
