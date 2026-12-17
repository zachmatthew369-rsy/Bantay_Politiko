#!/usr/bin/env python3
"""Refresh the BantayPolitiko catalogue from allowlisted public government records."""

import argparse
from contextlib import contextmanager
from datetime import date, datetime
from decimal import Decimal
import io
import json
import os
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile
import unicodedata
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from pypdf import PdfReader
from scrapling import Selector

OUTPUT = Path(__file__).resolve().parents[1] / "src" / "data" / "transparency.json"
DBM = "https://www.dbm.gov.ph/wp-content/uploads/GAA/GAA2026/VolumeIB/SNA.pdf"
DPWH = "https://transparency.dpwh.gov.ph/?project="
CEBU = "https://www.cebu.gov.ph/"
PCO = "https://pco.gov.ph/news_releases/"
QUEZON_CITY = "https://quezoncity.gov.ph/"
PASIG = "https://pasigcity.gov.ph/"
CEBU_BUDGET = CEBU + "8889/gov-pamela-baricuatro-signs-cebus-%E2%82%B111-9b-2026-annual-budget-ordinance/"
QC_BUDGET = QUEZON_CITY + "wp-content/uploads/2026/01/SP-3465-S-2025.pdf"
PASIG_BUDGET_INDEX = PASIG + "city-ordinances"
HOSTS = {"www.dbm.gov.ph", "transparency.dpwh.gov.ph", "www.cebu.gov.ph", "pco.gov.ph",
         "quezoncity.gov.ph", "pasigcity.gov.ph"}
GOVERNOR = "gov-cebu-pamela-baricuatro"
PRESIDENT = "pres-ferdinand-marcos-jr"
SENATOR_EJERCITO = "senator-sen-joseph-victor-g-ejercito-nationwide--2ecfd7"
MAYOR_BELMONTE = "mayor-mayor-ma-josefina-joy-g-belmonte-quezon-ci-d4cf38"
MAYOR_SOTTO = "mayor-mayor-victor-ma-regis-vico-n-sotto-pasig-c-8ccb80"


def get_source(url, captures, key):
    if captures:
        return (captures / f"bantay-{key}.source").read_bytes()
    from scrapling.fetchers import Fetcher

    response = Fetcher.get(url, timeout=25, retries=2, retry_delay=2, follow_redirects=False, stealthy_headers=False)
    target = urlsplit(response.url)
    if response.status != 200 or target.scheme != "https" or target.hostname not in HOSTS:
        raise ValueError(f"Unexpected publisher response (HTTP {response.status})")
    return response.body


def source(name, url, observed_on, reported_on=None):
    return {"name": name, "url": url, "observedOn": observed_on, "reportedOn": reported_on}


def php_centavos(value, multiplier=1):
    cents = Decimal(value.replace(",", "")) * multiplier * 100
    if cents < 0 or cents != cents.to_integral_value() or cents > 2**53 - 1:
        raise ValueError("Invalid peso amount")
    return int(cents)


def require_match(pattern, text):
    match = re.search(pattern, text, flags=re.I)
    if not match:
        raise ValueError(f"Missing expected evidence: {pattern}")
    return match


def parse_dbm(body, observed):
    reader = PdfReader(io.BytesIO(body))
    text = "\n".join(page.extract_text() or "" for page in reader.pages)
    require_match(r"SUMMARY OF FY 2026 NEW APPROPRIATIONS", text)
    require_match(r"Amount,\s*In Thousand Pesos", text)
    rows = [
        ("ph-senate-2026", "Senate", r"A\. Senate", None),
        ("ph-house-2026", "House of Representatives", r"D\. House of Representatives", None),
        ("ph-op-2026", "Office of the President", r"A\. The President's Offices", PRESIDENT),
    ]
    records = []
    for key, entity, label, official in rows:
        values = set(re.findall(rf"(?m)^\s*{label} +\.+ *([\d,]+) *$", text))
        if len(values) != 1:
            raise ValueError(f"Missing or ambiguous appropriation for {entity}")
        records.append({
            "id": key, "entity": entity, "fiscalYear": 2026, "scope": "National office",
            "basis": "New appropriations under RA 12314", "approximate": False,
            "amountCentavos": php_centavos(values.pop(), 1000), "officialId": official,
            "source": source("DBM · FY 2026 General Appropriations Act", DBM + "#page=1", observed),
        })
    return records


