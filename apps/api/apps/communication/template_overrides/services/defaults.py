"""The platform default templates a tenant may override (G1)."""

from __future__ import annotations

from core.notifications.catalog import registry as trigger_catalog
from core.notifications.templates import registry as platform_templates


def platform_defaults() -> list[dict]:
    """Every registered `(code, channel)` default, with its trigger's description.

    Read from the in-memory registries only, so the answer holds no tenant data and
    is the same for every tenant. Templates of modules a tenant has switched off are
    listed too: an override for them is harmless and keeps the list static.
    """
    descriptions: dict[str, str] = {}
    for trigger in trigger_catalog.all():
        descriptions.setdefault(trigger.template_code, trigger.description)
    return [
        {
            "code": template.code,
            "channel": template.channel,
            "subject": template.subject,
            "body": template.body,
            "variables": sorted(template.variables),
            "description": descriptions.get(template.code, ""),
        }
        for template in platform_templates.all()
    ]
