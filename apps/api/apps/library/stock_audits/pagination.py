from __future__ import annotations

from rest_framework.response import Response

from apps.library.models import StockAuditDifference
from core.api.pagination import PageNumberPagination


class DifferencePagination(PageNumberPagination):
    """Adds the size of every list of differences to `meta`, beside the page of one of them."""

    #: Set by the view before it answers.
    counts: dict[str, int]

    def get_paginated_response(self, data) -> Response:
        response = super().get_paginated_response(data)
        response.data["meta"]["counts"] = self.counts
        return response

    def get_paginated_response_schema(self, schema):
        paginated = super().get_paginated_response_schema(schema)
        paginated["properties"]["meta"]["properties"]["counts"] = {
            "type": "object",
            "properties": {kind: {"type": "integer"} for kind in StockAuditDifference.values},
            "required": StockAuditDifference.values,
        }
        return paginated
