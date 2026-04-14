#!/usr/bin/env python3
"""
find_missing_architects.py
──────────────────────────
For each NYC building with no architect on record, search Wikipedia for the
building's article and extract the architect from:
  1. The infobox  (| architect = …)  → confidence "high"
  2. The article body text            → confidence "medium"

Results are written to:
  missing_architects_review.csv   ← human-review file; edit "architect" column
                                     then run apply_found_architects.py to push
                                     confirmed names back into the main CSV.

Progress is saved after every SAVE_EVERY searches so the script can be safely
interrupted and resumed (already-searched buildings are skipped).
"""

import csv, re, time
from pathlib import Path

import requests

IN_CSV     = Path(__file__).parent / "nyc_skyscraperpage_buildings.csv"
REVIEW_CSV = Path(__file__).parent / "missing_architects_review.csv"

WIKI_API   = "https://en.wikipedia.org/w/api.php"
DELAY      = 1.5    # polite inter-request delay (seconds)
SAVE_EVERY = 100

session = requests.Session()
session.headers.update({
    "User-Agent": "NYCBuildingArchitectFinder/1.0 "
                  "(educational research; nyc buildings dataset)",
})


def _wiki_get(params: dict, retries: int = 5) -> requests.Response:
    """GET the Wikipedia API with automatic 429 backoff and retries."""
    backoff = 5.0
    for attempt in range(1, retries + 1):
        r = session.get(WIKI_API, params=params, timeout=20)
        if r.status_code == 429:
            wait = float(r.headers.get("Retry-After", backoff))
            print(f"\n  [rate-limited] waiting {wait:.0f}s …", end="", flush=True)
            time.sleep(wait)
            backoff = min(backoff * 2, 120)
            continue
        r.raise_for_status()
        return r
    raise RuntimeError("Exceeded retries after repeated 429 errors")


# ── Wikipedia API helpers ─────────────────────────────────────────────────────

def wiki_search(query: str, limit: int = 5) -> list[dict]:
    """Return top Wikipedia search results."""
    r = _wiki_get({
        "action":      "query",
        "list":        "search",
        "srsearch":    query,
        "srnamespace": 0,
        "srlimit":     limit,
        "format":      "json",
    })
    return r.json().get("query", {}).get("search", [])


def wiki_content(title: str) -> tuple[str, str]:
    """Return (wikitext, plain_text) for a page title, or ('', '') on miss."""
    r = _wiki_get({
        "action":          "query",
        "prop":            "revisions|extracts",
        "rvprop":          "content",
        "rvslots":         "main",
        "explaintext":     True,
        "exsectionformat": "plain",
        "titles":          title,
        "format":          "json",
        "redirects":       1,
    })
    pages = r.json().get("query", {}).get("pages", {})
    for page in pages.values():
        if "missing" in page:
            return "", ""
        wikitext = (page.get("revisions", [{}])[0]
                        .get("slots", {}).get("main", {})
                        .get("*", ""))
        extract = page.get("extract", "")
        return wikitext, extract
    return "", ""


# ── Infobox parsing ───────────────────────────────────────────────────────────

def _delink(text: str) -> str:
    """Strip wikilinks and common templates, leaving plain names."""
    # Convert <br> to newline BEFORE general HTML stripping
    text = re.sub(r"<br\s*/?>\s*", "\n", text, flags=re.I)
    # [[Target|Display]] → Display
    text = re.sub(r"\[\[[^\]|]+\|([^\]]+)\]\]", r"\1", text)
    # [[Target]] → Target
    text = re.sub(r"\[\[([^\]]+)\]\]", r"\1", text)
    # {{ubl|a|b|c}} / {{hlist|a|b}} / {{Unbulleted list|a|b}} → a\nb\nc
    text = re.sub(
        r"\{\{\s*(?:ubl|hlist|plainlist|unbulleted list|flatlist)\s*\|([^}]+)\}\}",
        lambda m: "\n".join(p.strip() for p in m.group(1).split("|") if p.strip()),
        text, flags=re.I,
    )
    # {{nowrap|Name}} → Name
    text = re.sub(r"\{\{\s*nowrap\s*\|([^}]+)\}\}", r"\1", text, flags=re.I)
    # Remaining templates
    text = re.sub(r"\{\{[^}]+\}\}", "", text)
    # <ref>…</ref> and remaining HTML tags
    text = re.sub(r"<ref[^>]*>.*?</ref>", "", text, flags=re.S)
    text = re.sub(r"<[^>]+>", " ", text)
    return text.strip()


_SECTION_LABEL = re.compile(r"^[A-Za-z][A-Za-z\s&/,.-]{0,40}:\s*$")
_PAREN_QUAL    = re.compile(r"\s*\([^)]{0,60}\)\s*$")   # trailing "(Original structure)" etc.


