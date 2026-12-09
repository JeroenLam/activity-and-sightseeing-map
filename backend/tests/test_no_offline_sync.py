"""Tests that the offline sync API is gone (issue #26).

The frontend now assumes it is always online and writes every change
straight through to the regular REST endpoints. The ``/api/sync`` endpoints,
the change feed and the ``base_sync_version`` conflict checks that only
served the offline queue were removed, and the schema they used (the
``sync_events``/``sync_conflicts`` tables and the ``sync_version`` columns)
is dropped by Alembic ``20261209_01`` and at startup.
"""

from pathlib import Path

import pytest
from sqlalchemy import create_engine, inspect, text

from alembic import command
from alembic.config import Config
from app.database import (
    LEGACY_SYNC_COLUMN_TABLES,
    LEGACY_SYNC_TABLES,
    ensure_schema_compatibility,
)
from app.models import Base

BACKEND_DIR = Path(__file__).resolve().parent.parent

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
async def test_responses_no_longer_carry_sync_version(authenticated_client):
    """The per-row ``sync_version`` counters are gone from the API."""
    client, _ = authenticated_client
    location = (await client.post("/api/locations", json=LOCATION)).json()
    location_type = (
        await client.post("/api/types", json={"name": "Park", "color": "#00FF00"})
    ).json()
    settings_body = (await client.get("/api/settings")).json()
    listed = (await client.get("/api/locations")).json()["features"][0]

    assert "sync_version" not in location["properties"]
    assert "sync_version" not in listed["properties"]
    assert "sync_version" not in location_type
    assert "sync_version" not in settings_body


# --- Legacy schema cleanup ---------------------------------------------------


def _create_legacy_sync_schema(sync_engine) -> None:
    """Build the current schema plus what the offline sync feature left behind."""
    Base.metadata.create_all(sync_engine)
    with sync_engine.begin() as conn:
        for table in LEGACY_SYNC_COLUMN_TABLES:
            conn.execute(
                text(
                    f"ALTER TABLE {table} "
                    "ADD COLUMN sync_version INTEGER NOT NULL DEFAULT 1"
                )
            )
        conn.execute(
            text(
                "CREATE TABLE sync_events (id INTEGER PRIMARY KEY, "
                "user_id VARCHAR(36) NOT NULL)"
            )
        )
        conn.execute(
            text("CREATE INDEX ix_sync_events_user_id ON sync_events (user_id)")
        )
        conn.execute(
            text(
                "CREATE TABLE sync_conflicts (id INTEGER PRIMARY KEY, "
                "user_id VARCHAR(36) NOT NULL)"
            )
        )


def _legacy_sync_leftovers(sync_engine) -> set[str]:
    """Names of legacy sync tables and ``table.sync_version`` columns present."""
    inspector = inspect(sync_engine)
    tables = set(inspector.get_table_names())
    found = {table for table in LEGACY_SYNC_TABLES if table in tables}
    for table in LEGACY_SYNC_COLUMN_TABLES:
        columns = {column["name"] for column in inspector.get_columns(table)}
        if "sync_version" in columns:
            found.add(f"{table}.sync_version")
    return found


def test_model_metadata_has_no_sync_schema():
    assert not set(LEGACY_SYNC_TABLES) & set(Base.metadata.tables)
    for table in LEGACY_SYNC_COLUMN_TABLES:
        assert "sync_version" not in Base.metadata.tables[table].columns


def test_startup_drops_legacy_sync_schema(tmp_path):
    """``ensure_schema_compatibility`` removes the leftovers, idempotently."""
    sync_engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    _create_legacy_sync_schema(sync_engine)
    assert len(_legacy_sync_leftovers(sync_engine)) == 5

    with sync_engine.begin() as conn:
        ensure_schema_compatibility(conn)
    with sync_engine.begin() as conn:
        ensure_schema_compatibility(conn)  # second run is a no-op

    assert _legacy_sync_leftovers(sync_engine) == set()
    sync_engine.dispose()


def test_startup_keeps_existing_rows_when_dropping_sync_columns(tmp_path):
    sync_engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    _create_legacy_sync_schema(sync_engine)
    with sync_engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id, email, display_name, preferred_language, "
                "map_tile_set, created_at) "
                "VALUES ('u1', 'a@example.com', 'A', 'en', 'auto', '2026-01-01')"
            )
        )
        ensure_schema_compatibility(conn)
        email = conn.execute(text("SELECT email FROM users WHERE id = 'u1'")).scalar()
    assert email == "a@example.com"
    sync_engine.dispose()


def test_alembic_migration_drops_and_restores_sync_schema(tmp_path, monkeypatch):
    """Upgrade drops the sync schema; downgrade puts empty tables/columns back."""
    db_file = tmp_path / "app.db"
    sync_engine = create_engine(f"sqlite:///{db_file}")
    _create_legacy_sync_schema(sync_engine)
    monkeypatch.setattr(
        "app.config.settings.database_url", f"sqlite+aiosqlite:///{db_file}"
    )
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))

    command.stamp(config, "20261120_01")
    command.upgrade(config, "20261209_01")
    assert _legacy_sync_leftovers(sync_engine) == set()

    command.downgrade(config, "20261120_01")
    assert len(_legacy_sync_leftovers(sync_engine)) == 5

    command.upgrade(config, "head")
    assert _legacy_sync_leftovers(sync_engine) == set()
    sync_engine.dispose()
