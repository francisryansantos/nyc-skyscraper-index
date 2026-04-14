#!/usr/bin/env python3
"""
apply_found_architects.py
─────────────────────────
Reads the human-reviewed missing_architects_review.csv and pushes confirmed
architect names back into nyc_skyscraperpage_buildings.csv.

Only rows where the 'architect' column is non-empty are applied.
Names are run through the same split_and_clean() pipeline as clean_architects.py
so they land in the correct architect_1 … architect_5 columns and are
normalised consistently.

Usage:
  1. Run find_missing_architects.py  →  missing_architects_review.csv
  2. Open missing_architects_review.csv, verify / edit the 'architect' column.
     Delete the content of cells you are not confident about.
  3. Run this script to push confirmed names into the main CSV.
"""

import csv, re
from pathlib import Path

IN_CSV      = Path(__file__).parent / "nyc_skyscraperpage_buildings.csv"
REVIEW_CSV  = Path(__file__).parent / "missing_architects_review.csv"
OUT_CSV     = IN_CSV   # overwrite in-place


# ── Minimal name cleaner (mirrors clean_architects.py logic) ──────────────────
# Import from clean_architects if it becomes a module; for now duplicate the
# tiny subset we need so this script has no import dependency.

_LEGAL = re.compile(
    r",?\s+(?:PLLC|LLC|LLP|P\.C\.?|PC|P\.A\.?|AIA|FAIA|ASLA|RA"
    r"|Inc\.?|Corp\.?|Ltd\.?)\s*$",
    re.I,
)

def _strip_legal(name: str) -> str:
    prev = None
    while name != prev:
        prev = name
        name = _LEGAL.sub("", name).strip()
    return name


def clean_name(name: str) -> str:
    """Light normalisation: strip legal suffixes and excess whitespace."""
    name = name.strip().rstrip(".,;:")
    name = re.sub(r"\s{2,}", " ", name)
    name = _strip_legal(name)
    return name or ""


def split_and_clean(architect_field: str) -> list[str]:
    """Split semicolon-separated names and lightly clean each one."""
    if not architect_field.strip():
        return []
    parts = [p.strip() for p in architect_field.split(";") if p.strip()]
    seen: list[str] = []
    for part in parts:
        cleaned = clean_name(part)
        if cleaned and cleaned not in seen:
            seen.append(cleaned)
    return seen


# ── Main ───────────────────────────────────────────────────────────────────────

def main():
    print("=" * 60)
    print("Apply Found Architects → Main CSV")
    print("=" * 60)

    if not REVIEW_CSV.exists():
        print("ERROR: missing_architects_review.csv not found.")
        print("Run find_missing_architects.py first.")
        return

    if not IN_CSV.exists():
        print(f"ERROR: {IN_CSV} not found.")
        return

    # Load review rows that have a confirmed architect (high confidence only)
    updates: dict[str, list[str]] = {}
    skipped_low_confidence = 0
    with open(REVIEW_CSV, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            architect_raw = row.get("architect", "").strip()
            if not architect_raw:
                continue
            if row.get("confidence", "") != "high":
                skipped_low_confidence += 1
                continue
            bid = row["building_id"]
            names = split_and_clean(architect_raw)
            if names:
                updates[bid] = names

    print(f"Review rows with confirmed architect : {len(updates):,}")
    print(f"Skipped (not high confidence)        : {skipped_low_confidence:,}")

    # Load main CSV
    with open(IN_CSV, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
        f.seek(0)
        fieldnames = csv.DictReader(f).fieldnames or []

    print(f"Main CSV buildings                   : {len(rows):,}")

    # Determine existing architect column names
    arch_cols = [c for c in fieldnames if c.startswith("architect_")]
    if not arch_cols:
        # Create architect_1..5 if they don't exist
        arch_cols = [f"architect_{i}" for i in range(1, 6)]

    # Ensure all arch columns are in fieldnames
    for col in arch_cols:
        if col not in fieldnames:
            fieldnames.append(col)

    # Apply updates
    applied = 0
    skipped_has_arch = 0
    skipped_not_found = 0

    bid_index = {r["building_id"]: r for r in rows}

    for bid, names in updates.items():
        row = bid_index.get(bid)
        if row is None:
            skipped_not_found += 1
            continue

        # Skip if building already has architects (safety check)
        existing = [row.get(c, "").strip() for c in arch_cols]
        if any(existing):
            skipped_has_arch += 1
            continue

        # Write names into architect_1..architect_N columns
        for col in arch_cols:
            row[col] = ""
        for i, name in enumerate(names[:len(arch_cols)]):
            row[arch_cols[i]] = name

        applied += 1

    # Write updated CSV
    # Preserve column order: priority columns first
    priority = ["building_id", "name", "address", "status",
                "year", "year_began", "year_finished",
                "floors", "basement_floors",
                "height_roof_ft", "height_spire_ft",
                "height_antenna_ft", "height_top_floor_ft",
                "building_uses", "structural_types"]
    priority += sorted(arch_cols)
    priority += ["developer", "owner", "structural_engineer", "construction_manager"]

    all_keys = list(dict.fromkeys(
        priority + [k for k in fieldnames if k not in priority]
    ))

    with open(OUT_CSV, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=all_keys, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)

    print()
    print("=" * 60)
    print(f"  Applied         : {applied:,}")
    print(f"  Already had arch: {skipped_has_arch:,}  (skipped)")
    print(f"  ID not in CSV   : {skipped_not_found:,}  (skipped)")
    print(f"  Output          : {OUT_CSV}")
    print("=" * 60)


if __name__ == "__main__":
    main()
