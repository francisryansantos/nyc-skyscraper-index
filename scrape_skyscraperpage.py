#!/usr/bin/env python3
"""
SkyscraperPage NYC Building Scraper
Target: https://skyscraperpage.com/cities/?cityID=8&statusID=1
Output: nyc_buildings/nyc_skyscraperpage_buildings.csv

7,222 buildings · offset=100 per page · ~73 listing pages
"""

import csv, json, re, sys, time
from pathlib import Path

import requests
from bs4 import BeautifulSoup

# ── Config ─────────────────────────────────────────────────────────────────────
OUT_DIR    = Path(__file__).parent
OUT_CSV    = OUT_DIR / "nyc_skyscraperpage_buildings.csv"
CACHE_FILE = OUT_DIR / "detail_cache.json"

BASE       = "https://skyscraperpage.com"
LISTING    = f"{BASE}/cities/"
CITY_ID    = 8
STATUS_ID  = 1
DELAY      = 2.5
SAVE_EVERY = 100

# ── Session ────────────────────────────────────────────────────────────────────
session = requests.Session()
session.headers.update({
    "User-Agent":      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                       "AppleWebKit/537.36 (KHTML, like Gecko) "
                       "Chrome/123.0.0.0 Safari/537.36",
    "Accept":          "text/html,application/xhtml+xml,application/xml;q=0.9,"
                       "image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate, br",
    "Connection":      "keep-alive",
    "Referer":         f"{BASE}/",
})

def init_session():
    """Prime cookies by hitting the homepage."""
    session.get(BASE, timeout=15)
    time.sleep(1)

def fetch(url, retries=3):
    for attempt in range(1, retries + 1):
        try:
            r = session.get(url, timeout=20)
            if r.status_code == 200:
                return r.text
            print(f"  WARN  HTTP {r.status_code}  {url}  (attempt {attempt})")
        except requests.RequestException as e:
            print(f"  WARN  {e}  (attempt {attempt})")
        if attempt < retries:
            time.sleep(DELAY * attempt)
    return None


# ── Phase 1: Listing pages ─────────────────────────────────────────────────────

def parse_listing(html):
    """Return list of {building_id, name, floors, year, status} dicts."""
    soup = BeautifulSoup(html, "lxml")
    buildings = []

    # Find the table with class="list"
    table = soup.find("table", class_="list")
    if not table:
        # Fallback: first table containing buildingID links
        for t in soup.find_all("table"):
            if t.find("a", href=re.compile(r"buildingID=")):
                table = t
                break

    if not table:
        return buildings

    for row in table.find_all("tr"):
        link = row.find("a", href=re.compile(r"\?buildingID=\d+"))
        if not link:
            continue

        m = re.search(r"buildingID=(\d+)", link["href"])
        if not m:
            continue

        cells = [td.get_text(strip=True) for td in row.find_all("td")]

        # Columns on listing page: • | Name | | Floors | | Status | | Year | | Drawings
        # Indices after stripping empty bullet cell: name=1, floors=3, status=5, year=7
        def cell(i):
            return cells[i] if i < len(cells) else ""

        buildings.append({
            "building_id": m.group(1),
            "name":        link.get_text(strip=True),
            "floors":      cell(3),
            "status":      cell(5),
            "year":        cell(7),
        })

    return buildings


def scrape_listings():
    print("Phase 1: Scraping listing pages…")
    offset, page, all_buildings = 0, 1, []

    while True:
        url = f"{LISTING}?cityID={CITY_ID}&statusID={STATUS_ID}&offset={offset}"
        print(f"  Page {page:>3}  offset={offset:<5}  total so far: {len(all_buildings)}")
        html = fetch(url)
        if not html:
            print("  ERROR fetching page, stopping.")
            break

        batch = parse_listing(html)
        if not batch:
            print(f"  No buildings at offset={offset} — done.")
            break

        all_buildings.extend(batch)

        # Detect increment from pagination links on first page
        if page == 1:
            offsets = sorted(set(int(x) for x in re.findall(r"offset=(\d+)", html) if int(x) > 0))
            increment = offsets[0] if offsets else 100
            print(f"  Detected offset increment: {increment}")
            m = re.search(r"(\d[\d,]*)\s*building", html, re.I)
            if m:
                total = int(m.group(1).replace(",", ""))
                print(f"  Total buildings reported: {total:,}")

        offset += increment
        page   += 1
        time.sleep(DELAY)

    print(f"\nPhase 1 done: {len(all_buildings)} buildings\n")
    return all_buildings


# ── Phase 2: Detail pages ──────────────────────────────────────────────────────

