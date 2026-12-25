"""`/routes/{id}/route-stops` and `:reorder-stops` (transport.md §5.3, §11)."""

from __future__ import annotations

import datetime
import uuid

from django.test import SimpleTestCase
from rest_framework import status

from apps.transport.models import Route, RouteStop
from apps.transport.route_stops.services import stop_time_warnings
from apps.transport.tests.factories import UserFactory, authenticate, grant
from apps.transport.tests.route_base import ALL_KEYS, ROUTES, UPDATE, RouteTestCase
from core.audit.models import AuditLog


class RouteStopTests(RouteTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.allow(*ALL_KEYS)
        self.line = self.route()
        self.url = f"{ROUTES}/{self.line.pk}/route-stops"

    def add(self, name: str, **fields):
        return self.client.post(self.url, {"name": name, **fields}, format="json")

    def reorder(self, *stop_ids, route: Route | None = None):
        return self.client.post(
            f"{ROUTES}/{(route or self.line).pk}:reorder-stops",
            {"stop_ids": [str(pk) for pk in stop_ids]},
            format="json",
        )

    def names(self) -> list[str]:
        return [stop["name"] for stop in self.client.get(self.url).json()["data"]]

    def test_new_stops_go_to_the_end(self) -> None:
        for name in ("One", "Two", "Three"):
            self.assertEqual(self.add(name).status_code, status.HTTP_201_CREATED)

        self.assertEqual(self.names(), ["One", "Two", "Three"])

    def test_every_write_needs_the_route_update_key(self) -> None:
        stop = self.stop(self.line)
        user = UserFactory(tenant=self.tenant)
        grant(user, *(key for key in ALL_KEYS if key != UPDATE))
        authenticate(self.client, user)

        for response in (
            self.add("New"),
            self.client.patch(f"{self.url}/{stop.pk}", {"name": "X"}, format="json"),
            self.client.delete(f"{self.url}/{stop.pk}"),
            self.reorder(stop.pk),
        ):
            self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_reorder_swaps_first_and_last(self) -> None:
        one, two, three = (self.stop(self.line, name=name) for name in ("One", "Two", "Three"))

        response = self.reorder(three.pk, two.pk, one.pk)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.json())
        self.assertEqual(self.names(), ["Three", "Two", "One"])
        entry = AuditLog.objects.get(resource_id=self.line.pk, action="reorder_stops")
        self.assertEqual(entry.after["stop_ids"][0], str(three.pk))

    def test_reorder_with_missing_or_foreign_stop_is_422(self) -> None:
        one, two = self.stop(self.line, name="One"), self.stop(self.line, name="Two")
        foreign = self.stop(self.route())

        for ids in (
            [one.pk],
            [two.pk, one.pk, foreign.pk],
            [two.pk, foreign.pk],
            [two.pk, two.pk],
            [two.pk, one.pk, one.pk],
            [],
        ):
            with self.subTest(ids=ids):
                response = self.reorder(*ids)

                self.assertEqual(response.status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)
                self.assertEqual(self.field_errors(response), {"stop_ids"})
        self.assertEqual(self.names(), ["One", "Two"])

    def test_a_deleted_stop_leaves_the_list_and_its_place(self) -> None:
        one, two = self.stop(self.line, name="One"), self.stop(self.line, name="Two")

        self.assertEqual(
            self.client.delete(f"{self.url}/{two.pk}").status_code, status.HTTP_204_NO_CONTENT
        )
        self.add("Three")

        self.assertEqual(self.names(), ["One", "Three"])
        self.assertEqual(self.reorder(one.pk).status_code, status.HTTP_422_UNPROCESSABLE_ENTITY)

    def test_the_list_offers_no_search_or_sort(self) -> None:
        self.stop(self.line, name="One")
        self.stop(self.line, name="Two")

        listed = self.client.get(self.url, {"search": "One", "ordering": "-sequence"})

        self.assertEqual([stop["name"] for stop in listed.json()["data"]], ["One", "Two"])

    def test_unordered_times_save_with_warning(self) -> None:
        self.add("One", pickup_time="07:30")

        response = self.add("Two", pickup_time="07:10")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.json())
        self.assertEqual(response.json()["data"]["warnings"], ["pickup_out_of_order"])
        listed = self.client.get(self.url).json()["data"]
        self.assertEqual([stop["warnings"] for stop in listed], [[], ["pickup_out_of_order"]])

    def test_negative_fee_and_impossible_coordinates_are_refused(self) -> None:
        for field, value in (("fee_amount", "-1"), ("latitude", "90.1"), ("longitude", "-181")):
            with self.subTest(field=field):
                response = self.add("Bad", **{field: value})

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertEqual(self.field_errors(response), {field})

    def test_a_stop_is_not_found_under_another_route(self) -> None:
        stop = self.stop(self.route())

        self.assertEqual(
            self.client.get(f"{self.url}/{stop.pk}").status_code, status.HTTP_404_NOT_FOUND
        )


class StopTimeWarningTests(SimpleTestCase):
    def warnings(self, *drops: int | None) -> list[list[str]]:
        stops = [
            RouteStop(id=uuid.uuid4(), drop_time=None if hour is None else datetime.time(hour))
            for hour in drops
        ]
        found = stop_time_warnings(stops)
        return [[str(code) for code in found[stop.pk]] for stop in stops]

    def test_drops_may_run_in_the_same_order_or_in_reverse(self) -> None:
        self.assertEqual(self.warnings(13, 14, 15), [[], [], []])
        self.assertEqual(self.warnings(15, None, 14, 13), [[], [], [], []])
        self.assertEqual(self.warnings(13, 15, 14), [[], [], ["drop_out_of_order"]])

    def test_a_mostly_reversed_run_is_judged_in_reverse(self) -> None:
        self.assertEqual(self.warnings(17, 14, 15, 13), [[], ["drop_out_of_order"], [], []])
