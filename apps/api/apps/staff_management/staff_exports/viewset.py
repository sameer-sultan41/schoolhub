"""`/staff-exports/{job_id}:download`: the file of a finished staff export (module doc §16)."""

from __future__ import annotations

from apps.staff_management import uploads
from apps.staff_management.views import _StaffModuleViewSetMixin
from core.jobs.downloads import JobFileDownloadViewSet

# As `POST /staff-exports` (`staff/viewset.py`) queues it.
EXPORT_JOB = "export.staff"


class StaffExportDownloadViewSet(_StaffModuleViewSetMixin, JobFileDownloadViewSet):
    """`POST /staff-exports/{job_id}:download`."""

    job_type = EXPORT_JOB
    file_purpose = uploads.STAFF_EXPORT.key
    required_feature = "module.staff"
    required_permission = "staff.staff.export"
