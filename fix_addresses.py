#!/usr/bin/env python3
"""
Fix three issues in nyc_skyscraperpage_buildings.csv:

1. Building names ending with ", New York City" — strip the suffix (no re-fetch).
2. Missing addresses — original regex required traditional street suffixes;
   new logic finds the line before "City ST Country" before "Status:".
3. Missing architects — original regex only matched single-line "Architect: Name";
   new logic also handles multi-architect bullet lists ("Architects:\n• Name1\n• Name2").

Only buildings missing address OR architect are re-fetched (3,611 total).
"""

import csv, json, re, sys, time
from pathlib import Path

import requests
from bs4 import BeautifulSoup

BASE       = "https://skyscraperpage.com"
LISTING    = f"{BASE}/cities/"
DELAY      = 2.5
SAVE_EVERY = 100

OUT_DIR    = Path(__file__).parent
OUT_CSV    = OUT_DIR / "nyc_skyscraperpage_buildings.csv"
CACHE_FILE = OUT_DIR / "detail_cache.json"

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


# ── Helpers ────────────────────────────────────────────────────────────────────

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


def clean_name(name):
    """Strip ', New York City' (and variants) from end of building name."""
    return re.sub(r",?\s*New York City\s*$", "", name, flags=re.I).strip()


def extract_address(html, building_name):
    """
    Page layout (text lines near Status:):
      [building name]
      [street address]   ← present only if building has a distinct address
      [City ST Country]
      [optional URL]
      Status:

    When no street address is recorded the name repeats:
      [building name]
      [building name]
      [City ST Country]

    Strategy: find the "City ST Country" line, take the line before it;
    use it as address only when it differs from the building name and
    isn't a URL or UI noise.
    """
    soup = BeautifulSoup(html, "lxml")
    lines = [l for l in soup.get_text("\n", strip=True).split("\n") if l.strip()]

    status_idx = next((i for i, l in enumerate(lines) if l.strip() == "Status:"), None)
    if status_idx is None or status_idx < 2:
        return None

    pre = lines[:status_idx]

    # Find city/state/country line scanning backwards
    city_state_idx = None
    for i in range(len(pre) - 1, -1, -1):
        if re.match(r".+\s+[A-Z]{2}\s+\w", pre[i]):
            city_state_idx = i
            break

    if city_state_idx is None or city_state_idx < 1:
        return None

    candidate = pre[city_state_idx - 1].strip()

    noise = {"login", "register", "comparison diagram", "forum discussion",
             "follow this building", "compare this building"}
    if (candidate == building_name
            or candidate == clean_name(building_name)
            or candidate.startswith("http")
            or len(candidate) > 120
            or candidate.lower() in noise):
        return None

    return candidate


def extract_architect(html):
    """
    Handle three formats found on SkyscraperPage:

      1. Single line:
            Architect: Name - website.com

      2. Inline bullet list:
            Architects:
            • Name1 - website.com
            • Name2

      3. Role-label blocks (DESIGN / ASSOCIATE / etc.):
            Architects:
            •
            DESIGN:
            Name1 - website.com
            •
            ASSOCIATE:
            Name2

    Returns a semicolon-separated string of firm names, or None.
    """
    soup = BeautifulSoup(html, "lxml")
    text = soup.get_text("\n", strip=True)

    arch_m = re.search(r"Architect[s]?:\s*", text, re.I)
    if not arch_m:
        return None

    # Format 1: name on same line as "Architect:"
    remainder_of_line = text[arch_m.end():].split("\n")[0].strip()
    if remainder_of_line and not remainder_of_line.startswith("•"):
        a = re.sub(r"\s*-\s*\S+\.\w+\s*$", "", remainder_of_line)
        a = re.sub(r"\s*-\s*$", "", a).strip()
        if a:
            return a

    # Formats 2 & 3: walk lines after "Architects:"
    lines = [l.strip() for l in text[arch_m.end():].split("\n")]

    STOP = re.compile(
        r"^(Developer|Owner|Other Companies|Structural Engineer|"
        r"Construction Manager|Heights|Description|Wikipedia Entry|"
        r"SkyDB Entry|Skyscraper Center Entry|Google Search|Images|"
        r"Map Location|Do you see|Login|Terms|Privacy)",
        re.I,
    )
    NOTE = re.compile(
        r"^(Replaced|The tower|Construction|Built|Note:|See also|"
        r"Wikipedia|SkyDB|Skyscraper Center|Google|https?://)",
        re.I,
    )
    # Role labels: "DESIGN:", "ASSOCIATE:", "EXECUTIVE ARCHITECT:", etc.
    ROLE = re.compile(r"^[A-Z][A-Z\s&]+:\s*$")

    def clean_name(n):
        n = re.sub(r"\s*-\s*\S+\.\w+\s*$", "", n)  # "- website.com"
        n = re.sub(r"\s*-\s*$", "", n).strip()       # trailing " -"
        return n

    def is_url(s):
        return bool(re.match(r"^https?://|^[\w.-]+\.\w{2,}$", s))

    architects = []
    i = 0
    while i < len(lines):
        line = lines[i]
        i += 1
        if not line:
            continue
        if STOP.match(line):
            break

        if line == "•":
            # Format 3: bare bullet — look ahead for role label then name
            j = i
            # Skip any empty lines
            while j < len(lines) and not lines[j]:
                j += 1
            if j < len(lines) and ROLE.match(lines[j]):
                # Skip the role label, then get the name
                j += 1
                while j < len(lines):
                    name_line = lines[j]
                    j += 1
                    if not name_line:
                        continue
                    if is_url(name_line):
                        continue
                    if name_line == "•" or STOP.match(name_line):
                        j -= 1  # let outer loop process it
                        break
                    name = clean_name(name_line)
                    if name and not NOTE.match(name):
                        architects.append(name)
                    break
                i = j  # advance outer index past what we consumed
            # else: bare bullet not followed by role label = link bullet, skip

        elif line.startswith("•"):
            # Format 2: inline bullet "• Name"
            name = clean_name(line[1:].strip())
            if name and not NOTE.match(name):
                architects.append(name)

        elif is_url(line):
            continue

        elif architects:
            # Non-bullet, non-URL after collecting → end of section
            break

    if architects:
        return "; ".join(architects)

    return None


