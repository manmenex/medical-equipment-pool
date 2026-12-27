"""N Smart PM/CAL page URLs and parsers (ported from NsmartPMCAL
``nsmart_pages.py``, ``exports.py``, ``sync.fetch_rows`` and
``nsmart_write.capture_options``; verified there against the live site by
probe 2026-09-14/16). Read-only."""
import math
import re
from datetime import date, datetime
from urllib.parse import urlencode, urljoin

from app.connector.nsmart_source import NsmartError

KINDS = {
    # wo_sorter: sort by Work order (unique); the site default sorts by ID CODE
    # (not unique), which shuffles rows between pages.
    "PM": {"list": "pm/maintain_list.php", "grid": "maintain_list_v", "wo_header": "pm work order",
           "wo_sorter": "Sorter2", "form_page": "pm/maintain07.php", "form_name": "main_jobs"},
    "CAL": {"list": "caliber/caliber03.php", "grid": "caliber_v", "wo_header": "cal work order",
            "wo_sorter": "Sorter_jobno", "form_page": "caliber/caliber03_1.php", "form_name": "caliber_jobs_tech"},
}
DOC_FILTER = "s_docok"
TOTAL_RE = re.compile(r"Total\s*:\s*([\d,]+)\s*records", re.I)
YEAR_RE = re.compile(r"^\d{4}$")

# Grid header (normalised, prefix match) -> PmcalJobIn field. First match wins.
COLUMNS = {
    "PM": {
        "work_order": ("pm work order no",), "item_no": ("item no",), "bcm_code": ("id code",),
        "equipment_name": ("equipment name",), "department": ("department",), "brand": ("brand",),
        "model": ("model",), "serial_number": ("serial no",), "risk_level": ("risk level",),
        "job_type": ("type of pm",), "vendor": ("vendor (pm)", "vendor"), "team": ("pm engineering team",),
        "frequency_months": ("frequency (months)", "requency (months)"), "plan_date": ("plan date",),
        "distribute_date": ("distribute date",), "complete_date": ("complete date",),
        "job_status": ("pm status",), "result": ("pm result",), "engineer_comments": ("engineer comments",),
    },
    "CAL": {
        "work_order": ("cal work order no",), "item_no": ("item no",), "bcm_code": ("id code",),
        "equipment_name": ("equipment name",), "department": ("department",), "brand": ("brand",),
        "model": ("model",), "serial_number": ("serial no",), "risk_level": ("risk level",),
        "job_type": ("type of cal",), "vendor": ("vender cal", "vendor cal"), "team": ("cal team",),
        "frequency_months": ("frequency (months)", "requency (months)"), "plan_date": ("cal plan date", "plan date"),
        "distribute_date": ("distribute date",), "complete_date": ("cal perform date",),
        "job_status": ("cal status",), "result": ("cal result",), "engineer_comments": ("engineer comments",),
    },
}
LIMITS = {"work_order": 64, "item_no": 64, "bcm_code": 100, "risk_level": 50, "job_status": 100,
          "engineer_comments": 2000}
DATE_FIELDS = ("plan_date", "distribute_date", "complete_date")
# Close-form fields offered as dropdowns in the app (from nsmart_write.FORMS).
FORM_FIELDS = {
    "PM": {"job_result": "result", "dept_tech": "team", "emp_id": "engineer", "toolid": "tester",
           "app_issue_name": "inspector1", "app_issue_name1": "inspector2", "pass_status": "verified"},
    "CAL": {"tech_idea_stat": "result", "dept_caliber": "team", "dept_caliber_desc": "supplier",
            "emp_id": "engineer", "inspec_app_name": "inspector1", "CheckBox2": "verified"},
}


def norm(text: str | None) -> str:
    return re.sub(r"\s+", " ", (text or "").replace("\xa0", " ")).strip().lower()


def clean(text: str | None) -> str:
    return re.sub(r"\s+", " ", (text or "").replace("\xa0", " ")).strip()


