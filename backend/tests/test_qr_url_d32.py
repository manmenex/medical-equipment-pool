"""D32: strict acceptance of the hospital asset-page URL form for QR lookup."""

import pytest

from app.core.config import settings
from app.services.qr_service import extract_item_no_from_qr

HOST = "assets.example.invalid"
PATH = "/fake/path/asset.php"
BASE = f"https://{HOST}{PATH}"


@pytest.fixture
def url_enabled(monkeypatch):
    monkeypatch.setattr(settings, "QR_ITEM_URL_HOST", HOST)
    monkeypatch.setattr(settings, "QR_ITEM_URL_PATH", PATH)


def test_valid_url(url_enabled):
    assert extract_item_no_from_qr(f"{BASE}?code=123456") == "123456"
    assert extract_item_no_from_qr(f"  {BASE}?code=123456 ") == "123456"
    assert extract_item_no_from_qr(f"https://{HOST.upper()}{PATH}?code=7") == "7"


def test_http_scheme_accepted(url_enabled):
    assert extract_item_no_from_qr(f"http://{HOST}{PATH}?code=123456") == "123456"
    assert extract_item_no_from_qr(f"HTTP://{HOST}{PATH}?code=123456&login=1") == "123456"


def test_uppercase_scheme_accepted(url_enabled):
    assert extract_item_no_from_qr(f"HTTPS://{HOST}{PATH}?code=123456") == "123456"


def test_login_key_allowed(url_enabled):
    assert extract_item_no_from_qr(f"{BASE}?code=123456&login=1") == "123456"
    assert extract_item_no_from_qr(f"{BASE}?login=1&code=123456") == "123456"


@pytest.mark.parametrize(
    "payload",
    [
        f"https://other.example.invalid{PATH}?code=123456",
        f"https://{HOST}/other/asset.php?code=123456",
        f"https://{HOST}{PATH}/?code=123456",
        f"{BASE}?code=123456&x=1",
        f"{BASE}?code=1&code=2",
        f"{BASE}?code=12a456",
        f"{BASE}?code=",
        f"{BASE}?code=" + "1" * 21,
        f"{BASE}?code=١٢٣",
        f"{BASE}?login=1",
        f"{BASE}",
        f"{BASE}?code=123456#frag",
        f"https://user@{HOST}{PATH}?code=123456",
        f"https://user:pw@{HOST}{PATH}?code=123456",
        f"https://{HOST}:8443{PATH}?code=123456",
        f"ftp://{HOST}{PATH}?code=123456",
        f"https://assets.example.%69nvalid{PATH}?code=123456",
        f"https://{HOST}/fake/%70ath/asset.php?code=123456",
        f"https://assets.exämple.invalid{PATH}?code=123456",
        f"https://xn--assets-9ua.example.invalid{PATH}?code=123456",
        f"https://{HOST}.{PATH}?code=123456",
        f"https://{HOST}{PATH};x=1?code=123456",
        f"{BASE}?code=1;x=2;",
        f"{BASE}?code=1;x=2",
    ],
)
def test_bad_urls_rejected(url_enabled, payload):
    with pytest.raises(ValueError) as exc:
        extract_item_no_from_qr(payload)
    assert "123456" not in str(exc.value)


def test_url_rejected_when_not_configured(monkeypatch):
    monkeypatch.setattr(settings, "QR_ITEM_URL_HOST", "")
    monkeypatch.setattr(settings, "QR_ITEM_URL_PATH", "")
    with pytest.raises(ValueError):
        extract_item_no_from_qr(f"{BASE}?code=123456")
    monkeypatch.setattr(settings, "QR_ITEM_URL_HOST", HOST)
    with pytest.raises(ValueError):
        extract_item_no_from_qr(f"{BASE}?code=123456")


def test_bare_and_legacy_unchanged(url_enabled):
    assert extract_item_no_from_qr(" PHY-ITEM-001 ") == "PHY-ITEM-001"
    with pytest.raises(ValueError):
        extract_item_no_from_qr("MEP:AST-0004")
    with pytest.raises(ValueError):
        extract_item_no_from_qr("https://example.com/asset/123")


async def test_resolve_qr_endpoint_with_url(client, seeded_users, url_enabled):
    from tests.test_equipment import ROLE_ADMINISTRATOR, _auth_headers, _create_equipment_with_bcm

    headers = await _auth_headers(client, ROLE_ADMINISTRATOR)
    created = await _create_equipment_with_bcm(client, headers, "AST-D32-0001", item_no="123456", name="Url Target")
    resp = await client.post("/api/v1/equipment/resolve-qr", headers=headers, json={"raw_value": f"{BASE}?code=123456"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["id"] == created["id"]
    bad = await client.post(
        "/api/v1/equipment/resolve-qr", headers=headers, json={"raw_value": f"{BASE}?code=123456&x=1"}
    )
    assert bad.status_code == 400
    assert bad.json()["code"] == "MALFORMED_QR_CODE"