# ── I/O ────────────────────────────────────────────────────────────────────────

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
                "architect", "developer", "owner",
                "structural_engineer", "construction_manager"]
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
    print("Fix: Names / Addresses / Architects")
    print("=" * 60)

    if not OUT_CSV.exists():
        print("ERROR: CSV not found. Run the main scraper first.")
        sys.exit(1)

    with open(OUT_CSV, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    print(f"Loaded {len(rows):,} buildings")

    # ── Fix 1: strip ", New York City" from names (no re-fetch needed) ───────
    name_fixed = 0
    for r in rows:
        old = r.get("name", "")
        new = clean_name(old)
        if new != old:
            r["name"] = new
            name_fixed += 1
    print(f"Names cleaned: {name_fixed:,}")

    # ── Fix 2 & 3: re-fetch pages missing address or architect ───────────────
    to_fix = [r for r in rows
              if not r.get("address", "").strip()
              or not r.get("architect", "").strip()]
    print(f"Buildings to re-fetch: {len(to_fix):,}  "
          f"(missing address and/or architect)")
    print()

    cache = load_cache()

    # Prime cookies
    session.get(BASE, timeout=15)
    time.sleep(1)

    addr_fixed = 0
    arch_fixed = 0
    failures   = 0

    for i, row in enumerate(to_fix, 1):
        bid  = row.get("building_id", "")
        name = row.get("name", "")   # already cleaned
        if not bid:
            continue

        needs_addr = not row.get("address", "").strip()
        needs_arch = not row.get("architect", "").strip()

        print(f"  [{i:>4}/{len(to_fix)}]  ID={bid:<7}  {name[:45]}", end="")
        time.sleep(DELAY)

        html = fetch(f"{LISTING}?buildingID={bid}")
        if not html:
            print("  FAIL")
            failures += 1
            continue

        changed = []

        if needs_addr:
            addr = extract_address(html, name)
            if addr:
                row["address"] = addr
                if bid in cache:
                    cache[bid]["address"] = addr
                addr_fixed += 1
                changed.append(f"addr={addr[:35]}")

        if needs_arch:
            arch = extract_architect(html)
            if arch:
                row["architect"] = arch
                if bid in cache:
                    cache[bid]["architect"] = arch
                arch_fixed += 1
                changed.append(f"arch={arch[:35]}")

        print(f"  {'  '.join(changed) if changed else '(no new data)'}")

        if i % SAVE_EVERY == 0:
            save_cache(cache)
            save_csv(rows)
            print(f"  ── checkpoint: {i} processed ──")

    save_cache(cache)
    save_csv(rows)

    print()
    print("=" * 60)
    print(f"  Names cleaned    : {name_fixed:,}")
    print(f"  Addresses fixed  : {addr_fixed:,}")
    print(f"  Architects fixed : {arch_fixed:,}")
    print(f"  Failures         : {failures:,}")
    print(f"  Output           : {OUT_CSV}")
    print("=" * 60)


if __name__ == "__main__":
    main()