def extract_from_infobox(wikitext: str) -> list[str]:
    """Return a list of architect names from the page's infobox, or []."""
    # Capture everything after "| architect[s] =" until the next field or }}
    m = re.search(
        r"\|\s*architects?\s*=\s*(.*?)(?=\n\s*\||\n\s*\}\})",
        wikitext, re.I | re.DOTALL,
    )
    if not m:
        return []

    raw = _delink(m.group(1))
    if not raw:
        return []

    # Split on semicolons (inserted by _delink for list templates), <br>, or newlines
    parts = re.split(r";\s*|<br\s*/?>\s*|\n", raw)
    results = []
    for p in parts:
        p = p.strip().strip("*•·").strip()
        if not p or len(p) <= 2 or p.startswith("{{"):
            continue
        # Handle raw wikitext field lines leaking into the capture
        # e.g. "| architecture_firm   = Bottomley, Wagner & White"  →  extract value
        # e.g. "| architecture_firm   ="                            →  skip (empty)
        if p.startswith("|"):
            eq_m = re.match(r"^\|\s*[\w\s]+=\s*(.*)", p, re.S)
            if eq_m and eq_m.group(1).strip():
                p = eq_m.group(1).strip().strip("*•·").strip()
            else:
                continue  # empty field or no "=", skip
        # Skip bare section labels like "Original structure:", "Renovation:"
        if _SECTION_LABEL.match(p):
            continue
        # Strip inline section prefix: "Villard Houses: McKim, Mead & White"
        #   → "McKim, Mead & White"
        p = re.sub(r"^[A-Za-z][A-Za-z\s&/,.-]{0,30}:\s+(?=[A-Z])", "", p).strip()
        # Strip trailing parenthetical qualifiers: "Emery Roth (tower)" → "Emery Roth"
        p = _PAREN_QUAL.sub("", p).strip()
        if p and len(p) > 2:
            results.append(p)
    return results


# ── Article body text patterns ────────────────────────────────────────────────

_TEXT_PATTERNS = [
    re.compile(r"designed by ([A-Z][^,\.;\n]{3,70})",                        re.I),
    # Note: "ure by" removed — "architecture by" is too ambiguous (style, not designer)
    re.compile(r"architect(?:ed by|s?:\s*|,?\s+(?:was|were)\s+)"
               r"([A-Z][^,\.;\n]{3,70})",                                    re.I),
    re.compile(r"([A-Z][^,\.;\n]{3,70})\s+(?:was the|served as|was its)\s+architect",
                                                                              re.I),
    re.compile(r"([A-Z][^,\.;\n]{3,70})\s+(?:designed|created)\s+the\s+"
               r"(?:building|tower|skyscraper|structure|complex)",            re.I),
]

_NOISE = re.compile(
    r"^(the building|the tower|the skyscraper|the complex|it was|it is|"
    r"new york|manhattan|brooklyn|queens|bronx|staten island|"
    r"construction|completed|opened|wikipedia|floors|feet|meters|"
    r"this article|the structure|its design|the design)",
    re.I,
)


def extract_from_text(text: str) -> str:
    """Return the first plausible architect name found in plain article text."""
    for pat in _TEXT_PATTERNS:
        for m in pat.finditer(text):
            candidate = m.group(1).strip().rstrip(".,;:()")
            if not _NOISE.match(candidate) and len(candidate) > 3:
                return candidate
    return ""


# ── Relevance check ───────────────────────────────────────────────────────────

# Building-type keywords — if the building name has one of these but the
# Wikipedia article title doesn't, the article is probably about something else
# (e.g. "Swiss Bank Tower" → "Swiss Bank Corporation")
_BUILDING_KW = re.compile(
    r"\b(tower|building|center|centre|plaza|house|houses|hall|square|park|"
    r"hotel|residence|residences|apartment|apartments|complex|skyscraper|"
    r"avenue|street|broadway|place|court|gardens?|terrace|loft|headquarters)\b",
    re.I,
)

# Non-NYC US cities and US states (non-NY) that commonly appear in Wikipedia
# article titles as disambiguation suffixes, e.g. "Corinthian Hall (Rochester, NY)"
# or "Applewood Estate (Flint, Michigan)"
_NON_NYC_CITY = re.compile(
    r"\b(Rochester|Philadelphia|Chicago|Boston|Los Angeles|San Francisco|"
    r"Seattle|Houston|Dallas|Atlanta|Miami|Washington|Baltimore|Detroit|"
    r"Pittsburgh|Cleveland|Cincinnati|Milwaukee|Minneapolis|Portland|"
    r"Denver|Phoenix|Las Vegas|San Diego|Sacramento|Tampa|Orlando|"
    r"Buffalo|Syracuse|Albany|Yonkers|Newark|Jersey City|Hoboken|"
    r"Hartford|Providence|New Haven|Worcester|Springfield|Flint|"
    r"London|Paris|Tokyo|Berlin|Toronto|Sydney|Melbourne|"
    # US state names (non-NY) — catch "Flint, Michigan" etc.
    r"Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|"
    r"Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|"
    r"Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|"
    r"Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|"
    r"New Hampshire|New Jersey|New Mexico|North Carolina|North Dakota|"
    r"Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|"
    r"South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|"
    r"West Virginia|Wisconsin|Wyoming)\b",
    re.I,
)

