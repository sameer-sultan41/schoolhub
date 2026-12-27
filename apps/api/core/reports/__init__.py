"""The report registry and the one access check every report goes through (ADR-0053).

A module declares its reports in its own ``report_catalog.py``, the way it declares AI features
in ``ai.py``; ``load_module_reports`` imports them when the app is ready.
``apps/reporting_analytics`` runs, exports and schedules what is registered here.
"""
