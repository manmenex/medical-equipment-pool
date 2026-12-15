"""N Smart source backed by the website (logic ported from NsmartPMCAL).

* PM/CAL: every page of the year's list, sorted by Work order; a kind whose
  row count does not match N Smart's "Total : N records" is refused (an
  incomplete read must never prune lines).
* has_attachment: from N Smart's Document filter (``s_docok``) = "any file
  attached". Used only when "attached + not attached = total"; otherwise left
  unknown (None). The legacy per-job document-page check is not ported yet.
* Form options: read from the close form of one job of each kind (GET only).
* Hospital-wide register: ported from NsmartRepair (asset_mast_list_new.php).
  A read that ends short of N Smart's total raises after the last batch, so
  the runner never sends "full-sync-complete" (nothing is marked missing).
  Rows without an ID CODE (BCM Code) are skipped.
"""
from collections.abc import Iterator

import httpx

from app.connector import nsmart_pages as pages
from app.connector.nsmart_http import ReadOnlySession
from app.connector.nsmart_source import NsmartError


class HtmlNsmartSource:
    def __init__(self, base_url: str, username: str, password: str, *, year: int, verify_tls: bool = True,
                 page_size: int = 100, transport: httpx.BaseTransport | None = None, sleep=None):
        kw = {"verify_tls": verify_tls, "transport": transport}
        if sleep is not None:
            kw["sleep"] = sleep
        self.session = ReadOnlySession(base_url, username, password, **kw)
        self.year, self.page_size = year, page_size
        self._sample_job: dict[str, tuple[str, str]] = {}

    def login(self) -> None:
        self.session.login()

    def close(self) -> None:
        self.session.close()

    def iter_devices(self) -> Iterator[dict]:
        rows, total = pages.read_asset_index(self.session)
        for row in rows.values():
            dev = pages.to_device(row)
            if dev is not None:
                yield dev
        if total and len(rows) < total:
            raise NsmartError(f"ทะเบียนเครื่องอ่านได้ {len(rows)} จาก {total} เครื่อง (ไม่ครบ ไม่ติดป้ายไม่พบ)")

    def iter_pmcal(self, kind: str) -> Iterator[dict]:
        soup, headers, rows, total = pages.fetch_rows(self.session, kind, self.year, self.page_size)
        if headers is None:
            return
        if len(rows) != total:
            raise NsmartError(f"{kind} อ่านได้ {len(rows)} แถว แต่ N Smart แจ้ง {total} (แบ่งหน้าไม่ครบ ไม่บันทึก)")
        jobs = pages.to_jobs(kind, headers, rows)
        marks = self._attachment_marks(kind, soup, total)
        for job in jobs:
            job["pmcal_year"] = self.year
            if marks is not None:
                job["has_attachment"] = job["work_order"] in marks
            if kind not in self._sample_job and job.get("item_no"):
                self._sample_job[kind] = (job["work_order"], job["item_no"])
            yield job

    def _attachment_marks(self, kind, first_soup, total) -> set[str] | None:
        values = pages.doc_filter_values(first_soup)
        if values is None:
            return None
        _s, headers, yes_rows, _t = pages.fetch_rows(self.session, kind, self.year, self.page_size,
                                                     {pages.DOC_FILTER: values["yes"]})
        _u, _x, no_soup = self.session.get(pages.list_url(self.session.base, kind, self.year, 1, 1,
                                                          {pages.DOC_FILTER: values["no"]}))
        no_total = pages.parse_total(no_soup)
        if no_total is None or len(yes_rows) + no_total != total:
            return None
        if not yes_rows:
            return set()
        return {j["work_order"] for j in pages.to_jobs(kind, headers, yes_rows)}

    def form_options(self) -> dict[str, dict]:
        out = {}
        for kind, (wo, item) in self._sample_job.items():
            _u, _t, soup = self.session.get(pages.form_url(self.session.base, kind, wo, item))
            out[f"{kind.lower()}_close"] = pages.capture_options(soup, kind)
        return out