# Words too generic to distinguish one NYC building from another
_GENERIC = frozenset({
    "building", "tower", "center", "centre", "plaza", "complex",
    "avenue", "street", "place", "court", "park", "square",
    "hotel", "house", "houses", "hall", "suite", "suites",
    "york",   # "New York" is everywhere; too generic for disambiguation
    "north", "south", "east", "west", "upper", "lower", "grand",
    "national", "international", "american", "corp", "company",
})


def _score(search_title: str, building_name: str) -> int:
    """
    Return a relevance score for how well search_title matches building_name.
    0 = definitively not a match.
    """
    t = search_title.lower()
    b = building_name.lower()

    # Hard reject: disambiguation clause names a non-NYC city
    paren_m = re.search(r"\(([^)]+)\)", search_title)
    if paren_m and _NON_NYC_CITY.search(paren_m.group(1)):
        return 0

    # Hard reject: building has a building-type keyword but article title doesn't
    if _BUILDING_KW.search(building_name) and not _BUILDING_KW.search(search_title):
        return 0

    # Hard reject: article is a transit/subway station (not a building)
    if re.search(r"\bstation\b|\bsubway\b|\bmetro\b|\btransit\b", search_title, re.I):
        if not re.search(r"\bstation\b|\bsubway\b|\bmetro\b|\btransit\b", building_name, re.I):
            return 0

    # Hard reject: both names are street addresses but with different numbers
    # e.g. "105 Lexington Avenue" must not match "731 Lexington Avenue"
    b_num = re.match(r"^(\d+)\b", b.strip())
    t_num = re.match(r"^(\d+)\b", t.strip())
    if b_num and t_num and b_num.group(1) != t_num.group(1):
        return 0

    # Hard reject: building name has a Roman numeral suffix but wiki title has
    # a different one (or none) — "Marble Hill Houses V" ≠ "Marble Hill Houses"
    _ROMAN_SUFFIX = re.compile(
        r"\s+(I{1,3}|IV|VI{0,3}|IX|XI{0,2}|XII|X{1,3})\s*$", re.I
    )
    b_roman = _ROMAN_SUFFIX.search(b)
    t_roman = _ROMAN_SUFFIX.search(t)
    b_roman_val = b_roman.group(1).upper() if b_roman else ""
    t_roman_val = t_roman.group(1).upper() if t_roman else ""
    if b_roman_val and b_roman_val != t_roman_val:
        return 0

    # Exact match
    if b == t:
        return 1000

    # Substring match
    if b in t:
        return 100
    if t in b:
        # Guard against generic place articles matching residential buildings:
        # e.g. "Gramercy Park" (park article) vs "39 Gramercy Park Apartments"
        # If the building name adds "apartment(s)" but the wiki title has no
        # specific building type (tower, hotel, complex, etc.), reject.
        _APARTMENT_KW = re.compile(r"\bapartments?\b", re.I)
        _SPECIFIC_BLDG = re.compile(
            r"\b(towers?|buildings?|hotel|residences?|complex|skyscraper|"
            r"loft|headquarters)\b", re.I,
        )
        if (_APARTMENT_KW.search(b) and not _APARTMENT_KW.search(t)
                and not _SPECIFIC_BLDG.search(t)):
            return 0
        return 100

    # Space/hyphen-collapsed match — handles "Du Mont" ↔ "DuMont"
    b_flat = re.sub(r"[\s\-]+", "", b)
    t_flat = re.sub(r"[\s\-]+", "", t)
    if b_flat in t_flat or t_flat in b_flat:
        return 80

    # Shared specific (non-generic, 4+ char) words
    b_words = {w for w in re.findall(r"\w{4,}", b) if w not in _GENERIC}
    t_words = {w for w in re.findall(r"\w{4,}", t) if w not in _GENERIC}
    shared = b_words & t_words
    if shared:
        return len(shared) * 10

    return 0


# ── I/O helpers ───────────────────────────────────────────────────────────────

def load_existing_review() -> dict[str, dict]:
    if not REVIEW_CSV.exists():
        return {}
    with open(REVIEW_CSV, newline="", encoding="utf-8") as f:
        return {r["building_id"]: r for r in csv.DictReader(f)}


