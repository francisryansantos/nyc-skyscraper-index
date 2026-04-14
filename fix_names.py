#!/usr/bin/env python3
"""
Re-fetch buildings with short/suspect names and correct them
using the breadcrumb name from SkyscraperPage (more reliable than
the title regex which truncates at hyphens).
"""

import csv, json, re, time
from pathlib import Path

import requests
from bs4 import BeautifulSoup

OUT_DIR    = Path(__file__).parent
OUT_CSV    = OUT_DIR / "nyc_skyscraperpage_buildings.csv"
CACHE_FILE = OUT_DIR / "detail_cache.json"
BASE       = "https://skyscraperpage.com"
DELAY      = 2.5
SAVE_EVERY = 50

session = requests.Session()
session.headers.update({
    "User-Agent":      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                       "AppleWebKit/537.36 (KHTML, like Gecko) "
                       "Chrome/123.0.0.0 Safari/537.36",
    "Accept":          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate, br",
    "Connection":      "keep-alive",
    "Referer":         f"{BASE}/",
})


def fetch(url, retries=3):
    for attempt in range(1, retries + 1):
        try:
            r = session.get(url, timeout=20)
            if r.status_code == 200:
                return r.text
            print(f"  WARN  HTTP {r.status_code}  (attempt {attempt})")
        except requests.RequestException as e:
            print(f"  WARN  {e}  (attempt {attempt})")
        if attempt < retries:
            time.sleep(DELAY * attempt)
    return None


def extract_name(html):
    """
    Extract building name, preferring:
      1. <h1> tag (most reliable)
      2. Breadcrumb last segment: '> Building Name' line in page text
      3. Fall back to None
    """
    soup = BeautifulSoup(html, "lxml")

    h1 = soup.find("h1")
    if h1:
        return h1.get_text(strip=True)

    lines = [l.strip() for l in soup.get_text("\n", strip=True).split("\n") if l.strip()]
    for line in lines:
        if line.startswith("> "):
            name = line[2:].strip()
            if name:
                return name

    return None


def load_cache():
    if CACHE_FILE.exists():
        try:
            return json.loads(CACHE_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {}


def save_cache(cache):
    CACHE_FILE.write_text(json.dumps(cache, ensure_ascii=False, indent=2),
                          encoding="utf-8")


def save_csv(rows):
    if not rows:
        return
    priority = ["building_id", "name", "address", "status",
                "year", "year_began", "year_finished",
                "floors", "basement_floors",
                "height_roof_ft", "height_spire_ft",
                "height_antenna_ft", "height_top_floor_ft",
                "building_uses", "structural_types",
                "architect_1", "architect_2", "architect_3",
                "architect_4", "architect_5",
                "developer", "owner",
                "structural_engineer", "construction_manager"]
    all_keys = list(dict.fromkeys(
        priority + [k for r in rows for k in r if k not in priority]
    ))
    with open(OUT_CSV, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=all_keys, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def main():
    print("=" * 60)
    print("Fix: Truncated Building Names")
    print("=" * 60)

    rows = list(csv.DictReader(open(OUT_CSV, encoding="utf-8")))
    cache = load_cache()
    print(f"Loaded {len(rows):,} buildings")

    # Target: buildings with name <= 8 chars (most likely truncated)
    targets = [r for r in rows if len(r.get("name", "").strip()) <= 8]
    print(f"Buildings with short names (<=8 chars): {len(targets):,}")
    print()

    # Prime cookies
    session.get(BASE, timeout=15)
    time.sleep(1)

    updated = 0
    failures = 0
    no_change = 0

    for i, row in enumerate(targets, 1):
        bid       = row.get("building_id", "")
        old_name  = row.get("name", "").strip()
        if not bid:
            continue

        print(f"  [{i:>3}/{len(targets)}]  ID={bid:<7}  stored={old_name!r:<16}", end="")
        time.sleep(DELAY)

        html = fetch(f"{BASE}/cities/?buildingID={bid}")
        if not html:
            print("  FAIL")
            failures += 1
            continue

        new_name = extract_name(html)
        if not new_name:
            print("  (name not found)")
            no_change += 1
            continue

        if new_name == old_name:
            print(f"  (unchanged)")
            no_change += 1
            continue

        # Update row
        row["name"] = new_name
        # Update cache
        if bid in cache:
            cache[bid]["name"] = new_name
        print(f"  → {new_name!r}")
        updated += 1

        if i % SAVE_EVERY == 0:
            save_cache(cache)
            save_csv(rows)
            print(f"  ── checkpoint: {i} processed ──")

    save_cache(cache)
    save_csv(rows)

    print()
    print("=" * 60)
    print(f"  Names updated  : {updated:,}")
    print(f"  Unchanged      : {no_change:,}")
    print(f"  Failures       : {failures:,}")
    print(f"  Output         : {OUT_CSV}")
    print("=" * 60)


if __name__ == "__main__":
    main()
