from django.urls import path

from apps.student_management.student_imports.viewset import StudentImportViewSet

urlpatterns = [
    path(
        "student-imports",
        StudentImportViewSet.as_view({"post": "create"}),
        name="student-imports",
    ),
    path(
        "student-imports/template",
        StudentImportViewSet.as_view({"get": "template"}),
        name="student-imports-template",
    ),
]