def html(body):
    return Selector(content=body)


def article_text(body):
    document = html(body)
    node = document.css(".elementor-location-single").first
    if node is None:
        node = document.css("main").first
    if node is None:
        node = document.css("body").first
    if node is None:
        raise ValueError("Missing publisher content")
    return unicodedata.normalize("NFKC", node.get_all_text(separator=" ", strip=True))


def publisher_date(iso):
    day = date.fromisoformat(iso)
    return f"{day:%B} {day.day}, {day.year}"


def parse_cebu_budget(body, observed):
    text = article_text(body)
    require_match(r"January\s+8,\s+2026", text)
    require_match(r"Pamela Baricuatro signs the 2026 Annual Budget Ordinance", text)
    amount = require_match(r"total sum of P\s*([\d.]+)\s+billion of The General Fund", text)[1]
    return [{
        "id": "cebu-general-fund-2026", "entity": "Province of Cebu", "fiscalYear": 2026,
        "scope": "Provincial government", "basis": "General Fund annual appropriation",
        "approximate": True, "amountCentavos": php_centavos(amount, 10**9), "officialId": GOVERNOR,
        "officialRole": "Signed the annual budget ordinance after approval by the Provincial Board",
        "source": source("Province of Cebu · Annual budget ordinance announcement", CEBU_BUDGET, observed, "2026-01-08"),
    }]


def parse_qc_budget(body, observed):
    text = " ".join((PdfReader(io.BytesIO(body)).pages[0].extract_text() or "").split())
    require_match(r"ORDINANCE NO\. SP-[_\s]*3465\s*[.,]?\s*S-2025", text)
    amount = require_match(
        r"ANNUAL BUDGET OF THE QUEZON CITY GOVERNMENT FOR THE CALENDAR YEAR 2026.*?\(PHP\s*([\d,]+\.\d{2})\)", text,
    )[1]
    return [{
        "id": "quezon-city-annual-budget-2026", "entity": "Quezon City Government", "fiscalYear": 2026,
        "scope": "City government", "basis": "Original annual appropriation under Ordinance SP-3465, S-2025",
        "approximate": False, "amountCentavos": php_centavos(amount), "officialId": MAYOR_BELMONTE,
        "officialRole": "City annual budget during the mayor’s term",
        "source": source("Quezon City Government · Annual budget ordinance", QC_BUDGET, observed),
    }]


def parse_pasig_budget(body, observed):
    for link in html(body).css('a[href*="city_ordinance/"]'):
        text = link.get_all_text(separator=" ", strip=True)
        match = re.search(r"^ORDINANCE NO\. 23-12, SERIES OF 2025:.*?PASIG FOR FISCAL YEAR 2026.*?"
                          r"\(Php\s*([\d,]+\.\d{2})\) UNDER THE GENERAL FUND", text, re.I)
        if match:
            url = link.attrib["href"].replace(" ", "%20")
            target = urlsplit(url)
            if target.scheme != "https" or target.netloc != "assets.pasigcity.gov.ph":
                raise ValueError("Unexpected ordinance document host")
            return [{
                "id": "pasig-annual-budget-2026", "entity": "Pasig City Government", "fiscalYear": 2026,
                "scope": "City government", "basis": "Original General Fund appropriation under Ordinance 23-12, S-2025",
                "approximate": False, "amountCentavos": php_centavos(match[1]), "officialId": MAYOR_SOTTO,
                "officialRole": "City annual budget during the mayor’s term",
                "source": source("Pasig City Government · Annual budget ordinance", url, observed),
            }]
    raise ValueError("Missing Pasig annual budget ordinance")


