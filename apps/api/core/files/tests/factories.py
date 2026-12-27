from __future__ import annotations

import factory

from core.files.models import File, FileStatus


class FileFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = File

    storage_key = factory.Sequence(lambda n: f"tenants/test/academics.syllabus/{n}-file.pdf")
    original_name = factory.Sequence(lambda n: f"file-{n}.pdf")
    mime_type = "application/pdf"
    size_bytes = 1024
    # An open purpose: a test about a module-gated file names its own.
    purpose = "academics.syllabus"
    status = FileStatus.READY
