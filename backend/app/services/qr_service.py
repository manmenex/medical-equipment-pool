from urllib.parse import parse_qsl, urlsplit

from app.core.config import settings

# See ADR-004: the hospital's own physical Item-No QR label is the only
# supported QR format. The application does not generate its own QR labels.
_MAX_ITEM_NO_LENGTH = 64

# Exact prefix of the retired, self-generated legacy scheme (see ADR-004,
# "MEP:{asset_number} intentionally retired"). Checked explicitly so a
# scanned legacy label is rejected with a distinct, controlled response
# instead of being silently treated as if it were a valid (but unknown)
# Item No.
_LEGACY_QR_PREFIX = "MEP:"

# D32: the hospital asset sticker encodes a URL whose `code` is the Item No.
# The printed stickers use http; the URL is never fetched, only the digits are used.
_URL_ALLOWED_SCHEMES = {"http", "https"}
_URL_ALLOWED_KEYS = {"code", "login"}
_MAX_URL_CODE_DIGITS = 20


def _extract_item_no_from_url(candidate: str) -> str:
    """Strict D32 parse of the hospital asset-page URL. Raises ValueError.

    Never includes the payload in the error message (it must not be logged).
    """
    host = settings.QR_ITEM_URL_HOST.strip().lower()
    path = settings.QR_ITEM_URL_PATH.strip()
    if not host or not path:
        raise ValueError("Scanned QR payload looks like a URL, not an Item No.")
    bad = ValueError("Scanned QR URL is not the supported hospital asset-page form.")
    try:
        parts = urlsplit(candidate)
        # `.port` raises ValueError on a malformed port; any port is rejected.
        if parts.port is not None:
            raise bad
        pairs = parse_qsl(parts.query, keep_blank_values=False, strict_parsing=True)
    except ValueError:
        raise bad from None
    if parts.scheme not in _URL_ALLOWED_SCHEMES or parts.fragment or parts.username is not None or parts.password is not None:
        raise bad
    if "@" in parts.netloc or ":" in parts.netloc or parts.netloc.lower() != host:
        raise bad
    if parts.path != path:
        raise bad
    keys = [k for k, _ in pairs]
    if not set(keys) <= _URL_ALLOWED_KEYS or keys.count("code") != 1 or keys.count("login") > 1:
        raise bad
    code = dict(pairs)["code"]
    if not (code.isascii() and code.isdigit() and 1 <= len(code) <= _MAX_URL_CODE_DIGITS):
        raise bad
    return code


def extract_item_no_from_qr(raw: str) -> str:
    """Extracts the internal Item No from a scanned QR payload.

    Deterministic and narrow by design: trim whitespace, then require a
    non-empty result no longer than the item_no column, that does not look
    like a URL, and that is not the retired legacy `MEP:{asset_number}`
    format (a scanner will decode *any* QR code it's pointed at, including
    an unrelated web-linked one or one of this application's own
    now-retired legacy labels -- "://" and the "MEP:" prefix are safe,
    cheap signals that this payload isn't a bare hospital item number,
    which also keeps a payload that could carry an external tracking URL
    out of anything a caller might log or persist).

    D32: if QR_ITEM_URL_HOST/PATH are configured, the one hospital asset-page
    URL form is also accepted (strict parse, see _extract_item_no_from_url).

    Raises ValueError on anything that fails those checks; callers are
    expected to translate that into a MalformedQrCodeError. No partial or
    fuzzy extraction is performed -- the trimmed payload is either a
    plausible Item No outright, or this raises.
    """
    candidate = raw.strip()
    if not candidate:
        raise ValueError("Scanned QR payload is empty.")
    if "://" in candidate and settings.QR_ITEM_URL_HOST.strip() and settings.QR_ITEM_URL_PATH.strip():
        return _extract_item_no_from_url(candidate)
    if len(candidate) > _MAX_ITEM_NO_LENGTH:
        raise ValueError("Scanned QR payload is too long to be a valid Item No.")
    if "://" in candidate:
        raise ValueError("Scanned QR payload looks like a URL, not an Item No.")
    if candidate.startswith(_LEGACY_QR_PREFIX):
        raise ValueError(
            "Scanned QR uses the retired legacy format and is not a supported hospital Item No."
        )
    return candidate
