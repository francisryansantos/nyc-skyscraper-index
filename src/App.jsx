import { startTransition, useEffect, useMemo, useRef, useState } from "react";
import Papa from "papaparse";
import csvUrl from "./data/nyc_skyscraperpage_buildings.csv?url";

const COLORS = {
  background: "#f4f0e8",
  surface: "#fbf9f4",
  surfaceAlt: "#f0ece4",
  ink: "#1d2328",
  body: "#3e4b54",
  muted: "#68747c",
  faint: "#97a0a5",
  rule: "rgba(29, 35, 40, 0.14)",
  ruleStrong: "rgba(29, 35, 40, 0.24)",
  transitBlue: "#37729a",
  slateBlue: "#5f89a3",
  concrete: "#aebec7",
  residential: "#8fb6d6",
  brick: "#b5643a",
  ochre: "#b48a3b",
  softBlue: "rgba(55, 114, 154, 0.08)",
};

const DECADES = [
  "Pre-1900",
  "1900s",
  "1910s",
  "1920s",
  "1930s",
  "1940s",
  "1950s",
  "1960s",
  "1970s",
  "1980s",
  "1990s",
  "2000s",
  "2010s",
  "2020s",
];

const ERA_FILTERS = ["All", ...DECADES];
const USE_FILTERS = ["All", "Office", "Residential"];
const PAGE_SIZE = 50;
const ARCHITECT_ROW_HEIGHT = 44;
const ARCHITECT_LIST_HEIGHT = 360;
const ARCHITECT_OVERSCAN = 8;

const FLOOR_TIERS = [
  { key: "<15", label: "<15", color: "#aab3bc", matches: (floors) => floors < 15 },
  { key: "15-29", label: "15-29", color: "#c3b29c", matches: (floors) => floors >= 15 && floors < 30 },
  { key: "30-49", label: "30-49", color: "#7ea0b6", matches: (floors) => floors >= 30 && floors < 50 },
  { key: "50+", label: "50+", color: "#2f5f86", matches: (floors) => floors >= 50 },
];

const USE_COLORS = {
  Office: COLORS.transitBlue,
  Residential: COLORS.residential,
  Other: COLORS.concrete,
};

const SORT_OPTIONS = {
  building: (item) => item.name || "",
  architect: (item) => item.architect || "",
  year: (item) => item.year ?? -Infinity,
  floors: (item) => item.floors ?? -Infinity,
  use: (item) => item.primaryUse || "",
};

function normalizeWhitespace(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function canonicalizeArchitect(value) {
  const cleaned = normalizeWhitespace(value);
  if (!cleaned) {
    return "";
  }

  const lower = cleaned.toLowerCase();
  if (["som", "skidmore, owings & merrill", "skidmore owings & merrill"].includes(lower)) {
    return "Skidmore, Owings & Merrill";
  }
  if (lower === "kohn pedersen fox" || lower === "kohn pedersen fox associates pc") {
    return "Kohn Pedersen Fox Associates";
  }
  if (lower === "emery roth & sons") {
    return "Emery Roth & Sons";
  }

  return cleaned;
}

function parseNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function getYear(row) {
  return parseNumber(row.year_finished) ?? parseNumber(row.year);
}

function getDecadeLabel(year) {
  if (!year) {
    return null;
  }
  if (year < 1900) {
    return "Pre-1900";
  }
  if (year < 1910) {
    return "1900s";
  }
  if (year < 1920) {
    return "1910s";
  }
  if (year >= 2020) {
    return "2020s";
  }
  return `${Math.floor(year / 10) * 10}s`;
}

function getPrimaryUse(value) {
  const parts = normalizeWhitespace(value)
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

  if (parts.some((part) => part.includes("office"))) {
    return "Office";
  }
  if (parts.some((part) => part.includes("residential"))) {
    return "Residential";
  }
  return "Other";
}

function formatNumber(value, digits = 0) {
  if (value == null || Number.isNaN(value)) {
    return "—";
  }
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  }).format(value);
}

function sortItems(items, field, dir) {
  const getter = SORT_OPTIONS[field];
  const factor = dir === "asc" ? 1 : -1;
  return [...items].sort((a, b) => {
    const valueA = getter(a);
    const valueB = getter(b);

    if (typeof valueA === "string" || typeof valueB === "string") {
      return String(valueA).localeCompare(String(valueB)) * factor;
    }

    return ((valueA ?? -Infinity) - (valueB ?? -Infinity)) * factor;
  });
}