def list_url(base: str, kind: str, year: int, page: int = 1, page_size: int = 100, filters=None,
             order: str | None = None, direction: str = "ASC") -> str:
    grid = KINDS[kind]["grid"]
    query = [("s_byear", year)] + sorted((filters or {}).items())
    if order:
        query += [(f"{grid}Order", order), (f"{grid}Dir", direction)]
    query.append((f"{grid}PageSize", page_size))
    if page > 1:
        query.append((f"{grid}Page", page))
    return base + KINDS[kind]["list"] + "?" + urlencode(query)


def form_url(base: str, kind: str, wo: str, item: str) -> str:
    return base + KINDS[kind]["form_page"] + "?" + urlencode([("jobno", wo), ("code", item)])


def find_sorter(soup, kind):
    for a in soup.find_all("a", href=True):
        m = re.search(r"%sOrder=(\w+)" % KINDS[kind]["grid"], a["href"])
        if m and norm(a.get_text(" ")).startswith(KINDS[kind]["wo_header"]):
            return m.group(1)
    return None


def parse_total(soup):
    m = TOTAL_RE.search(soup.get_text(" "))
    return int(m.group(1).replace(",", "")) if m else None


def select_options(soup, name):
    sel = soup.find("select", {"name": name})
    if sel is None:
        return None
    return [(o.get("value", o.get_text(strip=True)), clean(o.get_text(" "))) for o in sel.find_all("option")]


def classify_doc_option(text):
    t = norm(text)
    if not t or t.startswith("select") or t in ("all", "ทั้งหมด"):
        return None
    if re.search(r"\bno\b|\bnot\b|without|ไม่", t):
        return "no"
    if re.search(r"\byes\b|\bhave\b|\bwith\b|attach|มี|แนบ", t):
        return "yes"
    return None


def doc_filter_values(soup):
    found = {}
    for value, text in select_options(soup, DOC_FILTER) or []:
        k = classify_doc_option(text)
        if k and value != "" and k not in found:
            found[k] = value
    return found if set(found) == {"yes", "no"} else None


def _cells(tr):
    return tr.find_all(["td", "th"], recursive=False)


def _rows_after(tr):
    table = tr.find_parent("table")
    trs = table.find_all("tr") if table is not None else []
    return trs[trs.index(tr) + 1:] if tr in trs else []


def parse_grid(soup):
    """Work list table -> (kind, headers(norm), rows[[text]]) or None."""
    for tr in soup.find_all("tr"):
        head = [norm(c.get_text(" ", strip=True)) for c in _cells(tr)]
        if "id code" not in head:
            continue
        kind = next((k for k, v in KINDS.items() if any(h.startswith(v["wo_header"]) for h in head)), None)
        if kind is None:
            continue
        rows = []
        for row in _rows_after(tr):
            values = [clean(c.get_text(" ", strip=True)) for c in _cells(row)]
            if len(values) < len(head) - 1 or not YEAR_RE.match(values[0] if values else ""):
                continue
            rows.append(values[:len(head)] + [""] * (len(head) - len(values)))
        return kind, head, rows
    return None


def col(headers, names) -> int:
    for name in names:
        for i, h in enumerate(headers):
            if h == name or h.startswith(name):
                return i
    return -1


def parse_date(text: str) -> date | None:
    try:
        return datetime.strptime((text or "").strip(), "%d/%m/%Y").date()
    except ValueError:
        return None


def to_jobs(kind: str, headers: list[str], rows: list[list[str]]) -> list[dict]:
    """Grid rows -> PmcalJobIn dicts (ISO dates; blanks dropped; lengths capped)."""
    idx = {f: col(headers, names) for f, names in COLUMNS[kind].items()}
    if idx["work_order"] < 0 or idx["bcm_code"] < 0:
        raise NsmartError(f"ตาราง {kind} ใน N Smart ไม่มีคอลัมน์ Work order / ID CODE (หน้าเว็บเปลี่ยน?)")
    out, seen = [], set()
    for row in rows:
        job: dict = {"kind": kind}
        for f, i in idx.items():
            v = row[i].strip() if 0 <= i < len(row) else ""
            if not v or v == "-":
                continue
            if f in DATE_FIELDS:
                d = parse_date(v)
                if d:
                    job[f] = d.isoformat()
            elif f == "frequency_months":
                if v.isdigit():
                    job[f] = int(v)
            else:
                job[f] = v[:LIMITS.get(f, 255)]
        wo = job.get("work_order", "")
        if not re.fullmatch(r"[0-9A-Za-z\-/]+", wo):
            continue
        key = (wo, job.get("item_no", ""))
        if key not in seen:
            seen.add(key)
            out.append(job)
    return out