# Article facts are tied to the date and evidence phrase of each publication.
# A later milestone or changing contract status requires its own source record.
ARTICLES = [
    {
        "id": "cebu-project", "title": "Oslob District Hospital sewage treatment plant",
        "url": CEBU + "13257/gov-pamela-baricuatro-leads-groundbreaking-of-p8-4m-sewage-treatment-plant-at-oslob-district-hospital/",
        "date": "2026-07-06", "sector": "Health", "location": "Oslob, Cebu", "area": "cebu",
        "agency": "Cebu Provincial Government", "status": "Groundbreaking held",
        "evidence": r"led the groundbreaking ceremony", "amountPattern": r"P\s*([\d.]+)-million project",
        "amountLabel": "Reported project amount", "multiplier": 10**6,
        "officials": [{"id": GOVERNOR, "role": "Led the groundbreaking"}],
    },
    {
        "id": "cebu-argao", "title": "Isidro C. Kintanar Memorial Hospital improvements",
        "url": CEBU + "13023/capitol-allocates-p10-616m-for-argao-district-hospital-repairs-and-upgrades-healthcare-services/",
        "date": "2026-06-15", "sector": "Health", "location": "Argao, Cebu", "area": "cebu",
        "agency": "Cebu Provincial Government", "status": "Ongoing improvements",
        "evidence": r"ongoing improvement of the Isidro C\. Kintanar Memorial Hospital",
        "amountPattern": r"allotted more than P\s*([\d.]+)\s+million",
        "amountLabel": "Reported allocation", "multiplier": 10**6, "qualifier": "More than",
        "officials": [{"id": GOVERNOR, "role": "Part of the governor’s provincial hospital upgrade program"}],
    },
    {
        "id": "cebu-danao", "title": "Cebu Provincial Hospital–Danao expansion, Phase I",
        "url": CEBU + "13136/sen-jv-ejercito-visits-cph-danao-as-hospital-eyes-level-ii-accreditation/",
        "date": "2026-06-26", "sector": "Health", "location": "Danao City, Cebu", "area": "cebu",
        "agency": "Cebu Provincial Government", "status": "Unfinished at inspection",
        "evidence": r"inspected an unfinished expansion building",
        "officials": [
            {"id": GOVERNOR, "role": "Joined the inspection and sought support for hospital upgrades"},
            {"id": SENATOR_EJERCITO, "role": "Inspected the expansion and pledged support for provincial requests"},
        ],
    },
    {
        "id": "pco-bridge", "title": "Camalaniugan Bridge",
        "url": PCO + "pbbm-inaugurates-php2-3-b-camalaniugan-bridge-in-cagayan-seen-to-spur-economic-activity-in-the-area/",
        "date": "2026-01-08", "sector": "Infrastructure", "location": "Cagayan",
        "agency": "Department of Public Works and Highways", "status": "Inaugurated",
        "evidence": r"Marcos Jr\. led the inauguration", "amountPattern": r"PhP([\d.]+) billion Camalaniugan Bridge",
        "amountLabel": "Reported project amount", "multiplier": 10**9,
        "officials": [{"id": PRESIDENT, "role": "Led the inauguration"}],
    },
    {
        "id": "pco-irrigation", "title": "Alfonso Lista Pump Irrigation System",
        "url": PCO + "pbbm-highlights-irrigations-role-in-farm-production-inaugurates-php1-49-b-irrigation-system-in-ifugao/",
        "date": "2026-10-26", "sector": "Agriculture", "location": "Alfonso Lista, Ifugao",
        "status": "Completed and operational", "evidence": r"completed and operational irrigation system",
        "amountPattern": r"Php([\d.]+)-billion Alfonso Lista Pump Irrigation System",
        "amountLabel": "Reported project amount", "multiplier": 10**9,
        "officials": [{"id": PRESIDENT, "role": "Led the inauguration"}],
    },
    {
        "id": "pco-flood", "title": "Metro Manila Flood Management Project, Phase 1",
        "url": PCO + "completion-of-metro-manila-pumping-stations-to-strengthen-flood-protection-for-communities/",
        "date": "2026-11-11", "sector": "Infrastructure", "location": "Metro Manila", "area": "metro-manila",
        "agency": "DPWH and Metropolitan Manila Development Authority", "status": "Seven pumping stations remaining",
        "evidence": r"seven remaining pumping stations",
        "officials": [{"id": PRESIDENT, "role": "Inspected the Tripa de Gallina Pumping Station"}],
    },
    {
        "id": "qc-school-rehab", "title": "Project 6 Elementary School rehabilitation",
        "url": QUEZON_CITY + "inauguration-of-rehabilitated-project-6-elementary-school/",
        "date": "2026-09-26", "sector": "Education", "location": "Quezon City", "area": "metro-manila",
        "status": "Rehabilitation completed and inaugurated",
        "evidence": r"Pinangunahan ni Mayor Joy Belmonte.*?pagtatapos ng rehabilitasyon",
        "officials": [{"id": MAYOR_BELMONTE, "role": "Led the inauguration of the rehabilitated school buildings"}],
    },
    {
        "id": "pasig-san-jose", "title": "San Jose Health Center upgrade",
        "url": PASIG + "news-and-releases/icymi-inagurasyon-ng-san-jose-health-center-119",
        "date": "2026-04-05", "sector": "Health", "location": "Barangay San Jose, Pasig City", "area": "metro-manila",
        "status": "Inaugurated on March 3, 2026", "evidence": r"Inaugurated March 3, 2026",
        "amountPattern": r"₱\s*([\d.]+)M lang ang total project cost",
        "amountLabel": "Reported total project cost", "multiplier": 10**6,
        "officials": [{"id": MAYOR_SOTTO, "role": "Reported the project cost and presented the upgraded facility"}],
    },
]


