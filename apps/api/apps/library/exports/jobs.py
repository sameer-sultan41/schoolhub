"""The job types whose file `/library-exports/{job_id}:download` serves."""

CATALOGUE_EXPORT_JOB = "export.library"
LABELS_JOB = "library.copy-labels"

DOWNLOADABLE_JOBS = (CATALOGUE_EXPORT_JOB, LABELS_JOB)
