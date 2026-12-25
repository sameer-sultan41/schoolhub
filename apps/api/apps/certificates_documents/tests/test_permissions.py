"""The permission keys the module registers (certificates-documents.md §4)."""

from django.test import SimpleTestCase

from core.rbac.registry import registry
from core.rbac.roles import ALL_TENANT_ROLES

EXPECTED = {
    "school_owner": {"revocation.view"},
    "school_admin": {
        "template.view",
        "template.create",
        "template.update",
        "template.delete",
        "document.generate",
        "document.view",
        "document.reassign",
        "certificate.approve",
        "certificate.issue",
        "certificate.revoke",
        "certificate.export",
        "revocation.view",
    },
    "principal": {
        "template.view",
        "document.view",
        "certificate.approve",
        "certificate.revoke",
        "certificate.export",
        "revocation.view",
    },
    "hr_staff": {"template.view", "document.generate", "document.view"},
    "class_teacher": {"template.view", "document.generate", "document.view"},
    "it_admin": {"template.view", "template.create", "template.update"},
    "student": {"certificate.request"},
    "guardian": {"certificate.request"},
}

# The key that opens the screen each action sits on. `certificate.request` is left out: the
# portal lists a family's own certificates by scope, without a staff read key.
READ_KEYS_FOR = {
    "template.create": {"template.view"},
    "template.update": {"template.view"},
    "template.delete": {"template.view"},
    "document.generate": {"template.view", "document.view"},
    "document.reassign": {"document.view"},
    "certificate.approve": {"document.view"},
    "certificate.issue": {"document.view"},
    "certificate.revoke": {"document.view"},
    "certificate.export": {"document.view"},
}


def keys_of(role: str) -> set[str]:
    prefix = "certificates."
    return {
        key.removeprefix(prefix) for key in registry.keys_for_role(role) if key.startswith(prefix)
    }


class DefaultKeyTests(SimpleTestCase):
    def test_default_role_keys(self) -> None:
        for role in ALL_TENANT_ROLES:
            with self.subTest(role=role):
                self.assertEqual(keys_of(role), EXPECTED.get(role, set()))

    def test_every_action_holder_can_open_the_screen_it_is_on(self) -> None:
        for role in ALL_TENANT_ROLES:
            held = keys_of(role)
            for action in held & set(READ_KEYS_FOR):
                with self.subTest(role=role, action=action):
                    self.assertLessEqual(READ_KEYS_FOR[action], held)
