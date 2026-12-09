import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_get_settings(authenticated_client):
    client, _ = authenticated_client
    response = await client.get("/api/settings")
    assert response.status_code == 200
    data = response.json()
    assert data["preferred_language"] == "en"
    assert data["default_map_lat"] is None
    assert data["map_tile_set"] == "auto"
    assert data["profile_public"] is False


@pytest.mark.asyncio
async def test_update_settings(authenticated_client):
    client, _ = authenticated_client
    response = await client.put(
        "/api/settings",
        json={
            "preferred_language": "en",
            "default_map_lat": 52.1,
            "default_map_lng": 5.3,
            "default_map_zoom": 7,
            "map_tile_set": "carto-dark",
            "profile_public": True,
            "show_ratings": False,
        },
    )
    assert response.status_code == 200
    data = response.json()
    assert data["preferred_language"] == "en"
    assert data["default_map_lat"] == 52.1
    assert data["default_map_lng"] == 5.3
    assert data["default_map_zoom"] == 7
    assert data["map_tile_set"] == "carto-dark"
    assert data["profile_public"] is True
    assert data["show_ratings"] is False


@pytest.mark.asyncio
async def test_update_settings_invalid_language(authenticated_client):
    client, _ = authenticated_client
    response = await client.put(
        "/api/settings",
        json={"preferred_language": "fr"},
    )
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_update_settings_invalid_map_tile_set(authenticated_client):
    client, _ = authenticated_client
    response = await client.put(
        "/api/settings",
        json={"map_tile_set": "not-a-real-tile-set"},
    )
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_settings_unauthenticated(client: AsyncClient):
    response = await client.get("/api/settings")
    assert response.status_code == 401


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "tile_set",
    [
        "simple",
        "simple-light",
        "simple-dark",
        "carto-voyager",
        "terrain",
        "esri-hybrid",
    ],
)
async def test_update_settings_accepts_new_map_styles(authenticated_client, tile_set):
    """The simple, terrain and hybrid map styles can be saved."""
    client, _ = authenticated_client
    response = await client.put("/api/settings", json={"map_tile_set": tile_set})
    assert response.status_code == 200
    assert response.json()["map_tile_set"] == tile_set
    assert (await client.get("/api/settings")).json()["map_tile_set"] == tile_set


def test_map_tile_sets_match_the_frontend_style_picker():
    """Every style the frontend offers can be saved, and nothing else."""
    import re
    from pathlib import Path

    from app.schemas.settings import MAP_TILE_SETS

    source = Path(__file__).resolve().parents[2] / "frontend/src/lib/mapTiles.ts"
    if not source.exists():
        pytest.skip("frontend sources not available")
    options = source.read_text().split("MAP_TILE_OPTIONS", 1)[1].split("];", 1)[0]
    frontend_ids = re.findall(r"\{ id: '([a-z-]+)'", options)
    assert frontend_ids
    assert set(frontend_ids) == set(MAP_TILE_SETS)
