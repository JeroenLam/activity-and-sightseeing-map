"""Tests that the offline sync API is gone (issue #26).

The frontend now assumes it is always online and writes every change
straight through to the regular REST endpoints. The ``/api/sync`` endpoints,
the change feed and the ``base_sync_version`` conflict checks that only
served the offline queue were removed.
"""

import pytest
from sqlalchemy import func, select

from app.models import SyncConflict, SyncEvent

LOCATION = {
    "type": "Feature",
    "geometry": {"type": "Point", "coordinates": [5.0, 52.0]},
    "properties": {"name": "Somewhere"},
}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/api/sync/status"),
        ("get", "/api/sync/bootstrap"),
        ("get", "/api/sync/changes"),
        ("get", "/api/sync/conflicts"),
        ("post", "/api/sync/push"),
        ("post", "/api/sync/conflicts/1/resolve"),
    ],
)
async def test_sync_endpoints_are_removed(authenticated_client, method, path):
    client, _ = authenticated_client
    response = await client.request(method.upper(), path, json={})
    assert response.status_code == 404


@pytest.mark.asyncio
async def test_stale_base_sync_version_no_longer_conflicts(authenticated_client):
    """An old client sending ``base_sync_version`` is not rejected with 409."""
    client, _ = authenticated_client
    created = await client.post("/api/locations", json=LOCATION)
    location_id = created.json()["id"]

    response = await client.put(
        f"/api/locations/{location_id}",
        json={
            "type": "Feature",
            "properties": {"name": "Renamed", "base_sync_version": 0},
        },
    )

    assert response.status_code == 200
    assert response.json()["properties"]["name"] == "Renamed"


@pytest.mark.asyncio
async def test_stale_base_sync_version_is_ignored_for_types_and_settings(
    authenticated_client,
):
    client, _ = authenticated_client
    created = await client.post(
        "/api/types", json={"name": "Museum", "color": "#FF0000"}
    )
    type_id = created.json()["id"]

    type_response = await client.put(
        f"/api/types/{type_id}", json={"name": "Zoo", "base_sync_version": 0}
    )
    settings_response = await client.put(
        "/api/settings", json={"default_map_zoom": 9, "base_sync_version": 0}
    )

    assert type_response.status_code == 200
    assert type_response.json()["name"] == "Zoo"
    assert settings_response.status_code == 200
    assert settings_response.json()["default_map_zoom"] == 9


@pytest.mark.asyncio
async def test_mutations_do_not_record_sync_events(authenticated_client, db_session):
    """Writes no longer append to the legacy change feed or conflict tables."""
    client, _ = authenticated_client
    created = await client.post("/api/locations", json=LOCATION)
    location_id = created.json()["id"]
    await client.put(
        f"/api/locations/{location_id}",
        json={"type": "Feature", "properties": {"rating": 4}},
    )
    await client.post(
        "/api/locations/bulk-update",
        json={"location_ids": [location_id], "properties": {"year_to_add": 2024}},
    )
    await client.delete(f"/api/locations/{location_id}")
    type_response = await client.post(
        "/api/types", json={"name": "Park", "color": "#00FF00"}
    )
    await client.put(f"/api/types/{type_response.json()['id']}", json={"name": "P"})
    await client.delete(f"/api/types/{type_response.json()['id']}")
    await client.put("/api/settings", json={"show_ratings": False})

    events = await db_session.scalar(select(func.count()).select_from(SyncEvent))
    conflicts = await db_session.scalar(select(func.count()).select_from(SyncConflict))
    assert events == 0
    assert conflicts == 0
