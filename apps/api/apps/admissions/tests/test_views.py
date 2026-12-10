"""`HoldsAlsoRequiredKeys`: the all-of check fails closed on an action with no route key."""

from __future__ import annotations

from types import SimpleNamespace
from unittest import mock

from django.test import SimpleTestCase
from django.urls import URLPattern, URLResolver, get_resolver

from apps.admissions.views import HoldsAlsoRequiredKeys

EXTRA = "students.student.create"


def _view(*, mapped: bool) -> SimpleNamespace:
    return SimpleNamespace(
        action="enroll",
        also_required_permissions={"enroll": (EXTRA,)},
        required_permission_map={"enroll": "admissions.application.enroll"} if mapped else {},
    )


def _view_classes(patterns) -> set[type]:
    found: set[type] = set()
    for pattern in patterns:
        if isinstance(pattern, URLResolver):
            found |= _view_classes(pattern.url_patterns)
        elif isinstance(pattern, URLPattern):
            cls = getattr(pattern.callback, "cls", None)
            if cls is not None:
                found.add(cls)
    return found


class HoldsAlsoRequiredKeysTests(SimpleTestCase):
    def check(self, view: SimpleNamespace) -> bool:
        request = SimpleNamespace(user=object())
        with mock.patch("apps.admissions.views.effective_permission_keys", return_value={EXTRA}):
            return HoldsAlsoRequiredKeys().has_permission(request, view)

    def test_a_mapped_action_with_every_extra_key_is_allowed(self) -> None:
        self.assertTrue(self.check(_view(mapped=True)))

    def test_an_extra_key_on_an_action_without_a_route_key_is_refused(self) -> None:
        # Holding the extra key is not enough: the route key would fall back to the view key.
        self.assertFalse(self.check(_view(mapped=False)))

    def test_every_routed_view_maps_the_actions_it_names_extra_keys_for(self) -> None:
        checked = 0
        for cls in _view_classes(get_resolver().url_patterns):
            extra = getattr(cls, "also_required_permissions", None)
            if not extra:
                continue
            checked += 1
            mapped = set(getattr(cls, "required_permission_map", {}))
            with self.subTest(view=cls.__name__):
                self.assertLessEqual(set(extra), mapped)
        self.assertGreaterEqual(checked, 1)