def _one_pass(session, kind, year, page_size, filters, order, direction):
    base = session.base
    _u, _t, soup = session.get(list_url(base, kind, year, 1, page_size, filters, order, direction))
    total = parse_total(soup)
    grid = parse_grid(soup)
    if grid is None:
        if total == 0:
            return soup, None, [], 0
        raise NsmartError(f"ไม่พบตารางงาน {kind} ในหน้า N Smart (หน้าเว็บเปลี่ยน?)")
    _k, headers, rows = grid
    if total is None:
        total = len(rows)
    last = rows
    for page in range(2, math.ceil(total / max(1, len(rows))) + 1):
        _u, _t, psoup = session.get(list_url(base, kind, year, page, page_size, filters, order, direction))
        g = parse_grid(psoup)
        if not g or not g[2] or g[2] == last:
            break
        last = g[2]
        rows.extend(last)
    return soup, headers, rows, total


def _unique_by_wo(kind, headers, rows):
    i = col(headers, COLUMNS[kind]["work_order"])
    seen, out = set(), []
    for r in rows:
        k = r[i] if i >= 0 else tuple(r)
        if k not in seen:
            seen.add(k)
            out.append(r)
    return out


def fetch_rows(session, kind, year, page_size=100, filters=None):
    """All rows of one kind/year: sorted by Work order; if pages shifted, a
    second pass in reverse order fills the gap. Returns (first soup, headers,
    rows, total); headers None when the year has no jobs."""
    order = KINDS[kind]["wo_sorter"]
    soup, headers, rows, total = _one_pass(session, kind, year, page_size, filters, order, "ASC")
    detected = find_sorter(soup, kind)
    if detected and detected != order:
        order = detected
        soup, headers, rows, total = _one_pass(session, kind, year, page_size, filters, order, "ASC")
    if headers is None:
        return soup, None, [], 0
    unique = _unique_by_wo(kind, headers, rows)
    if len(unique) < total:
        _s, _h, back, _t = _one_pass(session, kind, year, page_size, filters, order, "DESC")
        unique = _unique_by_wo(kind, headers, unique + back)
    return soup, headers, unique, total


def snapshot_options(soup, form_name):
    """<select> choices of a form (read only; nothing is submitted)."""
    form = next((f for f in soup.find_all("form")
                 if f.get("name") == form_name or f"ccsForm={form_name}" in (f.get("action") or "")), None)
    if form is None:
        raise NsmartError(f"ไม่พบฟอร์ม {form_name} ในหน้างาน N Smart (หน้าเว็บเปลี่ยน?)")
    return {el.get("name"): [(o.get("value", ""), o.get_text(" ", strip=True)) for o in el.find_all("option")]
            for el in form.find_all("select") if el.get("name") and not el.has_attr("disabled")}


DEPENDENT_RE = re.compile(r'DependentListBox\(\s*"[^"]*"\s*,\s*"(\w+)"\s*,\s*"(\w+)"\s*,\s*\[(.*?)\]\s*,\s*"(\w+)"', re.S)
PAIR_RE = re.compile(r'\[\s*"([^"]*)"\s*,\s*"([^"]*)"\s*\]')