def save_review(rows: list[dict]) -> None:
    if not rows:
        return
    fields = ["building_id", "name", "floors", "year",
              "architect",       # ← fill / confirm this column
              "confidence",      # high (infobox) / medium (body text) / none
              "wiki_title", "wiki_url", "snippet"]
    all_fields = list(dict.fromkeys(
        fields + [k for r in rows for k in r if k not in fields]
    ))
    with open(REVIEW_CSV, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=all_fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)


# ── Main ──────────────────────────────────────────────────────────────────────

def find_architect(name: str) -> dict:
    """
    Search Wikipedia for a building and return a dict with keys:
      architect, confidence, wiki_title, wiki_url, snippet
    """
    empty = {"architect": "", "confidence": "none",
             "wiki_title": "", "wiki_url": "", "snippet": ""}

    query = f"{name} New York building"
    results = wiki_search(query, limit=5)
    if not results:
        return empty

    # Score all results and pick the best match
    scored = sorted(results, key=lambda r: _score(r["title"], name), reverse=True)
    if not scored or _score(scored[0]["title"], name) == 0:
        return empty   # no result looks like the right building
    hit = scored[0]

    title      = hit["title"]
    wiki_url   = f"https://en.wikipedia.org/wiki/{title.replace(' ', '_')}"
    snippet    = re.sub(r"<[^>]+>", "", hit.get("snippet", ""))

    time.sleep(DELAY)
    wikitext, plain_text = wiki_content(title)
    if not wikitext and not plain_text:
        return {**empty, "wiki_title": title, "wiki_url": wiki_url, "snippet": snippet}

    # 1. Try infobox first (high confidence)
    infobox_names = extract_from_infobox(wikitext)
    if infobox_names:
        return {
            "architect":    "; ".join(infobox_names),
            "confidence":   "high",
            "wiki_title":   title,
            "wiki_url":     wiki_url,
            "snippet":      snippet,
        }

    # 2. Try article body (medium confidence)
    body_candidate = extract_from_text(plain_text)
    if body_candidate:
        return {
            "architect":    body_candidate,
            "confidence":   "medium",
            "wiki_title":   title,
            "wiki_url":     wiki_url,
            "snippet":      snippet,
        }

    return {**empty, "wiki_title": title, "wiki_url": wiki_url, "snippet": snippet}


def main():
    print("=" * 60)
    print("Find Missing Architects via Wikipedia")
    print("=" * 60)

    rows     = list(csv.DictReader(open(IN_CSV, encoding="utf-8")))
    arch_cols = [c for c in rows[0] if c.startswith("architect_")]

    missing = [r for r in rows
               if not any(r.get(c, "").strip() for c in arch_cols)]
    print(f"Buildings missing architect: {len(missing):,}")

    existing = load_existing_review()
    todo     = [r for r in missing if r["building_id"] not in existing]
    print(f"Already searched           : {len(existing):,}")
    print(f"Remaining to search        : {len(todo):,}")
    print()

    review_rows: list[dict] = list(existing.values())
    searched = 0

    for i, row in enumerate(todo, 1):
        bid  = row["building_id"]
        name = row["name"].strip()
        year = row.get("year", "") or row.get("year_finished", "")

        print(f"[{i:>4}/{len(todo)}]  {name[:55]}", end="  ", flush=True)

        try:
            result = find_architect(name)
            time.sleep(DELAY)
        except Exception as e:
            print(f"ERR: {e}")
            time.sleep(DELAY * 4)
            review_rows.append({
                "building_id": bid, "name": name,
                "floors": row.get("floors", ""), "year": year,
                "architect": "", "confidence": "none",
                "wiki_title": "", "wiki_url": "", "snippet": f"ERROR: {e}",
            })
            searched += 1
            continue

        print(f"[{result['confidence']}]  "
              f"{result['architect'][:45] if result['architect'] else '—'}")

        review_rows.append({
            "building_id": bid,
            "name":        name,
            "floors":      row.get("floors", ""),
            "year":        year,
            **result,
        })
        searched += 1

        if searched % SAVE_EVERY == 0:
            save_review(review_rows)
            print(f"  ── checkpoint: {searched} searched ──")

    save_review(review_rows)

    found = sum(1 for r in review_rows if r.get("architect", "").strip())
    print()
    print("=" * 60)
    print(f"  Searched        : {searched:,}")
    print(f"  Candidate found : {found:,}")
    print(f"  No result       : {len(review_rows) - found:,}")
    print(f"  Review file     : {REVIEW_CSV}")
    print("=" * 60)
    print()
    print("Next step: open missing_architects_review.csv, verify the")
    print("'architect' column, then run apply_found_architects.py.")


if __name__ == "__main__":
    main()