def parse_article(body, recipe, observed):
    text = article_text(body)
    require_match(re.escape(publisher_date(recipe["date"])), text)
    require_match(recipe["evidence"], text)
    record = {k: recipe[k] for k in ("id", "title", "sector", "location", "status", "officials")}
    record.update({k: recipe[k] for k in ("agency", "area") if k in recipe})
    if "amountPattern" in recipe:
        value = require_match(recipe["amountPattern"], text)[1]
        record.update(amountCentavos=php_centavos(value, recipe["multiplier"]),
                      amountLabel=recipe["amountLabel"], amountQualifier=recipe.get("qualifier", "Approx."))
    publishers = {"www.cebu.gov.ph": "Province of Cebu", "pco.gov.ph": "Presidential Communications Office",
                  "quezoncity.gov.ph": "Quezon City Government", "pasigcity.gov.ph": "Pasig City Government"}
    publisher = publishers[urlsplit(recipe["url"]).hostname]
    record["source"] = source(publisher, recipe["url"], observed, recipe["date"])
    return [record]


CONTRACTS = {
    "25FG0011": ("Tigaon, Camarines Sur", None),
    "26LH0013": ("Marilog District, Davao City", None),
    "25OF0057": ("Quezon City", "metro-manila"),
}


def parse_contract(body, key, observed):
    document = html(body)
    heading = re.compile(rf"^{key}\s*-\s*(.+)$")
    titles = {match[1] for node in document.css("h1, h2, h3, h4, [role=heading]")
              if (match := heading.fullmatch(node.get_all_text(separator=" ", strip=True)))}
    if len(titles) != 1:
        raise ValueError(f"Missing or ambiguous contract detail heading for {key}")
    title = titles.pop()
    text = document.css("body").first.get_all_text(separator="\n", strip=True)
    detail = require_match(rf"Contract Details\s*\n\s*{key}\s*-", text)
    section = text[detail.start():]
    cost = require_match(r"\nCONTRACT COST\s*\n\s*₱\s*([\d,]+\.\d{2})", section)[1]
    progress = Decimal(require_match(r"\nACCOMPLISHMENT\s*\n\s*([\d.]+)%", section)[1])
    status = require_match(r"\nSTATUS\s*\n\s*([^\n]+)", section)[1].strip()
    contractor = require_match(r"\nCONTRACTOR\s*\n\s*([^\n]+)", section)[1].strip()
    if not 0 <= progress <= 100 or len(status) > 50:
        raise ValueError("Invalid contract progress or status")
    location, area = CONTRACTS[key]
    return [{
        "id": f"dpwh-{key}", "contractId": key, "title": title, "location": location,
        "area": area, "sector": "Infrastructure", "agency": "Department of Public Works and Highways",
        "contractor": contractor, "amountCentavos": php_centavos(cost), "amountLabel": "Contract cost",
        "status": status, "progress": float(progress), "officials": [],
        "source": source("DPWH Transparency Portal", DPWH + key, observed),
    }]


