"""D52 (PM/CAL PR2): HtmlNsmartSource against a fake N Smart site (httpx.MockTransport).
Pages imitate the shapes the legacy NsmartPMCAL parser was verified against
(Total : N records, header row with ID CODE / PM work order, year in col 1,
s_docok filter, close form selects + DependentListBox script, TIS-620)."""
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from app.connector.html_source import HtmlNsmartSource
from app.connector.nsmart_http import ReadOnlySession, ReadOnlyViolation, guard_url
from app.connector.nsmart_source import NsmartError
from app.schemas.nsmart_sync import FormOptionsIn, PmcalJobIn

BASE = "https://ns.test/MTDPDB01/"
HEAD = ["Year", "ID CODE", "Equipment name", "Department", "Item no.", "PM work order no.", "Type of PM",
        "Plan date", "PM status", "Complete date", "Frequency (months)"]


def _row(i, attached):
    return ["2026", f"BCM-{i:03}", "Pump ปั๊ม", "ICU", "1", f"{5000 + i}", "PM", "05/01/2026",
            "Completed" if i % 2 else "Open", "07/01/2026" if i % 2 else "-", "12"]


def _grid(rows, total, doc_filter=True):
    head = "".join(f"<th><a href='maintain_list.php?maintain_list_vOrder=Sorter2'>{h}</a></th>"
                   if h.startswith("PM work") else f"<th>{h}</th>" for h in HEAD)
    body = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows)
    sel = ("<select name='s_docok'><option value=''>Select</option><option value='1'>แนบ</option>"
           "<option value='0'>ไม่แนบ</option></select>") if doc_filter else ""
    return f"<html><body>{sel}<p>Total : {total:,} records</p><table><tr>{head}</tr>{body}</table></body></html>"


class FakeNsmart:
    def __init__(self, n=250, attached=lambda i: i % 3 == 0, lie_total=0, doc_filter=True):
        self.rows = [_row(i, attached(i)) for i in range(n)]
        self.attached = {r[5] for i, r in enumerate(self.rows) if attached(i)}
        self.lie_total, self.doc_filter = lie_total, doc_filter
        self.posts, self.gets = [], []

    def __call__(self, req: httpx.Request):
        if req.method == "POST":
            self.posts.append(str(req.url))
            assert req.url.path.endswith("/index.php")
            return httpx.Response(200, headers={"set-cookie": "PHPSESSID=abc; path=/"}, text="ok")
        self.gets.append(str(req.url))
        q = {k: v[0] for k, v in parse_qs(urlparse(str(req.url)).query).items()}
        if req.url.path.endswith("maintain07.php"):
            return httpx.Response(200, text=FORM)
        if req.url.path.endswith("caliber03.php"):
            return httpx.Response(200, text="<p>Total : 0 records</p>")
        rows = self.rows
        if q.get("s_docok") == "1":
            rows = [r for r in rows if r[5] in self.attached]
        elif q.get("s_docok") == "0":
            rows = [r for r in rows if r[5] not in self.attached]
        size, page = int(q["maintain_list_vPageSize"]), int(q.get("maintain_list_vPage", 1))
        if q.get("maintain_list_vDir") == "DESC":
            rows = rows[::-1]
        chunk = rows[(page - 1) * size: page * size]
        html = _grid(chunk, len(rows) + (self.lie_total if "s_docok" not in q else 0), self.doc_filter)
        return httpx.Response(200, content=html.encode("cp874"), headers={"Content-Type": "text/html; charset=tis-620"})


FORM = """<form name="main_jobs" action="maintain07.php?ccsForm=main_jobs:Edit">
<select name="job_result"><option value="">-</option><option value="1">PM doable</option></select>
<select name="dept_tech"><option value="M07">BME</option><option value="M09">Vendor</option></select>
<select name="emp_id"><option value="E1">ช่าง ก</option><option value="E2">ช่าง ข</option></select>
<select name="cancle_job" disabled><option value="1">x</option></select>
</form><script>new DependentListBox("dl1", "main_jobs", "emp_id", [["E1","M07"],["E2","M09"]], "dept_tech");</script>"""


def _source(site, **kw):
    return HtmlNsmartSource(BASE, "central", "pw", year=2026, transport=httpx.MockTransport(site),
                            sleep=lambda s: None, **kw)


def test_reads_every_page_maps_fields_and_attachment_flags():
    site = FakeNsmart(n=250)
    src = _source(site)
    src.login()
    jobs = list(src.iter_pmcal("PM"))
    assert len(jobs) == 250
    for j in jobs:
        PmcalJobIn.model_validate(j)          # same contract as the server
    j0, j1 = jobs[0], jobs[1]
    assert j0 == {"kind": "PM", "pmcal_year": 2026, "bcm_code": "BCM-000", "equipment_name": "Pump ปั๊ม", "department": "ICU",
                  "item_no": "1", "work_order": "5000", "job_type": "PM", "plan_date": "2026-01-05",
                  "job_status": "Open", "frequency_months": 12, "has_attachment": True}
    assert j1["complete_date"] == "2026-01-07" and j1["has_attachment"] is False
    assert list(src.iter_pmcal("CAL")) == []  # year without CAL jobs
    assert all("s_byear=2026" in u for u in site.gets)