def capture_options(soup, kind) -> dict:
    """Close-form dropdowns -> {key: [[value, text]], key_by: {child value: parent value}}."""
    form_name = KINDS[kind]["form_name"]
    options = snapshot_options(soup, form_name)
    mapping = FORM_FIELDS[kind]
    out = {key: [[v, t] for v, t in options[f] if v != ""] for f, key in mapping.items() if f in options}
    for script in soup.find_all("script"):
        for form, child, body, parent in DEPENDENT_RE.findall(script.get_text()):
            if form == form_name and child in mapping and parent in mapping:
                out[mapping[child] + "_by"] = dict(PAIR_RE.findall(body))
    return out


# ---- Hospital-wide register (ported from NsmartRepair pages.parse_asset_list /
# sync.read_asset_index; asset_mast_list_new.php, verified there 2026-11) ----
ASSET_LIST_PAGE = "asset_mast_list_new.php"
ASSET_LIST_COLS = (("item no.", "item_no"), ("item no", "item_no"), ("asset id", "asset_id"), ("id code", "id"),
                   ("ecri code", "ecri"), ("equipment name [english]", "name"), ("serial no.", "serial"),
                   ("serial no", "serial"), ("brand", "brand"), ("model", "model"), ("department", "dept"))


def asset_list_url(base: str, page: int = 1, page_size: int = 200) -> str:
    q = {"s_sap_code": "", "s_warranty_year": "", "s_dept": "", "s_a_status": "",
         "asset_masterPageSize": page_size, "asset_masterPage": page}
    return base + ASSET_LIST_PAGE + "?" + urlencode(q)


def parse_asset_list(soup) -> dict:
    """Register page -> {'total', 'rows': [{item_no, id, name, serial, brand, model, dept, ...}]}"""
    out = {"total": parse_total(soup), "rows": []}
    titles = dict(ASSET_LIST_COLS)
    for tr in soup.find_all("tr"):
        cells = tr.find_all(["td", "th"], recursive=False) or tr.find_all(["td", "th"])
        idx = {}
        for i, c in enumerate(cells):
            if c.find(["select", "input", "textarea"]) is not None:   # search-form row, not the header
                continue
            key = titles.get(clean(c.get_text(" ")).lower())
            if key and key not in idx:
                idx[key] = i
        if "item_no" not in idx or not ({"name", "ecri", "asset_id", "serial"} & set(idx)):
            continue
        rows = tr.find_parent("table").find_all("tr")
        need = max(idx.values())
        for row in rows[rows.index(tr) + 1:]:
            vals = row.find_all("td", recursive=False) or row.find_all("td")
            if len(vals) <= need:
                continue
            item = {k: clean(vals[i].get_text(" ")) for k, i in idx.items() if i < len(vals)}
            if item.get("item_no", "").isdigit():
                out["rows"].append(item)
        if out["rows"]:
            break
    return out


def to_device(row: dict) -> dict | None:
    """Register row -> NsmartDeviceIn dict (None when it has no ID CODE = BCM Code)."""
    code = (row.get("id") or "").strip()
    if not code or code == "-":
        return None
    dev = {"bcm_code": code[:100]}
    for src, dst, limit in (("item_no", "item_no", 64), ("name", "equipment_name", 255),
                            ("serial", "serial_number", 255), ("brand", "brand", 255),
                            ("model", "model", 255), ("dept", "department", 255)):
        v = (row.get(src) or "").strip()
        if v and v != "-":
            dev[dst] = v[:limit]
    return dev


def read_asset_index(session, page_size: int = 200, max_pages: int = 100):
    """Every register row by item_no -> (rows dict, total). Stops on a repeated
    or empty page (the site ignores paging past the end)."""
    out: dict[str, dict] = {}
    total = None
    for page in range(1, max_pages + 1):
        _u, _t, soup = session.get(asset_list_url(session.base, page, page_size))
        got = parse_asset_list(soup)
        total = got["total"] if got["total"] is not None else total
        new = [r for r in got["rows"] if r["item_no"] not in out]
        for r in got["rows"]:
            out[r["item_no"]] = r
        if not got["rows"] or not new or (total and len(out) >= total):
            break
    if not out:
        raise NsmartError("อ่านทะเบียนเครื่องมือใน N Smart ไม่ได้ (หน้ารายการเปลี่ยน?)")
    return out, total