function App() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedArchitect, setSelectedArchitect] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [eraFilter, setEraFilter] = useState("All");
  const [useFilter, setUseFilter] = useState("All");
  const [sortField, setSortField] = useState("year");
  const [sortDir, setSortDir] = useState("desc");
  const [hoveredDecade, setHoveredDecade] = useState("");
  const [activeSection, setActiveSection] = useState("timeline");
  const [selectedDecade, setSelectedDecade] = useState(DECADES[DECADES.length - 1]);
  const [architectSearch, setArchitectSearch] = useState("");
  const [architectScrollTop, setArchitectScrollTop] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [hoveredFloorSegment, setHoveredFloorSegment] = useState(null);

  const timelineRef = useRef(null);
  const architectsRef = useRef(null);
  const explorerRef = useRef(null);

  useEffect(() => {
    Papa.parse(csvUrl, {
      download: true,
      header: true,
      skipEmptyLines: true,
      complete: (result) => {
        const mapped = result.data
          .map((row) => {
            const year = getYear(row);
            const floors = parseNumber(row.floors);

            return {
              id: row.building_id,
              name: normalizeWhitespace(row.name),
              address: normalizeWhitespace(row.address),
              status: normalizeWhitespace(row.status),
              year,
              floors,
              architect: canonicalizeArchitect(row.architect_1),
              primaryUse: getPrimaryUse(row.building_uses),
              decade: getDecadeLabel(year),
            };
          })
          .filter((row) => row.floors != null && row.floors >= 10);

        setRows(mapped);
        setLoading(false);
      },
      error: (parseError) => {
        setError(parseError.message || "Failed to load CSV.");
        setLoading(false);
      },
    });
  }, []);

  useEffect(() => {
    const sections = [
      { key: "timeline", node: timelineRef.current },
      { key: "architects", node: architectsRef.current },
      { key: "explorer", node: explorerRef.current },
    ].filter((section) => section.node);

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];

        if (visible) {
          const match = sections.find((section) => section.node === visible.target);
          if (match) {
            setActiveSection(match.key);
          }
        }
      },
      { threshold: [0.25, 0.45, 0.65], rootMargin: "-10% 0px -45% 0px" },
    );

    sections.forEach((section) => observer.observe(section.node));
    return () => observer.disconnect();
  }, [loading, error]);

  const indexedData = useMemo(() => {
    const rowsByDecade = new Map(DECADES.map((decade) => [decade, []]));
    const decadeArchitectCounts = new Map(DECADES.map((decade) => [decade, new Map()]));
    const architectGroups = new Map();

    rows.forEach((row) => {
      if (row.decade && row.year != null) {
        rowsByDecade.get(row.decade)?.push(row);
      }

      if (row.architect && row.year != null) {
        const current = architectGroups.get(row.architect) || {
          architect: row.architect,
          count: 0,
          minYear: row.year,
          maxYear: row.year,
          decades: {},
          usesByDecade: {},
        };

        current.count += 1;
        current.minYear = Math.min(current.minYear, row.year);
        current.maxYear = Math.max(current.maxYear, row.year);
        current.decades[row.decade] = (current.decades[row.decade] || 0) + 1;

        if (!current.usesByDecade[row.decade]) {
          current.usesByDecade[row.decade] = {
            Office: 0,
            Residential: 0,
            Other: 0,
          };
        }
        current.usesByDecade[row.decade][row.primaryUse] += 1;
        architectGroups.set(row.architect, current);

        const decadeMap = decadeArchitectCounts.get(row.decade);
        if (decadeMap) {
          decadeMap.set(row.architect, (decadeMap.get(row.architect) || 0) + 1);
        }
      }
    });

    const timeline = DECADES.map((decade) => {
      const items = rowsByDecade.get(decade) || [];
      const total = items.length;
      const uses = {
        Office: 0,
        Residential: 0,
        Other: 0,
      };
      const floorCounts = Object.fromEntries(FLOOR_TIERS.map((tier) => [tier.key, 0]));

      items.forEach((row) => {
        uses[row.primaryUse] += 1;
        FLOOR_TIERS.forEach((tier) => {
          if (row.floors != null && tier.matches(row.floors)) {
            floorCounts[tier.key] += 1;
          }
        });
      });

      return {
        decade,
        total,
        uses,
        floorTiers: FLOOR_TIERS.map((tier) => ({
          ...tier,
          count: floorCounts[tier.key],
        })),
      };
    });

    const architectStatsValue = [...architectGroups.values()].sort((a, b) => b.count - a.count);

    return {
      timelineData: timeline,
      architectStats: architectStatsValue,
      architectStatsByName: new Map(architectStatsValue.map((item) => [item.architect, item])),
      decadeArchitectCounts,
    };
  }, [rows]);

  const { timelineData, architectStats, architectStatsByName, decadeArchitectCounts } = indexedData;

  const timelineMax = 1200;
  const timelineTicks = useMemo(
    () => [0, 0.25, 0.5, 0.75, 1].map((ratio) => Math.round(timelineMax * ratio)),
    [],
  );

  const architectStatsFiltered = useMemo(() => {
    const query = architectSearch.trim().toLowerCase();
    if (!query) {
      return architectStats;
    }
    return architectStats.filter((item) => item.architect.toLowerCase().includes(query));
  }, [architectSearch, architectStats]);

  const maxArchitectCount = useMemo(
    () => Math.max(...architectStatsFiltered.map((item) => item.count), 1),
    [architectStatsFiltered],
  );

  const architectListWindow = useMemo(() => {
    const total = architectStatsFiltered.length;
    const visibleCount = Math.ceil(ARCHITECT_LIST_HEIGHT / ARCHITECT_ROW_HEIGHT);
    const start = Math.max(0, Math.floor(architectScrollTop / ARCHITECT_ROW_HEIGHT) - ARCHITECT_OVERSCAN);
    const end = Math.min(total, start + visibleCount + ARCHITECT_OVERSCAN * 2);

    return {
      topSpacer: start * ARCHITECT_ROW_HEIGHT,
      bottomSpacer: Math.max(0, (total - end) * ARCHITECT_ROW_HEIGHT),
      items: architectStatsFiltered.slice(start, end),
    };
  }, [architectStatsFiltered, architectScrollTop]);

  const decadeArchitectDetail = useMemo(() => {
    const counts = decadeArchitectCounts.get(selectedDecade) || new Map();
    const totalAttributed = [...counts.values()].reduce((sum, count) => sum + count, 0);

    const ranked = [...counts.entries()]
      .map(([architect, count]) => ({
        architect,
        count,
        share: totalAttributed ? count / totalAttributed : 0,
      }))
      .sort((a, b) => b.count - a.count);

    return {
      decade: selectedDecade,
      totalAttributed,
      uniqueArchitects: counts.size,
      ranked,
      maxCount: Math.max(...ranked.map((item) => item.count), 1),
    };
  }, [decadeArchitectCounts, selectedDecade]);

  const selectedArchitectSeries = useMemo(() => {
    const source = selectedArchitect ? architectStatsByName.get(selectedArchitect) : null;

    return {
      bars: source
        ? DECADES.map((decade) => {
            const decadeUses = source.usesByDecade[decade] || {
              Office: 0,
              Residential: 0,
              Other: 0,
            };

            return {
              decade,
              count: source.decades[decade] || 0,
              uses: decadeUses,
            };
          })
        : [],
    };
  }, [selectedArchitect, architectStatsByName]);

  const selectedArchitectTimelineMax = useMemo(() => {
    if (!selectedArchitectSeries.bars.length) {
      return 10;
    }
    const value = Math.max(...selectedArchitectSeries.bars.map((item) => item.count), 1);
    if (value <= 10) {
      return 10;
    }
    const magnitude = 10 ** Math.floor(Math.log10(value));
    return Math.ceil(value / magnitude) * magnitude;
  }, [selectedArchitectSeries]);

  const selectedArchitectTimelineTicks = useMemo(
    () =>
      [0, 0.25, 0.5, 0.75, 1].map((ratio) =>
        Math.round(selectedArchitectTimelineMax * ratio),
      ),
    [selectedArchitectTimelineMax],
  );

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (selectedArchitect && row.architect !== selectedArchitect) {
        return false;
      }
      if (eraFilter !== "All" && row.decade !== eraFilter) {
        return false;
      }
      if (useFilter !== "All" && row.primaryUse !== useFilter) {
        return false;
      }
      if (!query) {
        return true;
      }

      return [row.name, row.address, row.architect, row.status]
        .filter(Boolean)
        .some((value) => value.toLowerCase().includes(query));
    });
  }, [rows, selectedArchitect, eraFilter, useFilter, searchQuery]);

  const sortedRows = useMemo(
    () => sortItems(filteredRows, sortField, sortDir),
    [filteredRows, sortField, sortDir],
  );

  const totalPages = useMemo(
    () => Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE)),
    [sortedRows],
  );

  const pagedRows = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return sortedRows.slice(start, start + PAGE_SIZE);
  }, [sortedRows, currentPage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedArchitect, searchQuery, eraFilter, useFilter]);

  useEffect(() => {
    setArchitectScrollTop(0);
  }, [architectSearch]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  function toggleArchitect(architect) {
    startTransition(() => {
      setSelectedArchitect((current) => (current === architect ? "" : architect));
    });
  }

  function handleSort(field) {
    if (sortField === field) {
      setSortDir((current) => (current === "asc" ? "desc" : "asc"));
      return;
    }
    setSortField(field);
    setSortDir(field === "building" || field === "architect" || field === "use" ? "asc" : "desc");
  }

  function scrollToSection(ref) {
    ref.current?.scrollIntoView({ behavior: "auto", block: "start" });
  }

  const paginationStart = sortedRows.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const paginationEnd = Math.min(currentPage * PAGE_SIZE, sortedRows.length);

  return (
    <>
      <style>{`
        :root {
          --font-sans: Inter, "IBM Plex Sans", "Helvetica Neue", Arial, system-ui, sans-serif;
          color-scheme: light;
          background: ${COLORS.background};
          color: ${COLORS.ink};
        }

        * {
          box-sizing: border-box;
        }

        body {
          margin: 0;
          min-width: 320px;
          background: ${COLORS.background};
          color: ${COLORS.ink};
          font-family: var(--font-sans);
          font-size: 16px;
          line-height: 1.45;
        }

        button,
        input {
          font: inherit;
        }

        button {
          background: none;
          border: 0;
          color: inherit;
          padding: 0;
        }

        a {
          color: inherit;
          text-decoration: none;
        }

        .app-shell {
          min-height: 100vh;
          background:
            linear-gradient(180deg, rgba(55, 114, 154, 0.04), transparent 22%),
            ${COLORS.background};
        }

        .container {
          width: min(980px, calc(100vw - 40px));
          margin: 0 auto;
          padding: 24px 0 48px;
        }

        .masthead {
          display: grid;
          grid-template-columns: 1fr;
          gap: 18px;
          align-items: start;
          padding-bottom: 24px;
          border-bottom: 1px solid ${COLORS.ruleStrong};
        }

        .legend-item,
        .tick-label,
        .decade-label,
        .use-label,
        .count-label,
        .search-input,
        .sortable,
        .table-cell-mono,
        .banner,
        .segmented-control button,
        .filter-chip,
        .footer,
        .pagination-button,
        .pagination-meta,
        .architect-name,
        .architect-count,
        .timeline-total,
        .small-caps,
        .table-head,
        .table-header,
        .registry-meta {
          font-family: var(--font-sans);
        }

        .site-title {
          margin: 0;
          font-size: clamp(3rem, 6vw, 5.8rem);
          line-height: 0.92;
          letter-spacing: -0.05em;
          font-weight: 800;
          color: ${COLORS.ink};
        }

        .site-title .accent {
          color: ${COLORS.transitBlue};
        }

        .masthead-dek {
          margin-top: 14px;
          max-width: 720px;
          font-size: 18px;
          line-height: 1.5;
          color: ${COLORS.body};
        }

        .nav {
          display: flex;
          flex-wrap: wrap;
          gap: 14px;
          justify-content: flex-start;
          align-items: center;
        }

        .nav-link {
          font-size: 12px;
          font-weight: 700;
          color: ${COLORS.muted};
          text-transform: uppercase;
          letter-spacing: 0.12em;
          border-bottom: 1px solid transparent;
          padding-bottom: 6px;
          cursor: pointer;
          transition: color 80ms ease, border-color 80ms ease;
        }

        .nav-link:hover,
        .nav-link.active {
          color: ${COLORS.transitBlue};
          border-color: ${COLORS.transitBlue};
        }

        .section {
          padding: 36px 0;
        }

        .section-header {
          display: grid;
          grid-template-columns: 1fr;
          gap: 14px;
          margin-bottom: 24px;
          align-items: start;
        }

        .section-title {
          margin: 0;
          font-size: clamp(2rem, 3vw, 3.4rem);
          line-height: 0.98;
          letter-spacing: -0.04em;
          font-weight: 780;
          color: ${COLORS.ink};
        }

        .story-rule {
          height: 1px;
          background: ${COLORS.rule};
          margin-top: 20px;
        }

        .editorial-figure {
          padding: 18px 0 0;
          border-top: 1px solid ${COLORS.rule};
        }

        .figure-title {
          margin: 0 0 10px;
          font-size: 28px;
          line-height: 1.02;
          letter-spacing: -0.03em;
          font-weight: 720;
        }

        .graphic-wrap {
          padding: 18px 18px 14px;
          border-top: 3px solid ${COLORS.ink};
          border-bottom: 1px solid ${COLORS.rule};
          background: rgba(255, 255, 255, 0.28);
        }

        .editorial-grid {
          display: grid;
          grid-template-columns: 1fr;
          gap: 28px;
          align-items: start;
        }

        .substory {
          padding-top: 16px;
          border-top: 1px solid ${COLORS.rule};
        }

        .substory-title {
          margin: 0 0 8px;
          font-size: 22px;
          line-height: 1.08;
          letter-spacing: -0.03em;
          font-weight: 700;
          color: ${COLORS.ink};
        }

        .legend {
          display: flex;
          flex-wrap: wrap;
          gap: 14px;
          margin-bottom: 16px;
        }

        .legend-item {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-size: 11px;
          font-weight: 700;
          color: ${COLORS.muted};
          text-transform: uppercase;
          letter-spacing: 0.08em;
        }

        .legend-swatch {
          width: 9px;
          height: 9px;
        }

        .chart-with-axis {
          display: grid;
          grid-template-columns: 52px 1fr;
          gap: 10px;
          align-items: stretch;
        }

        .y-axis {
          position: relative;
          height: 420px;
        }

        .tick-label {
          position: absolute;
          left: 0;
          transform: translateY(50%);
          font-size: 11px;
          font-weight: 600;
          color: ${COLORS.faint};
        }

        .tick-label.top-tick {
          transform: translateY(0);
        }

        .chart-area,
        .line-chart {
          position: relative;
          height: 420px;
          overflow: visible;
          background:
            linear-gradient(to top, transparent 24.75%, rgba(29,35,40,0.08) 25%, transparent 25.25%),
            linear-gradient(to top, transparent 49.75%, rgba(29,35,40,0.08) 50%, transparent 50.25%),
            linear-gradient(to top, transparent 74.75%, rgba(29,35,40,0.08) 75%, transparent 75.25%);
        }

        .chart-area {
          display: flex;
          align-items: stretch;
          gap: 12px;
          padding: 4px 8px 8px;
          border-left: 1px solid ${COLORS.ruleStrong};
          border-bottom: 1px solid ${COLORS.ruleStrong};
        }

        .line-chart {
          padding: 8px 10px 36px;
          border-left: 1px solid ${COLORS.ruleStrong};
          border-bottom: 1px solid ${COLORS.ruleStrong};
        }

        .line-plot {
          position: absolute;
          top: 8px;
          right: 10px;
          bottom: 36px;
          left: 10px;
        }

        .line-chart svg {
          width: 100%;
          height: 100%;
          overflow: visible;
        }

        .line-tooltip {
          position: absolute;
          top: 0;
          left: 10px;
          font-size: 12px;
          font-weight: 700;
          color: ${COLORS.transitBlue};
          letter-spacing: 0.02em;
        }

        .line-dot {
          position: absolute;
          width: 7px;
          height: 7px;
          margin-left: -3.5px;
          margin-top: -3.5px;
          border-radius: 999px;
          cursor: pointer;
          transition: transform 160ms ease, background 160ms ease;
          background: ${COLORS.transitBlue};
          border: 2px solid ${COLORS.surface};
          box-shadow: 0 0 0 1px ${COLORS.transitBlue};
        }

        .line-dot:hover {
          transform: scale(1.1);
          background: ${COLORS.brick};
        }

        .line-axis-label {
          position: absolute;
          bottom: 0;
          transform: translateX(-50%);
          font-size: 10px;
          font-weight: 700;
          color: ${COLORS.faint};
          letter-spacing: 0.04em;
          text-transform: uppercase;
        }

        .timeline-column,
        .distribution-column {
          flex: 1;
          min-width: 0;
          height: 100%;
          display: flex;
          flex-direction: column;
          justify-content: flex-end;
          align-items: center;
          gap: 10px;
          position: relative;
        }

        .timeline-stack {
          width: 100%;
          max-width: 64px;
          height: calc(100% - 34px);
          display: flex;
          flex-direction: column;
          justify-content: flex-end;
          gap: 1px;
        }

        .timeline-segment {
          width: 100%;
          min-height: 0;
          transition: filter 80ms ease, opacity 80ms ease;
        }

        .timeline-stack:hover .timeline-segment {
          filter: brightness(1.06);
        }

        .timeline-total {
          position: absolute;
          top: -4px;
          font-size: 12px;
          font-weight: 700;
          color: ${COLORS.ink};
        }

        .decade-label {
          position: static;
          width: auto;
          text-align: center;
          font-size: 10px;
          font-weight: 700;
          color: ${COLORS.faint};
          letter-spacing: 0.04em;
          text-transform: uppercase;
          white-space: nowrap;
        }

        .distribution-figure {
          margin-top: 28px;
          padding-top: 16px;
          border-top: 1px solid ${COLORS.rule};
        }

        .distribution-axis {
          display: grid;
          grid-template-columns: 88px 1fr 52px;
          align-items: end;
          gap: 12px;
          margin-bottom: 10px;
        }

        .distribution-axis-spacer {
          height: 1px;
        }

        .distribution-axis-track {
          position: relative;
          height: 18px;
          border-top: 1px solid ${COLORS.ruleStrong};
        }

        .distribution-axis-tick {
          position: absolute;
          top: -2px;
          transform: translateX(-50%);
          font-size: 10px;
          font-weight: 700;
          color: ${COLORS.faint};
          letter-spacing: 0.04em;
          text-transform: uppercase;
        }

        .distribution-axis-tick::before {
          content: "";
          position: absolute;
          top: -6px;
          left: 50%;
          width: 1px;
          height: 6px;
          background: ${COLORS.ruleStrong};
          transform: translateX(-50%);
        }

        .distribution-list {
          display: grid;
          gap: 10px;
        }

        .distribution-row {
          display: grid;
          grid-template-columns: 88px 1fr 52px;
          gap: 12px;
          align-items: center;
        }

        .use-label,
        .count-label {
          font-size: 12px;
          font-weight: 700;
          color: ${COLORS.muted};
          text-transform: uppercase;
          letter-spacing: 0.06em;
        }

        .composition-bar,
        .architect-track,
        .mini-track {
          height: 16px;
          border: 1px solid ${COLORS.rule};
          background: rgba(255, 255, 255, 0.44);
          display: flex;
          overflow: visible;
        }

        .composition-fill {
          height: 100%;
          position: relative;
          cursor: pointer;
          min-width: 2px;
        }

        .stack-tooltip {
          position: absolute;
          top: -24px;
          left: 50%;
          transform: translateX(-50%);
          padding: 2px 6px;
          white-space: nowrap;
          font-size: 10px;
          font-weight: 700;
          color: ${COLORS.surface};
          background: ${COLORS.ink};
          z-index: 3;
        }

        .section-split {
          display: grid;
          grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.05fr);
          gap: 28px;
          align-items: start;
        }

        .output-panel {
          min-width: 0;
        }

        .output-body {
          margin-top: 58px;
        }

        .output-panel .chart-with-axis {
          grid-template-columns: 42px minmax(0, 1fr);
          gap: 8px;
        }

        .output-panel .chart-area {
          gap: 8px;
          align-items: flex-end;
          padding-top: 4px;
          padding-left: 6px;
          padding-right: 6px;
          padding-bottom: 24px;
        }

        .output-panel .timeline-stack {
          height: 100%;
          max-width: 50px;
        }

        .output-panel .distribution-column {
          justify-content: flex-end;
          gap: 0;
        }

        .output-panel .decade-label {
          position: absolute;
          bottom: -18px;
          left: 50%;
          transform: translateX(-50%);
          font-size: 9px;
          line-height: 1.05;
          letter-spacing: 0.02em;
          width: max-content;
          text-align: center;
        }

        .output-panel .distribution-column:first-child .decade-label {
          left: 0;
          transform: none;
        }

        .output-panel .distribution-column:last-child .decade-label {
          left: auto;
          right: 0;
          transform: none;
        }

        .panel-note {
          margin: 0 0 14px;
          font-size: 15px;
          line-height: 1.5;
          color: ${COLORS.body};
        }

        .architect-tools,
        .registry-tools {
          display: grid;
          gap: 14px;
          margin-bottom: 18px;
        }

        .search-input {
          width: 100%;
          padding: 12px 0;
          background: transparent;
          border: 0;
          border-bottom: 1px solid ${COLORS.ruleStrong};
          color: ${COLORS.ink};
          font-size: 15px;
          letter-spacing: 0.01em;
        }

        .search-input:focus {
          outline: none;
          border-color: ${COLORS.transitBlue};
        }

        .search-input::placeholder {
          color: ${COLORS.faint};
        }

        .bar-list {
          display: grid;
          gap: 10px;
          max-height: 360px;
          overflow-y: auto;
          padding-right: 6px;
          align-content: start;
        }

        .architect-spacer {
          height: 0;
        }

        .architect-row {
          display: grid;
          grid-template-columns: 200px 1fr 52px;
          gap: 12px;
          align-items: center;
          padding-bottom: 8px;
          border-bottom: 1px solid ${COLORS.rule};
        }

        .architect-row.dim {
          opacity: 0.24;
        }

        .architect-name {
          font-size: 12px;
          font-weight: 700;
          color: ${COLORS.body};
          cursor: pointer;
          line-height: 1.35;
        }

        .architect-row.selected .architect-name,
        .architect-name:hover {
          color: ${COLORS.transitBlue};
        }

        .architect-track {
          cursor: pointer;
        }

        .architect-fill,
        .decade-ranking-fill {
          height: 100%;
          background: ${COLORS.transitBlue};
          opacity: 0.62;
          transition: width 80ms ease, opacity 80ms ease;
        }

        .architect-row.selected .architect-fill,
        .decade-ranking-item.selected .decade-ranking-fill {
          opacity: 1;
        }

        .architect-count,
        .decade-ranking-value {
          font-size: 10px;
          font-weight: 700;
          color: ${COLORS.muted};
          letter-spacing: 0.06em;
          text-transform: uppercase;
          text-align: right;
        }

        .empty-chart {
          display: grid;
          place-items: center;
          min-height: 420px;
          color: ${COLORS.faint};
          font-size: 12px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          border-top: 1px solid ${COLORS.rule};
          border-bottom: 1px solid ${COLORS.rule};
          background: rgba(255, 255, 255, 0.18);
        }

        .segmented-control,
        .chip-row {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }

        .segmented-control button,
        .filter-chip {
          border: 1px solid ${COLORS.rule};
          background: rgba(255, 255, 255, 0.42);
          color: ${COLORS.muted};
          cursor: pointer;
          font-size: 11px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          padding: 8px 10px;
          transition: color 80ms ease, border-color 80ms ease, background 80ms ease;
        }

        .segmented-control button:hover,
        .filter-chip:hover {
          border-color: ${COLORS.ruleStrong};
          color: ${COLORS.ink};
        }

        .segmented-control button.active,
        .filter-chip.active {
          border-color: ${COLORS.secondary};
          background: rgba(180, 138, 59, 0.08);
          color: ${COLORS.secondary};
        }

        .mini-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 12px;
          margin-bottom: 18px;
        }

        .mini-stat {
          padding: 12px 0;
          border-top: 1px solid ${COLORS.rule};
        }

        .mini-stat-label {
          font-size: 10px;
          font-weight: 800;
          color: ${COLORS.faint};
          text-transform: uppercase;
          letter-spacing: 0.08em;
          margin-bottom: 6px;
        }

        .mini-stat-value {
          font-size: 28px;
          line-height: 1;
          font-weight: 760;
          color: ${COLORS.ink};
        }

        .decade-rankings {
          display: grid;
          gap: 10px;
        }

        .decade-ranking-item {
          display: grid;
          grid-template-columns: 200px 1fr 52px;
          gap: 12px;
          align-items: center;
          padding-bottom: 8px;
          border-bottom: 1px solid ${COLORS.rule};
        }

        .decade-ranking-item.dim {
          opacity: 0.24;
        }

        .decade-ranking-name {
          font-size: 12px;
          font-weight: 700;
          color: ${COLORS.body};
          line-height: 1.35;
          cursor: pointer;
        }

        .decade-ranking-name:hover,
        .decade-ranking-item.selected .decade-ranking-name {
          color: ${COLORS.transitBlue};
        }

        .decade-ranking-track {
          height: 14px;
          border: 1px solid ${COLORS.rule};
          background: rgba(255, 255, 255, 0.44);
          overflow: hidden;
          cursor: pointer;
        }

        .decade-table {
          border-top: 1px solid ${COLORS.ruleStrong};
        }

        .decade-table-head,
        .decade-table-row {
          display: grid;
          grid-template-columns: 80px 1.15fr 64px 80px 1fr;
          gap: 12px;
          align-items: start;
        }

        .decade-table-head {
          padding: 10px 0;
          border-bottom: 1px solid ${COLORS.rule};
          font-size: 10px;
          font-weight: 800;
          color: ${COLORS.faint};
          text-transform: uppercase;
          letter-spacing: 0.1em;
        }

        .decade-table-row {
          padding: 12px 0;
          border-bottom: 1px solid ${COLORS.rule};
        }

        .decade-table-decade,
        .decade-table-value,
        .decade-table-share {
          font-size: 11px;
          font-weight: 700;
          color: ${COLORS.muted};
        }

        .decade-table-name {
          font-size: 12px;
          font-weight: 700;
          color: ${COLORS.body};
          cursor: pointer;
          line-height: 1.35;
        }

        .decade-table-name:hover,
        .decade-table-name.selected {
          color: ${COLORS.transitBlue};
        }

        .registry-shell {
          border-top: 1px solid ${COLORS.ruleStrong};
          padding-top: 18px;
        }

        .registry-meta {
          font-size: 11px;
          font-weight: 800;
          color: ${COLORS.faint};
          text-transform: uppercase;
          letter-spacing: 0.1em;
        }

        .banner {
          display: flex;
          gap: 8px;
          align-items: center;
          color: ${COLORS.muted};
          font-size: 11px;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          margin-bottom: 14px;
        }

        .banner strong,
        .banner button {
          color: ${COLORS.transitBlue};
        }

        .table-wrap {
          overflow-x: auto;
          border-top: 1px solid ${COLORS.ruleStrong};
        }

        table {
          width: 100%;
          min-width: 760px;
          border-collapse: collapse;
        }

        thead tr {
          background: transparent;
        }

        th,
        td {
          padding: 12px 10px;
          border-bottom: 1px solid ${COLORS.rule};
          text-align: left;
          vertical-align: top;
        }

        th {
          font-size: 10px;
          font-weight: 800;
          color: ${COLORS.faint};
          text-transform: uppercase;
          letter-spacing: 0.12em;
        }

        .sortable {
          cursor: pointer;
          text-transform: inherit;
          letter-spacing: inherit;
          font-size: inherit;
        }

        tbody tr:hover {
          background: rgba(55, 114, 154, 0.04);
        }

        .building-cell {
          font-size: 14px;
          font-weight: 700;
          color: ${COLORS.ink};
        }

        .sub-address {
          margin-top: 4px;
          font-size: 13px;
          color: ${COLORS.muted};
        }

        .table-cell-mono {
          font-size: 12px;
          font-weight: 600;
          color: ${COLORS.body};
        }

        .architect-link {
          color: ${COLORS.body};
          cursor: pointer;
        }

        .architect-link:hover {
          color: ${COLORS.transitBlue};
        }

        .use-tag {
          display: inline-flex;
          align-items: center;
          padding: 4px 7px;
          font-size: 11px;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          border: 1px solid rgba(29, 35, 40, 0.08);
        }

        .table-footer,
        .footer {
          display: flex;
          justify-content: space-between;
          gap: 12px;
          flex-wrap: wrap;
        }

        .table-footer {
          margin-top: 16px;
          padding-top: 12px;
          border-top: 1px solid ${COLORS.rule};
        }

        .pagination {
          display: flex;
          gap: 8px;
          align-items: center;
          flex-wrap: wrap;
        }

        .pagination-button {
          padding: 7px 9px;
          border: 1px solid ${COLORS.rule};
          color: ${COLORS.muted};
          font-size: 10px;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          cursor: pointer;
        }

        .pagination-button:hover:not(:disabled) {
          color: ${COLORS.ink};
          border-color: ${COLORS.ruleStrong};
        }

        .pagination-button.active {
          color: ${COLORS.secondary};
          border-color: ${COLORS.secondary};
          background: rgba(180, 138, 59, 0.08);
        }

        .pagination-button:disabled {
          opacity: 0.35;
          cursor: default;
        }

        .pagination-meta,
        .footer {
          font-size: 11px;
          font-weight: 700;
          color: ${COLORS.faint};
          text-transform: uppercase;
          letter-spacing: 0.08em;
        }

        .footer {
          border-top: 1px solid ${COLORS.ruleStrong};
          padding-top: 16px;
          margin-top: 36px;
        }

        .footer a {
          border-bottom: 1px solid transparent;
        }

        .footer a:hover {
          color: ${COLORS.body};
          border-color: ${COLORS.ruleStrong};
        }

        .status-panel {
          min-height: 60vh;
          display: grid;
          place-items: center;
          text-align: center;
          color: ${COLORS.faint};
          font-size: 12px;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.1em;
        }

        @media (max-width: 1100px) {
          .section-split {
            grid-template-columns: 1fr;
          }

          .nav {
            justify-content: flex-start;
          }
        }

        @media (max-width: 820px) {
          .container {
            width: min(100vw - 20px, 1360px);
            padding-top: 18px;
          }

          .editorial-grid,
          .section-split {
            gap: 22px;
          }

          .architect-row,
          .decade-ranking-item {
            grid-template-columns: 1fr;
          }

          .distribution-axis,
          .distribution-row {
            grid-template-columns: 1fr;
          }

          .distribution-axis,
          .distribution-row {
            grid-template-columns: 1fr;
          }

          .mini-grid {
            grid-template-columns: 1fr;
          }

          .table-footer,
          .footer {
            flex-direction: column;
            align-items: flex-start;
          }
        }

        @media (max-width: 560px) {
          .chart-with-axis {
            grid-template-columns: 36px 1fr;
          }

          .site-title {
            font-size: 2.6rem;
          }

          .masthead-dek {
            font-size: 16px;
          }
        }
      `}</style>

      <div className="app-shell">
        <div className="container">
          <header className="masthead">
            <div>
              <h1 className="site-title">
                NYC <span className="accent">Skyscrapers</span> Index
              </h1>
              <div className="masthead-dek">
    
              </div>
            </div>

            <nav className="nav">
              <button
                className={`nav-link ${activeSection === "timeline" ? "active" : ""}`}
                onClick={() => scrollToSection(timelineRef)}
              >
                How the Skyline Grew
              </button>
              <button
                className={`nav-link ${activeSection === "architects" ? "active" : ""}`}
                onClick={() => scrollToSection(architectsRef)}
              >
                Who Shaped It
              </button>
              <button
                className={`nav-link ${activeSection === "explorer" ? "active" : ""}`}
                onClick={() => scrollToSection(explorerRef)}
              >
                Building Index
              </button>
            </nav>
          </header>

          {loading ? (
            <div className="status-panel">Loading skyline registry</div>
          ) : error ? (
            <div className="status-panel">{error}</div>
          ) : (
            <>
              <section className="section" ref={timelineRef}>
                <div className="section-header">
                  <div>
                    <h2 className="section-title">How the Skyline Grew</h2>
                  </div>
                </div>

                <div className="editorial-figure">
                  <h3 className="figure-title">Buildings Completed Each Decade</h3>

                  <div className="graphic-wrap">
                    <div className="legend">
                      {Object.entries(USE_COLORS).map(([key, color]) => (
                        <div key={key} className="legend-item">
                          <span className="legend-swatch" style={{ background: color }} />
                          <span>{key === "Other" ? "Mixed-Use/Other" : key}</span>
                        </div>
                      ))}
                    </div>

                    <div className="chart-with-axis">
                      <div className="y-axis">
                        {timelineTicks.map((tick) => (
                          <div
                            key={tick}
                            className="tick-label"
                            style={{ bottom: `${(tick / timelineMax) * 100}%` }}
                          >
                            {tick}
                          </div>
                        ))}
                      </div>

                      <div className="chart-area">
                        {timelineData.map((bucket) => (
                          <div
                            key={bucket.decade}
                            className="timeline-column"
                            onMouseEnter={() => setHoveredDecade(bucket.decade)}
                            onMouseLeave={() => setHoveredDecade("")}
                          >
                            {hoveredDecade === bucket.decade && bucket.total > 0 ? (
                              <div className="timeline-total">{bucket.total}</div>
                            ) : null}

                            <div className="timeline-stack">
                              {["Other", "Residential", "Office"].map((key) => (
                                <div
                                  key={key}
                                  className="timeline-segment"
                                  style={{
                                    height: `${(bucket.uses[key] / timelineMax) * 100}%`,
                                    background: USE_COLORS[key],
                                    opacity: bucket.total ? 1 : 0.24,
                                  }}
                                />
                              ))}
                            </div>

                            <div className="decade-label">{bucket.decade}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="distribution-figure">
                  <h3 className="substory-title">Floor Distribution by Decade</h3>

                  <div className="graphic-wrap">
                    <div className="legend">
                      {FLOOR_TIERS.map((tier) => (
                        <div key={tier.key} className="legend-item">
                          <span className="legend-swatch" style={{ background: tier.color }} />
                          <span>{tier.label}</span>
                        </div>
                      ))}
                    </div>

                    <div className="distribution-axis">
                      <div className="distribution-axis-spacer" />
                      <div className="distribution-axis-track">
                        {[0, 25, 50, 75, 100].map((tick) => (
                          <div
                            key={tick}
                            className="distribution-axis-tick"
                            style={{ left: `${tick}%` }}
                          >
                            {tick}%
                          </div>
                        ))}
                      </div>
                      <div className="distribution-axis-spacer" />
                    </div>

                    <div className="distribution-list">
                      {timelineData.map((bucket) => {
                        const total = bucket.total || 1;
                        return (
                          <div key={bucket.decade} className="distribution-row">
                            <div className="use-label">{bucket.decade}</div>
                            <div className="composition-bar">
                              {bucket.floorTiers.map((tier) => (
                                <div
                                  key={tier.key}
                                  className="composition-fill"
                                  style={{
                                    width: `${(tier.count / total) * 100}%`,
                                    background: tier.color,
                                    opacity: bucket.total ? 1 : 0.22,
                                  }}
                                  title={`${bucket.decade} · ${tier.label}: ${tier.count} buildings (${formatNumber((tier.count / total) * 100, 1)}%)`}
                                  onMouseEnter={() =>
                                    setHoveredFloorSegment({
                                      decade: bucket.decade,
                                      tier: tier.label,
                                      count: tier.count,
                                    })
                                  }
                                  onMouseLeave={() => setHoveredFloorSegment(null)}
                                >
                                  {hoveredFloorSegment &&
                                  hoveredFloorSegment.decade === bucket.decade &&
                                  hoveredFloorSegment.tier === tier.label ? (
                                    <div className="stack-tooltip">
                                      {tier.label}: {tier.count}
                                    </div>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                            <div className="count-label">{bucket.total}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>

              <section className="section" ref={architectsRef}>
                <div className="section-header">
                  <div>
                    <h2 className="section-title">Who Shaped It</h2>
                  </div>
                </div>

                <div className="section-split" style={{ marginBottom: 30 }}>
                  <div className="substory">
                    <h3 className="substory-title">List of Architects</h3>

                    <div className="architect-tools">
                      <input
                        className="search-input"
                        type="text"
                        placeholder="Search architects"
                        value={architectSearch}
                        onChange={(event) => setArchitectSearch(event.target.value)}
                      />
                      <div className="panel-note">
                        {formatNumber(architectStatsFiltered.length)} architects shown with number of buildings designed.
                      </div>
                    </div>

                    <div
                      className="bar-list"
                      onScroll={(event) => {
                        setArchitectScrollTop(event.currentTarget.scrollTop);
                      }}
                    >
                      <div className="architect-spacer" style={{ height: architectListWindow.topSpacer }} />
                      {architectListWindow.items.map((item) => {
                        const selected = selectedArchitect === item.architect;
                        const dimmed = Boolean(selectedArchitect) && !selected;
                        return (
                          <div
                            key={item.architect}
                            className={`architect-row ${selected ? "selected" : ""} ${dimmed ? "dim" : ""}`}
                          >
                            <div className="architect-name" onClick={() => toggleArchitect(item.architect)}>
                              {item.architect}
                            </div>
                            <div className="architect-track" onClick={() => toggleArchitect(item.architect)}>
                              <div
                                className="architect-fill"
                                style={{ width: `${(item.count / maxArchitectCount) * 100}%` }}
                              />
                            </div>
                            <div className="architect-count">{item.count}</div>
                          </div>
                        );
                      })}
                      <div className="architect-spacer" style={{ height: architectListWindow.bottomSpacer }} />
                    </div>
                  </div>

                  <div className="substory output-panel">
                    <h3 className="substory-title">Output</h3>

                    <div className="output-body">
                      {selectedArchitect ? (
                        <>
                        <div className="legend">
                          {Object.entries(USE_COLORS).map(([key, color]) => (
                            <div key={key} className="legend-item">
                              <span className="legend-swatch" style={{ background: color }} />
                              <span>{key === "Other" ? "Mixed-Use/Other" : key}</span>
                            </div>
                          ))}
                        </div>

                        <div className="chart-with-axis">
                          <div className="y-axis">
                            {selectedArchitectTimelineTicks.map((tick) => (
                              <div
                                key={tick}
                                className="tick-label"
                                style={{ bottom: `${(tick / selectedArchitectTimelineMax) * 100}%` }}
                              >
                                {tick}
                              </div>
                            ))}
                          </div>

                          <div className="chart-area">
                            {selectedArchitectSeries.bars.map((bucket) => (
                              <div key={bucket.decade} className="distribution-column">
                                <div className="timeline-stack">
                                  {["Other", "Residential", "Office"].map((key) => (
                                    <div
                                      key={key}
                                      className="timeline-segment"
                                      style={{
                                        height: `${((bucket.uses?.[key] || 0) / selectedArchitectTimelineMax) * 100}%`,
                                        background: USE_COLORS[key],
                                        opacity: bucket.count ? 1 : 0.24,
                                      }}
                                    />
                                  ))}
                                </div>
                                <div className="timeline-total" style={{ opacity: bucket.count ? 1 : 0 }}>
                                  {bucket.count}
                                </div>
                                <div className="decade-label">
                                  {bucket.decade === "Pre-1900" ? (
                                    <>
                                      Pre-
                                      <br />
                                      1900
                                    </>
                                  ) : (
                                    bucket.decade
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                        </>
                      ) : (
                        <div className="empty-chart">
                          Select an architect from the list
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="substory">
                  <h3 className="substory-title">Most Active Architects in a Chosen Decade</h3>

                  <div className="segmented-control" style={{ marginBottom: 18 }}>
                    {DECADES.map((decade) => (
                      <button
                        key={decade}
                        className={selectedDecade === decade ? "active" : ""}
                        onClick={() =>
                          startTransition(() => {
                            setSelectedDecade(decade);
                          })
                        }
                      >
                        {decade}
                      </button>
                    ))}
                  </div>

                  <div className="mini-grid">
                    <div className="mini-stat">
                      <div className="mini-stat-label">Unique architects</div>
                      <div className="mini-stat-value">{formatNumber(decadeArchitectDetail.uniqueArchitects)}</div>
                    </div>
                  </div>

                  <div className="decade-rankings">
                    {decadeArchitectDetail.ranked.length ? (
                      decadeArchitectDetail.ranked.slice(0, 12).map((item) => {
                        const selected = selectedArchitect === item.architect;
                        const dimmed = Boolean(selectedArchitect) && !selected;
                        return (
                          <div
                            key={`${decadeArchitectDetail.decade}-${item.architect}`}
                            className={`decade-ranking-item ${selected ? "selected" : ""} ${dimmed ? "dim" : ""}`}
                          >
                            <div className="decade-ranking-name" onClick={() => toggleArchitect(item.architect)}>
                              {item.architect}
                            </div>
                            <div className="decade-ranking-track" onClick={() => toggleArchitect(item.architect)}>
                              <div
                                className="decade-ranking-fill"
                                style={{ width: `${(item.count / decadeArchitectDetail.maxCount) * 100}%` }}
                              />
                            </div>
                            <div className="decade-ranking-value">{item.count}</div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="empty-chart">No architect data for this decade</div>
                    )}
                  </div>
                </div>
              </section>

              <section className="section" ref={explorerRef}>
                <div className="section-header">
                  <div>
                    <h2 className="section-title">Building Index</h2>
                  </div>
                </div>

                <div className="registry-shell">
                  <div className="registry-tools">
                    <div className="registry-meta">Skyscraper Registry / Search + Filter</div>
                    <input
                      className="search-input"
                      type="text"
                      placeholder="Search buildings, addresses, architects"
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                    />

                    <div className="chip-row">
                      {ERA_FILTERS.map((option) => (
                        <button
                          key={option}
                          className={`filter-chip ${eraFilter === option ? "active" : ""}`}
                          onClick={() => setEraFilter(option)}
                        >
                          {option}
                        </button>
                      ))}
                    </div>

                    <div className="chip-row">
                      {USE_FILTERS.map((option) => (
                        <button
                          key={option}
                          className={`filter-chip ${useFilter === option ? "active" : ""}`}
                          onClick={() => setUseFilter(option)}
                        >
                          {option}
                        </button>
                      ))}
                    </div>
                  </div>

                  {selectedArchitect ? (
                    <div className="banner">
                      filtered:
                      <strong>{selectedArchitect}</strong>
                      <button onClick={() => setSelectedArchitect("")}>clear</button>
                    </div>
                  ) : null}

                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>
                            <button className="sortable" onClick={() => handleSort("building")}>
                              Building {sortField === "building" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                            </button>
                          </th>
                          <th>
                            <button className="sortable" onClick={() => handleSort("architect")}>
                              Architect {sortField === "architect" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                            </button>
                          </th>
                          <th>
                            <button className="sortable" onClick={() => handleSort("year")}>
                              Year {sortField === "year" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                            </button>
                          </th>
                          <th>
                            <button className="sortable" onClick={() => handleSort("floors")}>
                              Floors {sortField === "floors" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                            </button>
                          </th>
                          <th>
                            <button className="sortable" onClick={() => handleSort("use")}>
                              Use {sortField === "use" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                            </button>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagedRows.map((row) => (
                          <tr key={row.id}>
                            <td>
                              <div className="building-cell">{row.name || "—"}</div>
                              <div className="sub-address">{row.address || "—"}</div>
                            </td>
                            <td className="table-cell-mono">
                              {row.architect ? (
                                <span className="architect-link" onClick={() => toggleArchitect(row.architect)}>
                                  {row.architect}
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="table-cell-mono">{row.year ?? "—"}</td>
                            <td className="table-cell-mono">{row.floors ?? "—"}</td>
                            <td>
                              <span
                                className="use-tag"
                                style={{
                                  color: USE_COLORS[row.primaryUse],
                                  background: `${USE_COLORS[row.primaryUse]}1F`,
                                }}
                              >
                                {row.primaryUse}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="table-footer">
                    <div className="pagination-meta">
                      showing {paginationStart}-{paginationEnd} of {sortedRows.length} buildings
                    </div>

                    <div className="pagination">
                      <button
                        className="pagination-button"
                        onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                        disabled={currentPage === 1}
                      >
                        Prev
                      </button>
                      {Array.from({ length: Math.min(totalPages, 5) }, (_, index) => {
                        let pageNumber = index + 1;
                        if (totalPages > 5 && currentPage > 3) {
                          pageNumber = Math.min(totalPages - 4 + index, currentPage - 2 + index);
                        }
                        if (pageNumber > totalPages) {
                          pageNumber = totalPages - (4 - index);
                        }
                        return pageNumber;
                      }).map((pageNumber) => (
                        <button
                          key={pageNumber}
                          className={`pagination-button ${pageNumber === currentPage ? "active" : ""}`}
                          onClick={() => setCurrentPage(pageNumber)}
                        >
                          {pageNumber}
                        </button>
                      ))}
                      <button
                        className="pagination-button"
                        onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
                        disabled={currentPage === totalPages}
                      >
                        Next
                      </button>
                      <div className="pagination-meta">
                        page {currentPage} / {totalPages}
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              <footer className="footer">
                <div>
                  source:{" "}
                  <a href="https://skyscraperpage.com/" target="_blank" rel="noreferrer">
                    skyscraperpage
                  </a>
                </div>
                <div>
                  built by{" "}
                  <a href="https://frsantos.com/" target="_blank" rel="noreferrer">
                    Ryan Santos
                  </a>
                </div>
              </footer>
            </>
          )}
        </div>
      </div>
    </>
  );
}

export default App;