def test_incomplete_read_is_refused():
    src = _source(FakeNsmart(n=120, lie_total=5))
    with pytest.raises(NsmartError, match="แบ่งหน้าไม่ครบ"):
        list(src.iter_pmcal("PM"))


def test_unusable_doc_filter_leaves_attachment_unknown():
    jobs = list(_source(FakeNsmart(n=10, doc_filter=False)).iter_pmcal("PM"))
    assert all("has_attachment" not in j for j in jobs)


def test_form_options_from_close_form_of_a_read_job():
    src = _source(FakeNsmart(n=3))
    list(src.iter_pmcal("PM"))
    opts = src.form_options()
    assert opts == {"pm_close": {"result": [["1", "PM doable"]], "team": [["M07", "BME"], ["M09", "Vendor"]],
                                 "engineer": [["E1", "ช่าง ก"], ["E2", "ช่าง ข"]],
                                 "engineer_by": {"E1": "M07", "E2": "M09"}}}
    FormOptionsIn.model_validate({"form": "pm_close", "options": opts["pm_close"], "synced_at": "2026-12-14T00:00:00Z"})


ASSET_HEAD = ["Item no.", "ID CODE", "ECRI code", "Equipment name [English]", "Serial no.", "Brand", "Model",
              "Department"]


def _assets_page(rows, total):
    form = "<table><tr><td>Item no.<input name='s_item'></td><td>ID CODE</td></tr></table>"
    head = "".join(f"<th>{h}</th>" for h in ASSET_HEAD)
    body = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows)
    return f"<html>{form}<p>Total : {total:,} records</p><table><tr>{head}</tr>{body}</table></html>"


class FakeAssets:
    def __init__(self, n, report_total=None):
        self.rows = [[str(1000 + i), f"BCM-{i:04}" if i % 50 else "-", "E", f"Dev {i}", f"SN{i}", "B", "M", "ICU"]
                     for i in range(n)]
        self.total = report_total if report_total is not None else n

    def __call__(self, req):
        if req.method == "POST":
            return httpx.Response(200, headers={"set-cookie": "PHPSESSID=abc; path=/"})
        q = {k: v[0] for k, v in parse_qs(urlparse(str(req.url)).query).items()}
        assert req.url.path.endswith("asset_mast_list_new.php")
        size, page = int(q["asset_masterPageSize"]), int(q["asset_masterPage"])
        chunk = self.rows[(page - 1) * size: page * size] or self.rows[-size:]   # site repeats past the end
        return httpx.Response(200, text=_assets_page(chunk, self.total))


def test_register_reads_all_pages_skips_rows_without_id_code():
    devs = list(_source(FakeAssets(450)).iter_devices())
    assert len(devs) == 450 - 9                    # rows 0, 50, ... 400 have no ID CODE
    from app.schemas.export import NsmartDeviceIn
    for d in devs:
        NsmartDeviceIn.model_validate(d)
    assert devs[0] == {"bcm_code": "BCM-0001", "item_no": "1001", "equipment_name": "Dev 1", "serial_number": "SN1",
                       "brand": "B", "model": "M", "department": "ICU"}


def test_register_short_read_raises_after_yielding():
    src = _source(FakeAssets(300, report_total=320))
    got = []
    with pytest.raises(NsmartError, match="ไม่ครบ"):
        for d in src.iter_devices():
            got.append(d)
    assert len(got) == 300 - 6


def test_login_without_session_cookie_fails_with_fixed_text():
    t = httpx.MockTransport(lambda r: httpx.Response(200, text="<input name='pass'>"))
    s = ReadOnlySession(BASE, "central", "pw-secret", transport=t, sleep=lambda s: None)
    with pytest.raises(NsmartError) as e:
        s.login()
    assert "pw-secret" not in str(e.value)


@pytest.mark.parametrize("url", [
    "https://evil.test/x.php",
    BASE + "pm/maintain_delete.php",
    BASE + "pm/maintain07.php?ccsForm=main_jobs:Edit",
    BASE + "pm/list.php?Button_Update=1",
])
def test_guard_refuses_writes_and_foreign_hosts(url):
    with pytest.raises(ReadOnlyViolation):
        guard_url(BASE, url)


def test_redirect_to_a_write_page_is_refused():
    # Review of PR 399: the guard runs on every request httpx sends, redirects included.
    def site(r: httpx.Request):
        if r.method == "POST":
            return httpx.Response(302, headers={"Location": BASE + "default.php", "Set-Cookie": "PHPSESSID=x; path=/"})
        if r.url.path.endswith("default.php"):
            return httpx.Response(200, text="<html>ok</html>")
        if r.url.path.endswith("list.php"):
            return httpx.Response(302, headers={"Location": BASE + "pm/maintain_delete.php?id=1"})
        raise AssertionError(f"write page was requested: {r.url}")

    s = ReadOnlySession(BASE, "central", "pw", transport=httpx.MockTransport(site), sleep=lambda s: None)
    with pytest.raises(ReadOnlyViolation):
        s.get(BASE + "pm/list.php")