def render_contract(url, key):
    from playwright.sync_api import sync_playwright

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            page = browser.new_page()
            response = page.goto(url, wait_until="domcontentloaded", timeout=25_000)
            if not response or response.status != 200 or not page.url.startswith(DPWH):
                raise ValueError("DPWH contract viewer is unavailable")
            page.get_by_role("heading", name=re.compile(rf"^{key}\s*-")).wait_for(timeout=15_000)
            return page.content()
        finally:
            browser.close()


@contextmanager
def snapshot_lock():
    with OUTPUT.with_suffix(".lock").open("a+b") as handle:
        if os.name == "nt":
            import msvcrt
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def save_updates(updates, observed):
    with snapshot_lock():
        snapshot = json.loads(OUTPUT.read_text(encoding="utf-8")) if OUTPUT.exists() else {
            "schemaVersion": 1, "projects": [], "budgets": [],
        }
        if snapshot["schemaVersion"] != 1:
            raise ValueError("Unsupported snapshot schema")
        for section, records in updates.items():
            indexed = {row["id"]: row for row in snapshot[section]}
            for row in records:
                previous = indexed.get(row["id"])
                if not previous or previous["source"]["observedOn"] <= observed:
                    indexed[row["id"]] = row
            snapshot[section] = sorted(indexed.values(), key=lambda row: row["id"])
        with NamedTemporaryFile(mode="w", dir=OUTPUT.parent, delete=False, encoding="utf-8") as pending:
            temporary = Path(pending.name)
            json.dump(snapshot, pending, ensure_ascii=False, indent=2)
            pending.write("\n")
        try:
            temporary.replace(OUTPUT)
        finally:
            temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--captures", type=Path, help="Directory containing preserved publisher responses for offline replay")
    parser.add_argument("--observed-on", type=date.fromisoformat, help="Original observation date for offline captures")
    parser.add_argument("--render-dpwh", action="store_true", help="Render accessible DPWH contract pages that require JavaScript")
    args = parser.parse_args()
    if bool(args.captures) != bool(args.observed_on):
        parser.error("--captures and --observed-on require each other")
    observed = args.observed_on or datetime.now(ZoneInfo("Asia/Manila")).date()
    observed = observed.isoformat()
    feeds = [
        ("dbm", "budgets", DBM, parse_dbm),
        ("cebu-budget", "budgets", CEBU_BUDGET, parse_cebu_budget),
        ("qc-budget", "budgets", QC_BUDGET, parse_qc_budget),
        ("pasig-budget", "budgets", PASIG_BUDGET_INDEX, parse_pasig_budget),
        *((row["id"], "projects", row["url"], lambda body, day, row=row: parse_article(body, row, day))
          for row in ARTICLES),
        *((key, "projects", DPWH + key, lambda body, day, key=key: parse_contract(body, key, day))
          for key in CONTRACTS),
    ]
    updates = {"projects": [], "budgets": []}
    failed = 0
    # Serial retrieval bounds publisher traffic. Retain unchanged rows when a feed fails.
    for key, section, url, parse in feeds:
        try:
            body = get_source(url, args.captures, key)
            try:
                records = parse(body, observed)
            except ValueError:
                if args.captures or not args.render_dpwh or key not in CONTRACTS:
                    raise
                records = parse(render_contract(url, key), observed)
            if not records or any((row["source"]["reportedOn"] or observed) > observed for row in records):
                raise ValueError("Invalid or future-dated publication")
            updates[section].extend(records)
            print(f"{key}: {len(records)} records validated")
        except Exception as exc:
            failed += 1
            print(f"{key}: retained prior records ({exc})", file=sys.stderr)

    if any(updates.values()):
        save_updates(updates, observed)
    return int(failed > 0)


if __name__ == "__main__":
    raise SystemExit(main())
