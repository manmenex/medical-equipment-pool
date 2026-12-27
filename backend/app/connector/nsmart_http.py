"""Read-only N Smart session (ported from NsmartPMCAL ``nsmart_http.py``).

The only POST is the login form. Every other request is a GET through
``guard_url``, which refuses any URL that could change data
(delete/insert/update/submit/...). Writing (PM/CAL PR5/PR6) will get its own
allow-listed session; nothing here can write.
"""
import logging
import re
import time
from urllib.parse import parse_qsl, urlparse

import httpx
from bs4 import BeautifulSoup

from app.connector.nsmart_source import NsmartError

HTTP_TIMEOUT = 60
HEADERS = {
    "User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                   "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "th-TH,th;q=0.9,en;q=0.8",
}
WRITE_WORDS = re.compile(r"delete|remove|insert|update|submit|:edit|button_|approve|cancel", re.I)

log = logging.getLogger("nsmart_connector.http")


class ReadOnlyViolation(NsmartError):
    pass


def guard_url(base: str, url: str) -> str:
    if not url.startswith(base):
        raise ReadOnlyViolation("URL นอก N Smart")
    parts = urlparse(url)
    if WRITE_WORDS.search(parts.path):
        raise ReadOnlyViolation("ไม่เปิดหน้าที่อาจแก้ข้อมูล")
    for key, value in parse_qsl(parts.query, keep_blank_values=True):
        if WRITE_WORDS.search(key) or WRITE_WORDS.search(value):
            raise ReadOnlyViolation("ไม่เปิด URL ที่มีคำสั่งแก้ข้อมูล")
    return url


def decode(resp: httpx.Response) -> str:
    """N Smart pages are TIS-620/windows-874, though some declare UTF-8."""
    ctype = (resp.headers.get("Content-Type") or "").lower()
    m = re.search(r"charset=([\w-]+)", ctype)
    charset = m.group(1) if m else ""
    if not charset:
        m = re.search(rb"charset=[\"']?([\w-]+)", resp.content[:2000], re.I)
        charset = m.group(1).decode("ascii", "ignore").lower() if m else "tis-620"
    if charset in ("windows-874", "tis-620", "x-windows-874", "iso-8859-11"):
        charset = "cp874"
    try:
        return resp.content.decode(charset)
    except (LookupError, UnicodeDecodeError):
        return resp.content.decode("cp874", errors="replace")


def soup_of(text: str) -> BeautifulSoup:
    return BeautifulSoup(text, "html.parser")


def is_login_page(soup: BeautifulSoup, url: str) -> bool:
    return soup.find("input", {"name": "pass"}) is not None or urlparse(url or "").path.lower().endswith("/index.php")


class ReadOnlySession:
    def __init__(self, base_url: str, username: str, password: str, *, verify_tls: bool = True,
                 transport: httpx.BaseTransport | None = None, pause: float = 0.4, sleep=time.sleep):
        self.base = base_url.rstrip("/") + "/"
        self._username, self._password = username, password
        self.http = httpx.Client(headers={**HEADERS, "Referer": self.base + "default.php"}, timeout=HTTP_TIMEOUT,
                                 verify=verify_tls, transport=transport, follow_redirects=True,
                                 event_hooks={"request": [self._guard_request]})
        self.pause, self.sleep = pause, sleep
        self.logged_in = False
        self.requests = 0

    def _guard_request(self, request: httpx.Request) -> None:
        """Every request httpx sends, redirects included: GET pages pass the
        read-only guard; the only POST allowed is the login form."""
        url = str(request.url)
        if request.method == "POST" and url.split("?")[0] == self.base + "index.php":
            return
        if request.method != "GET":
            raise ReadOnlyViolation("ส่งได้เฉพาะ GET ไป N Smart")
        guard_url(self.base, url)

    def close(self) -> None:
        self.http.close()

    def login(self) -> None:
        last = None
        for attempt in range(3):
            try:
                self.http.cookies.clear()
                self.http.post(self.base + "index.php",
                               data={"user": self._username, "pass": self._password, "Submit": "Submit"})
                if not self.http.cookies.get("PHPSESSID"):
                    raise NsmartError("login N Smart ไม่ได้ (ตรวจรหัสผ่านบัญชีกลาง)")
                self.logged_in = True
                return
            except NsmartError:
                raise
            except httpx.HTTPError as exc:
                last = type(exc).__name__
                self.sleep(min(3 * (attempt + 1), 10))
        raise NsmartError(f"ติดต่อ N Smart ไม่ได้ ({last})")

    def get(self, url: str, _retried: bool = False) -> tuple[str, str, BeautifulSoup]:
        """GET only; returns (final url, text, soup)."""
        guard_url(self.base, url)
        if not self.logged_in:
            self.login()
        if self.pause and self.requests:
            self.sleep(self.pause)
        self.requests += 1
        last = None
        for attempt in range(3):
            try:
                resp = self.http.get(url)
                break
            except httpx.HTTPError as exc:
                last = type(exc).__name__
                self.sleep(min(3 * (attempt + 1), 10))
        else:
            raise NsmartError(f"เปิดหน้า N Smart ไม่ได้ ({last})")
        text = decode(resp)
        soup = soup_of(text)
        final = str(resp.url) or url
        if is_login_page(soup, final):
            if _retried:
                raise NsmartError("login ใหม่แล้วยังเปิดหน้า N Smart ไม่ได้ (บัญชีไม่มีสิทธิ์?)")
            self.logged_in = False
            return self.get(url, _retried=True)
        return final, text, soup