def parse_detail(html, building_id):
    """Extract structured fields from a building detail page."""
    soup = BeautifulSoup(html, "lxml")
    text = soup.get_text("\n", strip=True)
    d = {"building_id": building_id}

    # ── Name ──
    h1 = soup.find("h1")
    if h1:
        d["name"] = h1.get_text(strip=True)
    else:
        # Fall back to title before " - SkyscraperPage"
        title = soup.find("title")
        if title:
            d["name"] = re.sub(r"\s*[-–|].*", "", title.get_text(strip=True)).strip()

    # ── Address / location ──
    # Pattern: name appears, then next lines are address and city/state
    m = re.search(r"Status:\s*\n*([\w\s]+)\n", text)
    if m:
        d["status"] = m.group(1).strip()

    # Address: look for a line that looks like a street address before "New York City"
    addr_m = re.search(r"\n([\d]+\s+[\w][\w\s,]+(?:Street|Avenue|Ave|Blvd|Place|Pl|Way|Rd|Road|Lane|Ln|Drive|Dr|Broadway|Park)(?:\s[\w\s]+)?)\n", text, re.I)
    if addr_m:
        d["address"] = addr_m.group(1).strip()

    # ── Construction dates ──
    m = re.search(r"Began\s+(\d{4})", text)
    if m: d["year_began"] = m.group(1)
    m = re.search(r"Finished\s+(\d{4})", text)
    if m: d["year_finished"] = m.group(1)

    # ── Floor count ──
    m = re.search(r"Floor Count\s+(\d+)", text)
    if m: d["floors"] = m.group(1)
    m = re.search(r"Basement Floors\s+(\d+)", text)
    if m: d["basement_floors"] = m.group(1)

    # ── Building uses ──
    m = re.search(r"Building Uses\s*\n(.*?)(?=Structural Types|Heights|Description|$)", text, re.S)
    if m:
        uses = re.findall(r"-\s*([\w]+)", m.group(1))
        d["building_uses"] = ", ".join(uses) if uses else ""

    # ── Structural types ──
    m = re.search(r"Structural Types\s*\n(.*?)(?=Heights|Description|$)", text, re.S)
    if m:
        types = re.findall(r"-\s*([\w]+)", m.group(1))
        d["structural_types"] = ", ".join(types) if types else ""

    # ── Heights (ft) — extract primary measurements ──
    height_patterns = [
        ("height_roof_ft",     r"(?:Main roof|Roof)\s+([\d,]+)\s*ft"),
        ("height_spire_ft",    r"Spire\s+([\d,]+)\s*ft"),
        ("height_antenna_ft",  r"Antenna\s+([\d,]+)\s*ft"),
        ("height_top_floor_ft",r"Top floor\s+([\d,]+)\s*ft"),
    ]
    for key, pattern in height_patterns:
        m = re.search(pattern, text, re.I)
        if m:
            d[key] = m.group(1).replace(",", "")

    # ── Description block: Architect, Developer, Owner, Structural Engineer ──
    desc_m = re.search(r"Description\s*\n(.*?)(?:Facts & Description|___+|$)", text, re.S)
    desc = desc_m.group(1) if desc_m else text

    m = re.search(r"Architect[s]?:\s*([^\n•]+)", desc)
    if m: d["architect"] = re.sub(r"\s*-\s*\S+\.\w+\s*$", "", m.group(1)).strip()

    m = re.search(r"Developer[s]?:\s*\n?((?:•\s*[^\n]+\n?)+)", desc)
    if m:
        devs = re.findall(r"•\s*(.+)", m.group(1))
        d["developer"] = "; ".join(d.strip() for d in devs)
    else:
        m = re.search(r"Developer[s]?:\s*([^\n•]+)", desc)
        if m: d["developer"] = m.group(1).strip()

    m = re.search(r"Owner[s]?:\s*([^\n•]+)", desc)
    if m: d["owner"] = m.group(1).strip()

    m = re.search(r"Structural Engineer[s]?:\s*([^\n•]+)", desc)
    if m: d["structural_engineer"] = m.group(1).strip()

    m = re.search(r"Construction Manager[s]?:\s*([^\n•]+)", desc)
    if m: d["construction_manager"] = m.group(1).strip()

    return d


def scrape_details(stubs, cache):
    print("Phase 2: Scraping detail pages…")
    total, results, failures = len(stubs), [], []

    for i, stub in enumerate(stubs, 1):
        bid = stub.get("building_id")
        if not bid:
            results.append(stub)
            continue

        if bid in cache:
            results.append({**stub, **cache[bid]})
            continue

        print(f"  [{i:>5}/{total}]  ID={bid:<7}  {stub.get('name','')[:50]}")
        time.sleep(DELAY)

        html = fetch(f"{LISTING}?buildingID={bid}")
        if not html:
            print(f"           FAIL — skipping")
            failures.append(bid)
            results.append(stub)
            continue

        detail = parse_detail(html, bid)
        cache[bid] = detail
        results.append({**stub, **detail})

        if i % SAVE_EVERY == 0:
            save_cache(cache)
            save_csv(results)
            print(f"           ── checkpoint: {i} buildings saved ──")

    save_cache(cache)
    print(f"\nPhase 2 done. Failures: {len(failures)}\n")
    return results


# ── I/O ────────────────────────────────────────────────────────────────────────

def load_cache():
    if CACHE_FILE.exists():
        try:
            return json.loads(CACHE_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {}

def save_cache(cache):
    CACHE_FILE.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")

def save_csv(rows):
    if not rows: return
    priority = ["building_id", "name", "address", "status",
                "year", "year_began", "year_finished",
                "floors", "basement_floors",
                "height_roof_ft", "height_spire_ft", "height_antenna_ft", "height_top_floor_ft",
                "building_uses", "structural_types",
                "architect", "developer", "owner", "structural_engineer", "construction_manager"]
    all_keys = list(dict.fromkeys(
        priority + [k for r in rows for k in r if k not in priority]
    ))
    with open(OUT_CSV, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=all_keys, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


# ── Main ───────────────────────────────────────────────────────────────────────

def main():
    print("=" * 60)
    print("SkyscraperPage NYC Scraper")
    print(f"Output: {OUT_CSV}")
    print("=" * 60)

    init_session()
    cache = load_cache()
    if cache:
        print(f"Cache loaded: {len(cache)} buildings already fetched\n")

    stubs   = scrape_listings()
    results = scrape_details(stubs, cache)
    save_csv(results)

    print("=" * 60)
    print(f"  Total buildings : {len(results):,}")
    print(f"  Output          : {OUT_CSV}")
    cols = list(dict.fromkeys(k for r in results for k in r))
    print(f"  Columns ({len(cols)})     : {', '.join(cols)}")
    print("=" * 60)

if __name__ == "__main__":
    main()
