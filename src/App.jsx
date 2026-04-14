import { useEffect, useMemo, useRef, useState } from "react";
import Papa from "papaparse";
import csvUrl from "./data/nyc_skyscraperpage_buildings.csv?url";

const COLORS = {
  background: "#2a2d32",
  surface: "#32363c",
  border: "rgba(255, 255, 255, 0.06)",
  borderHover: "rgba(255, 255, 255, 0.1)",
  primary: "#6ba4d4",
  secondary: "#c9a87a",
  tertiary: "#8fb5a3",
  mutedData: "#4e504c",
  textPrimary: "#e0ddd6",
  textSecondary: "#a09888",
  textMuted: "#8a8880",
  textDim: "#6b6a64",
  textFaintest: "#504e48",
  accentGlow: "rgba(107, 164, 212, 0.35)",
  accentBg: "rgba(107, 164, 212, 0.10)",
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

const FLOOR_TIERS = [
  { key: "<15", label: "<15", color: "#c9a87a", matches: (floors) => floors < 15 },
  { key: "15-29", label: "15-29", color: "#8fb5a3", matches: (floors) => floors >= 15 && floors < 30 },
  { key: "30-49", label: "30-49", color: "#7ea4c4", matches: (floors) => floors >= 30 && floors < 50 },
  { key: "50+", label: "50+", color: "#52708a", matches: (floors) => floors >= 50 },
];

const USE_COLORS = {
  Office: COLORS.primary,
  Residential: COLORS.tertiary,
  Other: COLORS.secondary,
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
  const [currentPage, setCurrentPage] = useState(1);
  const [hoveredAvgDecade, setHoveredAvgDecade] = useState("");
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

  const timelineData = useMemo(() => {
    return DECADES.map((decade) => {
      const items = rows.filter((row) => row.decade === decade && row.year != null);
      const total = items.length;

      return {
        decade,
        total,
        uses: {
          Office: items.filter((row) => row.primaryUse === "Office").length,
          Residential: items.filter((row) => row.primaryUse === "Residential").length,
          Other: items.filter((row) => row.primaryUse === "Other").length,
        },
        floorTiers: FLOOR_TIERS.map((tier) => ({
          ...tier,
          count: items.filter((row) => row.floors != null && tier.matches(row.floors)).length,
        })),
      };
    });
  }, [rows]);

  const timelineMax = 1200;

  const timelineTicks = useMemo(() => {
    return [0, 0.25, 0.5, 0.75, 1].map((ratio) => Math.round(timelineMax * ratio));
  }, [timelineMax]);

  const architectStats = useMemo(() => {
    const grouped = rows
      .filter((row) => row.architect && row.year != null)
      .reduce((acc, row) => {
        const current = acc.get(row.architect) || {
          architect: row.architect,
          count: 0,
          years: [],
          decades: {},
        };

        current.count += 1;
        current.years.push(row.year);
        current.decades[row.decade] = (current.decades[row.decade] || 0) + 1;
        acc.set(row.architect, current);
        return acc;
      }, new Map());

    return [...grouped.values()]
      .map((item) => ({
        ...item,
        minYear: Math.min(...item.years),
        maxYear: Math.max(...item.years),
      }))
      .sort((a, b) => b.count - a.count);
  }, [rows]);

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

  const avgFloorsByDecade = useMemo(() => {
    return DECADES.map((decade) => {
      const items = rows.filter((row) => row.decade === decade && row.floors != null);
      const avgFloors = items.length
        ? items.reduce((sum, row) => sum + row.floors, 0) / items.length
        : 0;

      return {
        decade,
        avgFloors,
      };
    });
  }, [rows]);

  const avgFloorsMax = useMemo(() => {
    const value = Math.max(...avgFloorsByDecade.map((item) => item.avgFloors), 1);
    return Math.ceil(value / 10) * 10;
  }, [avgFloorsByDecade]);

  const avgFloorsPoints = useMemo(() => {
    if (!avgFloorsByDecade.length) {
      return "";
    }

    const span = Math.max(avgFloorsByDecade.length - 1, 1);

    return avgFloorsByDecade
      .map((item) => {
        const index = DECADES.indexOf(item.decade);
        const x = (index / span) * 100;
        const y = 100 - (item.avgFloors / avgFloorsMax) * 100;
        return `${x},${y}`;
      })
      .join(" ");
  }, [avgFloorsByDecade, avgFloorsMax]);

  const avgFloorsDots = useMemo(() => {
    if (!avgFloorsByDecade.length) {
      return [];
    }

    const span = Math.max(avgFloorsByDecade.length - 1, 1);

    return avgFloorsByDecade.map((item) => {
      const index = DECADES.indexOf(item.decade);
      const x = (index / span) * 100;
      const y = 100 - (item.avgFloors / avgFloorsMax) * 100;
      return { ...item, x, y };
    });
  }, [avgFloorsByDecade, avgFloorsMax]);

  const avgFloorsAxisDecades = useMemo(() => {
    if (!avgFloorsByDecade.length) {
      return [];
    }

    return [
      { label: DECADES[0], left: 0 },
      { label: DECADES[Math.floor((DECADES.length - 1) / 2)], left: 50 },
      { label: DECADES[DECADES.length - 1], left: 100 },
    ];
  }, [avgFloorsByDecade]);

  const decadeArchitectDetail = useMemo(() => {
    const items = rows.filter((row) => row.decade === selectedDecade && row.architect);
    const counts = items.reduce((acc, row) => {
      acc.set(row.architect, (acc.get(row.architect) || 0) + 1);
      return acc;
    }, new Map());

    const ranked = [...counts.entries()]
      .map(([architect, count]) => ({
        architect,
        count,
        share: items.length ? count / items.length : 0,
      }))
      .sort((a, b) => b.count - a.count);

    return {
      decade: selectedDecade,
      totalAttributed: items.length,
      uniqueArchitects: counts.size,
      ranked,
      maxCount: Math.max(...ranked.map((item) => item.count), 1),
    };
  }, [rows, selectedDecade]);

  const selectedArchitectSeries = useMemo(() => {
    const source = selectedArchitect
      ? architectStats.find((item) => item.architect === selectedArchitect)
      : null;

    return {
      bars: source
        ? DECADES.map((decade) => {
            const decadeRows = rows.filter(
              (row) => row.architect === selectedArchitect && row.decade === decade,
            );

            return {
              decade,
              count: source.decades[decade] || 0,
              uses: {
                Office: decadeRows.filter((row) => row.primaryUse === "Office").length,
                Residential: decadeRows.filter((row) => row.primaryUse === "Residential").length,
                Other: decadeRows.filter((row) => row.primaryUse === "Other").length,
              },
            };
          })
        : [],
    };
  }, [selectedArchitect, architectStats, rows]);

  const architectTimelineSeries = useMemo(() => {
    return {
      bars: DECADES.map((decade) => {
        const items = rows.filter((row) => row.decade === decade && row.architect);
        const counts = items.reduce((acc, row) => {
          acc.set(row.architect, (acc.get(row.architect) || 0) + 1);
          return acc;
        }, new Map());

        const leader = [...counts.entries()]
          .map(([architect, count]) => ({ architect, count }))
          .sort((a, b) => b.count - a.count)[0];

        return {
          decade,
          architect: leader?.architect || "",
          count: leader?.count || 0,
          total: items.length,
        };
      }),
    };
  }, [rows]);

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

  const selectedArchitectTimelineTicks = useMemo(() => {
    return [0, 0.25, 0.5, 0.75, 1].map((ratio) => Math.round(selectedArchitectTimelineMax * ratio));
  }, [selectedArchitectTimelineMax]);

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

  const sortedRows = useMemo(() => {
    return sortItems(filteredRows, sortField, sortDir);
  }, [filteredRows, sortField, sortDir]);

  const totalPages = useMemo(() => Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE)), [sortedRows]);

  const pagedRows = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return sortedRows.slice(start, start + PAGE_SIZE);
  }, [sortedRows, currentPage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedArchitect, searchQuery, eraFilter, useFilter]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  function toggleArchitect(architect) {
    setSelectedArchitect((current) => (current === architect ? "" : architect));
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
    ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const paginationStart = sortedRows.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const paginationEnd = Math.min(currentPage * PAGE_SIZE, sortedRows.length);

  return (
    <>
      <style>{`
        :root {
          color-scheme: dark;
          font-family: "Outfit", sans-serif;
          background: ${COLORS.background};
          color: ${COLORS.textPrimary};
        }

        * {
          box-sizing: border-box;
        }

        html {
          scroll-behavior: smooth;
        }

        body {
          margin: 0;
          min-width: 320px;
          background: ${COLORS.background};
          color: ${COLORS.textPrimary};
          font-family: "Outfit", sans-serif;
          font-size: 15px;
        }

        button,
        input {
          font: inherit;
        }

        button {
          background: none;
          border: 0;
          color: inherit;
        }

        .app-shell {
          position: relative;
          min-height: 100vh;
          background: ${COLORS.background};
        }

        .scanlines {
          position: fixed;
          inset: 0;
          z-index: 10;
          pointer-events: none;
          background: repeating-linear-gradient(
            180deg,
            transparent 0,
            transparent 2px,
            rgba(0, 0, 0, 0.03) 2px,
            rgba(0, 0, 0, 0.03) 4px
          );
          opacity: 0.55;
        }

        .container {
          position: relative;
          z-index: 1;
          width: min(1360px, calc(100vw - 32px));
          margin: 0 auto;
          padding: 24px 0 40px;
        }

        .header {
          display: flex;
          justify-content: space-between;
          gap: 24px;
          align-items: flex-start;
          padding: 8px 0 14px;
        }

        .title-row {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .pulse-dot {
          width: 5px;
          height: 5px;
          border-radius: 999px;
          background: ${COLORS.primary};
          box-shadow: 0 0 0 3px ${COLORS.accentGlow};
          animation: pulse 2.4s ease-in-out infinite;
        }

        @keyframes pulse {
          0%, 100% { transform: scale(1); opacity: 0.75; }
          50% { transform: scale(1.35); opacity: 1; }
        }

        .site-title,
        .nav-link,
        .section-title,
        .legend-item,
        .axis-label,
        .tick-label,
        .decade-label,
        .use-label,
        .count-label,
        .search-input,
        .sortable,
        .table-cell-mono,
        .banner,
        .chip,
        .footer,
        .pagination-button,
        .pagination-meta,
        .architect-name,
        .architect-count,
        .timeline-total,
        .small-mono {
          font-family: "Space Mono", monospace;
        }

        .site-title {
          font-size: 18px;
          font-weight: 700;
          letter-spacing: 0.14em;
          text-transform: uppercase;
        }

        .site-title .accent {
          color: ${COLORS.primary};
        }

        .nav {
          display: flex;
          gap: 18px;
          align-items: center;
          flex-wrap: wrap;
          justify-content: flex-end;
        }

        .nav-link {
          font-size: 13px;
          color: ${COLORS.textMuted};
          text-transform: uppercase;
          letter-spacing: 0.12em;
          border-bottom: 1px solid transparent;
          padding: 0 0 4px;
          cursor: pointer;
          transition: color 160ms ease, border-color 160ms ease;
        }

        .nav-link:hover,
        .nav-link.active {
          color: ${COLORS.primary};
          border-color: ${COLORS.primary};
        }

        .header-line {
          height: 1px;
          background: linear-gradient(90deg, ${COLORS.primary}, transparent);
          margin-bottom: 22px;
        }

        .section {
          padding: 10px 0 26px;
        }

        .section-head {
          margin-bottom: 16px;
        }

        .section-title {
          font-size: 13px;
          color: ${COLORS.primary};
          text-transform: uppercase;
          letter-spacing: 0.14em;
          margin-bottom: 6px;
        }

        .section-description {
          font-size: 14px;
          font-weight: 300;
          color: ${COLORS.textDim};
          max-width: 720px;
        }

        .panel {
          background: ${COLORS.surface};
          border: 1px solid ${COLORS.border};
          border-radius: 4px;
          padding: 14px;
          overflow: hidden;
        }

        .panel-grid {
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
          gap: 14px;
        }

        .section-divider {
          height: 1px;
          background: linear-gradient(
            90deg,
            transparent,
            rgba(255, 255, 255, 0.04) 20%,
            rgba(255, 255, 255, 0.04) 80%,
            transparent
          );
          margin: 8px 0 18px;
        }

        .legend {
          display: flex;
          gap: 12px;
          flex-wrap: wrap;
          margin-bottom: 12px;
        }

        .legend-item {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-size: 11px;
          color: ${COLORS.textMuted};
          text-transform: uppercase;
          letter-spacing: 0.08em;
        }

        .legend-swatch {
          width: 8px;
          height: 8px;
          border-radius: 1px;
        }

        .chart-with-axis {
          display: grid;
          grid-template-columns: 48px 1fr;
          gap: 10px;
          align-items: stretch;
        }

        .y-axis {
          position: relative;
          height: 360px;
        }

        .tick-label {
          position: absolute;
          left: 0;
          transform: translateY(50%);
          font-size: 11px;
          color: ${COLORS.textDim};
        }

        .chart-area {
          position: relative;
          height: 360px;
          display: flex;
          align-items: flex-end;
          gap: 10px;
          padding: 4px 8px 34px;
          background:
            linear-gradient(to top, transparent 24.75%, rgba(255,255,255,0.05) 25%, transparent 25.25%),
            linear-gradient(to top, transparent 49.75%, rgba(255,255,255,0.05) 50%, transparent 50.25%),
            linear-gradient(to top, transparent 74.75%, rgba(255,255,255,0.05) 75%, transparent 75.25%);
        }

        .line-chart {
          position: relative;
          height: 360px;
          padding: 8px 10px 34px;
          background:
            linear-gradient(to top, transparent 24.75%, rgba(255,255,255,0.05) 25%, transparent 25.25%),
            linear-gradient(to top, transparent 49.75%, rgba(255,255,255,0.05) 50%, transparent 50.25%),
            linear-gradient(to top, transparent 74.75%, rgba(255,255,255,0.05) 75%, transparent 75.25%);
        }

        .line-plot {
          position: absolute;
          top: 8px;
          right: 10px;
          bottom: 34px;
          left: 10px;
        }

        .line-chart svg {
          width: 100%;
          height: 100%;
          overflow: visible;
        }

        .line-tooltip {
          position: absolute;
          top: 6px;
          left: 10px;
          font-family: "Space Mono", monospace;
          font-size: 10px;
          color: ${COLORS.primary};
          text-transform: uppercase;
          letter-spacing: 0.06em;
          text-shadow: 0 0 10px ${COLORS.accentGlow};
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
          background: ${COLORS.primary};
          border: 1px solid ${COLORS.textPrimary};
          box-shadow: 0 0 0 2px rgba(42, 45, 50, 0.9), 0 0 10px ${COLORS.accentGlow};
        }

        .line-dot:hover {
          transform: scale(1.12);
          background: ${COLORS.secondary};
        }

        .line-axis-label {
          position: absolute;
          bottom: 0;
          transform: translateX(-50%);
          font-family: "Space Mono", monospace;
          font-size: 9px;
          color: ${COLORS.textDim};
          letter-spacing: 0.06em;
          text-transform: uppercase;
        }

        .timeline-column,
        .distribution-column {
          flex: 1;
          min-width: 0;
          height: 100%;
          display: flex;
          align-items: flex-end;
          justify-content: center;
          position: relative;
        }

        .timeline-stack {
          width: 100%;
          max-width: 62px;
          height: calc(100% - 18px);
          display: flex;
          flex-direction: column;
          justify-content: flex-end;
          gap: 1px;
        }

        .timeline-segment {
          width: 100%;
          min-height: 0;
          transition: filter 160ms ease, opacity 160ms ease;
        }

        .timeline-stack:hover .timeline-segment {
          filter: brightness(1.15);
        }

        .timeline-total {
          position: absolute;
          top: -2px;
          font-size: 12px;
          color: ${COLORS.primary};
          text-shadow: 0 0 10px ${COLORS.accentGlow};
        }

        .decade-label {
          position: absolute;
          bottom: 0;
          width: 100%;
          text-align: center;
          font-size: 10px;
          color: ${COLORS.textDim};
          letter-spacing: 0.06em;
          text-transform: uppercase;
        }

        .stack-list {
          display: grid;
          gap: 10px;
        }

        .stack-row {
          display: grid;
          grid-template-columns: 72px 1fr 52px;
          gap: 10px;
          align-items: center;
        }

        .use-label,
        .count-label {
          font-size: 12px;
          color: ${COLORS.textMuted};
          text-transform: uppercase;
          letter-spacing: 0.08em;
        }

        .composition-bar,
        .architect-track {
          height: 16px;
          border: 1px solid rgba(255, 255, 255, 0.04);
          background: rgba(255, 255, 255, 0.02);
          display: flex;
          overflow: visible;
          border-radius: 2px;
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
          font-family: "Space Mono", monospace;
          font-size: 10px;
          color: ${COLORS.textPrimary};
          background: rgba(42, 45, 50, 0.96);
          border: 1px solid rgba(107, 164, 212, 0.22);
          border-radius: 2px;
          box-shadow: 0 0 10px ${COLORS.accentGlow};
          pointer-events: none;
          z-index: 2;
        }

        .panel-note {
          margin-bottom: 14px;
          font-size: 14px;
          font-weight: 300;
          color: ${COLORS.textDim};
        }

        .decade-architect-list {
          display: grid;
          gap: 12px;
        }

        .decade-architect-row {
          display: grid;
          grid-template-columns: 96px 1fr;
          gap: 14px;
          padding: 10px 0;
          border-bottom: 1px solid rgba(255, 255, 255, 0.04);
        }

        .decade-architect-row:last-child {
          border-bottom: 0;
        }

        .decade-meta {
          display: grid;
          gap: 6px;
          align-content: start;
        }

        .decade-meta-title {
          font-family: "Space Mono", monospace;
          font-size: 12px;
          color: ${COLORS.textPrimary};
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }

        .decade-meta-subtitle {
          font-family: "Space Mono", monospace;
          font-size: 10px;
          color: ${COLORS.textDim};
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }

        .decade-rankings {
          display: grid;
          gap: 8px;
        }

        .decade-ranking-item {
          display: grid;
          grid-template-columns: 180px 1fr 72px;
          gap: 10px;
          align-items: center;
        }

        .decade-ranking-item.dim {
          opacity: 0.2;
        }

        .decade-ranking-name {
          font-family: "Space Mono", monospace;
          font-size: 11px;
          color: ${COLORS.textSecondary};
          letter-spacing: 0.03em;
          cursor: pointer;
        }

        .decade-ranking-item.selected .decade-ranking-name,
        .decade-ranking-name:hover {
          color: ${COLORS.primary};
        }

        .decade-ranking-track {
          height: 14px;
          border: 1px solid rgba(255, 255, 255, 0.04);
          background: rgba(255, 255, 255, 0.02);
          border-radius: 2px;
          overflow: hidden;
          cursor: pointer;
        }

        .decade-ranking-fill {
          height: 100%;
          background: linear-gradient(90deg, ${COLORS.primary}, rgba(107, 164, 212, 0.3));
        }

        .decade-ranking-item.selected .decade-ranking-fill {
          background: ${COLORS.primary};
          box-shadow: 0 0 10px ${COLORS.accentGlow};
        }

        .decade-ranking-value {
          font-family: "Space Mono", monospace;
          font-size: 10px;
          color: ${COLORS.textMuted};
          letter-spacing: 0.06em;
          text-transform: uppercase;
          text-align: right;
        }

        .architect-tools {
          display: grid;
          gap: 12px;
          margin-bottom: 14px;
        }

        .decade-selector {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-bottom: 14px;
        }

        .decade-card {
          display: grid;
          gap: 14px;
        }

        .decade-summary {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 10px;
        }

        .mini-stat {
          border: 1px solid rgba(255, 255, 255, 0.04);
          border-radius: 2px;
          padding: 10px;
          background: rgba(255, 255, 255, 0.02);
        }

        .mini-stat-label {
          font-family: "Space Mono", monospace;
          font-size: 10px;
          color: ${COLORS.textDim};
          text-transform: uppercase;
          letter-spacing: 0.08em;
          margin-bottom: 6px;
        }

        .mini-stat-value {
          font-size: 24px;
          font-weight: 600;
          color: ${COLORS.textPrimary};
        }

        .decade-table {
          display: grid;
          gap: 8px;
        }

        .decade-table-head,
        .decade-table-row {
          display: grid;
          grid-template-columns: 78px 1.2fr 72px 90px 1.1fr;
          gap: 10px;
          align-items: center;
        }

        .decade-table-head {
          padding-bottom: 8px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.05);
          font-family: "Space Mono", monospace;
          font-size: 10px;
          color: ${COLORS.textDim};
          text-transform: uppercase;
          letter-spacing: 0.1em;
        }

        .decade-table-row {
          padding: 10px 0;
          border-bottom: 1px solid rgba(255, 255, 255, 0.04);
        }

        .decade-table-row:last-child {
          border-bottom: 0;
        }

        .decade-table-decade,
        .decade-table-value,
        .decade-table-share {
          font-family: "Space Mono", monospace;
          font-size: 11px;
          color: ${COLORS.textMuted};
          letter-spacing: 0.04em;
        }

        .decade-table-name {
          font-family: "Space Mono", monospace;
          font-size: 11px;
          color: ${COLORS.textSecondary};
          cursor: pointer;
          line-height: 1.35;
        }

        .decade-table-name:hover,
        .decade-table-name.selected {
          color: ${COLORS.primary};
        }

        .search-input {
          width: 100%;
          padding: 10px 12px;
          background: ${COLORS.surface};
          border: 1px solid ${COLORS.border};
          border-radius: 2px;
          color: ${COLORS.textPrimary};
          font-size: 13px;
          letter-spacing: 0.05em;
        }

        .search-input:focus {
          outline: none;
          border-color: rgba(107, 164, 212, 0.4);
          box-shadow: 0 0 0 1px rgba(107, 164, 212, 0.15);
        }

        .bar-list {
          display: grid;
          gap: 8px;
          max-height: 320px;
          overflow-y: auto;
          padding-right: 6px;
        }

        .empty-chart {
          display: grid;
          place-items: center;
          min-height: 360px;
          color: ${COLORS.textDim};
          font-family: "Space Mono", monospace;
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          border: 1px dashed rgba(255, 255, 255, 0.06);
          border-radius: 2px;
        }

        .architect-row {
          display: grid;
          grid-template-columns: 180px 1fr 42px;
          gap: 10px;
          align-items: center;
        }

        .architect-row.dim {
          opacity: 0.2;
        }

        .architect-name {
          font-size: 11px;
          color: ${COLORS.textSecondary};
          text-align: right;
          letter-spacing: 0.03em;
          cursor: pointer;
          transition: color 160ms ease;
        }

        .architect-name:hover,
        .architect-row.selected .architect-name {
          color: ${COLORS.primary};
        }

        .architect-track {
          cursor: pointer;
          transition: border-color 160ms ease;
        }

        .architect-track:hover {
          border-color: ${COLORS.borderHover};
        }

        .architect-fill {
          height: 100%;
          background: linear-gradient(90deg, ${COLORS.primary}, rgba(107, 164, 212, 0.3));
          transition: width 180ms ease, filter 160ms ease, opacity 160ms ease, box-shadow 160ms ease, background 160ms ease;
        }

        .architect-track:hover .architect-fill {
          filter: brightness(1.15);
        }

        .architect-row.selected .architect-fill {
          background: ${COLORS.primary};
          box-shadow: 0 0 10px ${COLORS.accentGlow};
        }

        .architect-count {
          font-size: 11px;
          color: ${COLORS.textMuted};
        }

        .chip-row {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
        }

        .chip {
          border: 1px solid ${COLORS.border};
          border-radius: 2px;
          background: transparent;
          color: ${COLORS.textMuted};
          cursor: pointer;
          font-size: 12px;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          padding: 6px 8px;
          transition: color 160ms ease, border-color 160ms ease, background 160ms ease;
        }

        .chip:hover {
          border-color: ${COLORS.borderHover};
          color: ${COLORS.textPrimary};
        }

        .chip.active {
          background: ${COLORS.accentBg};
          color: ${COLORS.primary};
          border-color: rgba(107, 164, 212, 0.28);
        }

        .banner {
          display: flex;
          gap: 8px;
          align-items: center;
          color: ${COLORS.textMuted};
          font-size: 12px;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          margin-bottom: 12px;
        }

        .banner strong,
        .banner button {
          color: ${COLORS.primary};
        }

        .clear-link {
          padding: 0;
          cursor: pointer;
        }

        .table-wrap {
          overflow-x: auto;
          border: 1px solid ${COLORS.border};
          border-radius: 4px;
        }

        table {
          width: 100%;
          min-width: 720px;
          border-collapse: collapse;
        }

        thead tr {
          background: ${COLORS.surface};
        }

        th,
        td {
          padding: 10px 12px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.05);
          text-align: left;
        }

        th {
          font-size: 11px;
          color: ${COLORS.textDim};
          text-transform: uppercase;
          letter-spacing: 0.12em;
          font-weight: 400;
        }

        .sortable {
          padding: 0;
          cursor: pointer;
          text-transform: inherit;
          letter-spacing: inherit;
          font-size: inherit;
        }

        tbody tr {
          transition: background 160ms ease;
        }

        tbody tr:hover {
          background: rgba(107, 164, 212, 0.03);
        }

        .building-cell {
          font-size: 14px;
          font-weight: 500;
          color: ${COLORS.textPrimary};
        }

        .sub-address {
          margin-top: 4px;
          font-size: 13px;
          color: ${COLORS.textDim};
          font-weight: 300;
        }

        .table-cell-mono {
          font-size: 12px;
          color: ${COLORS.textSecondary};
        }

        .architect-link {
          color: ${COLORS.textSecondary};
          cursor: pointer;
        }

        .architect-link:hover {
          color: ${COLORS.primary};
        }

        .use-tag {
          display: inline-flex;
          align-items: center;
          border-radius: 999px;
          padding: 4px 7px;
          font-family: "Space Mono", monospace;
          font-size: 11px;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          border: 1px solid rgba(255, 255, 255, 0.04);
        }

        .table-footer,
        .footer {
          display: flex;
          justify-content: space-between;
          gap: 12px;
          flex-wrap: wrap;
          color: ${COLORS.textFaintest};
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.12em;
        }

        .table-footer {
          margin-top: 12px;
          align-items: center;
        }

        .pagination {
          display: flex;
          gap: 8px;
          align-items: center;
          flex-wrap: wrap;
        }

        .pagination-button {
          padding: 6px 8px;
          border: 1px solid ${COLORS.border};
          border-radius: 2px;
          color: ${COLORS.textMuted};
          font-size: 10px;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          cursor: pointer;
        }

        .pagination-button:hover:not(:disabled) {
          color: ${COLORS.textPrimary};
          border-color: ${COLORS.borderHover};
        }

        .pagination-button.active {
          color: ${COLORS.primary};
          background: ${COLORS.accentBg};
          border-color: rgba(107, 164, 212, 0.28);
        }

        .pagination-button:disabled {
          opacity: 0.35;
          cursor: default;
        }

        .pagination-meta {
          font-size: 10px;
          color: ${COLORS.textMuted};
          text-transform: uppercase;
          letter-spacing: 0.08em;
        }

        .footer {
          border-top: 1px solid rgba(255, 255, 255, 0.04);
          padding-top: 16px;
          margin-top: 20px;
        }

        .footer a {
          color: inherit;
          text-decoration: none;
          border-bottom: 1px solid transparent;
        }

        .footer a:hover {
          color: ${COLORS.textSecondary};
          border-color: rgba(255, 255, 255, 0.12);
        }

        .status-panel {
          min-height: 60vh;
          display: grid;
          place-items: center;
          text-align: center;
          color: ${COLORS.textDim};
          font-family: "Space Mono", monospace;
          text-transform: uppercase;
          letter-spacing: 0.1em;
        }

        @media (max-width: 820px) {
          .container {
            width: min(100vw - 20px, 1360px);
            padding-top: 18px;
          }

          .header,
          .table-footer,
          .footer {
            flex-direction: column;
            align-items: flex-start;
          }

          .panel-grid {
            grid-template-columns: 1fr;
          }

          .stack-row,
          .architect-row,
          .decade-ranking-item {
            grid-template-columns: 120px 1fr 44px;
          }
        }

        @media (max-width: 560px) {
          .chart-with-axis {
            grid-template-columns: 34px 1fr;
          }

          .architect-row,
          .stack-row,
          .decade-architect-row,
          .decade-ranking-item {
            grid-template-columns: 1fr;
          }

          .architect-name,
          .decade-ranking-name {
            text-align: left;
          }
        }
      `}</style>

      <div className="app-shell">
        <div className="scanlines" />
        <div className="container">
          <header className="header">
            <div className="title-row">
              <span className="pulse-dot" />
              <div className="site-title">
                NYC <span className="accent">Skyscrapers</span> Index
              </div>
            </div>

            <nav className="nav">
              <button
                className={`nav-link ${activeSection === "timeline" ? "active" : ""}`}
                onClick={() => scrollToSection(timelineRef)}
              >
                Timeline
              </button>
              <button
                className={`nav-link ${activeSection === "architects" ? "active" : ""}`}
                onClick={() => scrollToSection(architectsRef)}
              >
                Architects
              </button>
              <button
                className={`nav-link ${activeSection === "explorer" ? "active" : ""}`}
                onClick={() => scrollToSection(explorerRef)}
              >
                Explorer
              </button>
            </nav>
          </header>

          <div className="header-line" />

          {loading ? (
            <div className="status-panel">Loading skyline registry</div>
          ) : error ? (
            <div className="status-panel">{error}</div>
          ) : (
            <>
              <section className="section" ref={timelineRef}>
                <div className="section-head">
                  <div className="section-title">Construction Timeline</div>
                  <div className="section-description">
                    Buildings completed each decade.
                  </div>
                </div>

                <div className="panel">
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
                                  opacity: bucket.total ? 1 : 0.2,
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

                <div className="panel-grid" style={{ marginTop: 14 }}>
                  <div className="panel">
                    <div className="panel-note">Floor distribution by decade.</div>
                    <div className="legend">
                      {FLOOR_TIERS.map((tier) => (
                        <div key={tier.key} className="legend-item">
                          <span className="legend-swatch" style={{ background: tier.color }} />
                          <span>{tier.label}</span>
                        </div>
                      ))}
                    </div>

                    <div className="stack-list">
                      {timelineData.map((bucket) => {
                        const total = bucket.total || 1;
                        return (
                          <div key={bucket.decade} className="stack-row">
                            <div className="use-label">{bucket.decade}</div>
                            <div className="composition-bar">
                              {bucket.floorTiers.map((tier) => (
                                <div
                                  key={tier.key}
                                  className="composition-fill"
                                  style={{
                                    width: `${(tier.count / total) * 100}%`,
                                    background: tier.color,
                                  }}
                                  title={`${bucket.decade} · ${tier.label}: ${tier.count} buildings`}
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

                  <div className="panel">
                    <div className="panel-note">Average floors per decade.</div>
                    <div className="chart-with-axis">
                      <div className="y-axis">
                        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                          const tick = Math.round(avgFloorsMax * ratio);
                          return (
                            <div
                              key={tick}
                              className="tick-label"
                              style={{ bottom: `${(tick / avgFloorsMax) * 100}%` }}
                            >
                              {tick}
                            </div>
                          );
                        })}
                      </div>

                      <div className="line-chart">
                        {hoveredAvgDecade ? (
                          <div className="line-tooltip">
                            {hoveredAvgDecade}: {formatNumber(
                              avgFloorsByDecade.find((item) => item.decade === hoveredAvgDecade)?.avgFloors ?? 0,
                              1,
                            )} floors
                          </div>
                        ) : null}
                        <div className="line-plot">
                          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                            <polyline
                              fill="none"
                              stroke={COLORS.primary}
                              strokeWidth="1.6"
                              strokeLinejoin="round"
                              strokeLinecap="round"
                              points={avgFloorsPoints}
                            />
                          </svg>
                          {avgFloorsDots.map((item) => (
                            <div
                              key={item.decade}
                              className="line-dot"
                              style={{
                                left: `${item.x}%`,
                                top: `${item.y}%`,
                                background: hoveredAvgDecade === item.decade ? COLORS.secondary : COLORS.primary,
                              }}
                              onMouseEnter={() => setHoveredAvgDecade(item.decade)}
                              onMouseLeave={() => setHoveredAvgDecade("")}
                            />
                          ))}
                        </div>
                        {avgFloorsAxisDecades.map((item) => (
                          <div
                            key={item.label}
                            className="line-axis-label"
                            style={{ left: `${item.left}%` }}
                          >
                            {item.label}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="section-divider" />
              </section>

              <section className="section" ref={architectsRef}>
                <div className="section-head">
                  <div className="section-title">Architect Analysis</div>
                  <div className="section-description">
                    Explore architect activity across decades and compare who led each period.
                  </div>
                </div>

                <div className="panel-grid" style={{ marginBottom: 14 }}>
                  <div className="panel">
                    <div className="architect-tools">
                      <input
                        className="search-input"
                        type="text"
                        placeholder="search architects..."
                        value={architectSearch}
                        onChange={(event) => setArchitectSearch(event.target.value)}
                      />
                      <div className="panel-note">
                        Showing {formatNumber(architectStatsFiltered.length)} architects, with roughly the top ten visible before scrolling.
                      </div>
                    </div>

                    <div className="bar-list">
                      {architectStatsFiltered.map((item) => {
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
                    </div>
                  </div>

                  <div className="panel">
                    {selectedArchitect ? (
                      <>
                        <div className="panel-note">
                          Decade-by-decade output for {selectedArchitect}.
                        </div>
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
                                        boxShadow:
                                          bucket.count && key === "Office"
                                            ? `0 0 12px ${COLORS.accentGlow}`
                                            : "none",
                                        opacity: bucket.count ? 1 : 0.2,
                                      }}
                                    />
                                  ))}
                                </div>
                                <div className="timeline-total" style={{ opacity: bucket.count ? 1 : 0 }}>
                                  {bucket.count}
                                </div>
                                <div className="decade-label">{bucket.decade}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="empty-chart">
                        Select an architect from the searchable list to generate a decadal distribution chart
                      </div>
                    )}
                  </div>
                </div>

                <div className="panel-grid">
                  <div className="panel">
                    <div className="panel-note">
                      Select a decade to generate the active architect list for that period.
                    </div>
                    <div className="decade-selector">
                      {DECADES.map((decade) => (
                        <button
                          key={decade}
                          className={`chip ${selectedDecade === decade ? "active" : ""}`}
                          onClick={() => setSelectedDecade(decade)}
                        >
                          {decade}
                        </button>
                      ))}
                    </div>
                    <div className="decade-card">
                      <div className="decade-summary">
                        <div className="mini-stat">
                          <div className="mini-stat-label">Unique architects</div>
                          <div className="mini-stat-value">{formatNumber(decadeArchitectDetail.uniqueArchitects)}</div>
                        </div>
                        <div className="mini-stat">
                          <div className="mini-stat-label">Attributed buildings</div>
                          <div className="mini-stat-value">{formatNumber(decadeArchitectDetail.totalAttributed)}</div>
                        </div>
                      </div>

                      <div className="decade-architect-list">
                        {decadeArchitectDetail.ranked.length ? (
                          decadeArchitectDetail.ranked.slice(0, 12).map((item) => {
                            const selected = selectedArchitect === item.architect;
                            const dimmed = Boolean(selectedArchitect) && !selected;
                            return (
                              <div
                                key={`${decadeArchitectDetail.decade}-${item.architect}`}
                                className={`decade-ranking-item ${selected ? "selected" : ""} ${dimmed ? "dim" : ""}`}
                              >
                                <div
                                  className="decade-ranking-name"
                                  onClick={() => toggleArchitect(item.architect)}
                                >
                                  {item.architect}
                                </div>
                                <div
                                  className="decade-ranking-track"
                                  onClick={() => toggleArchitect(item.architect)}
                                >
                                  <div
                                    className="decade-ranking-fill"
                                    style={{ width: `${(item.count / decadeArchitectDetail.maxCount) * 100}%` }}
                                  />
                                </div>
                                <div className="decade-ranking-value">
                                  {item.count} / {decadeArchitectDetail.totalAttributed}
                                </div>
                              </div>
                            );
                          })
                        ) : (
                          <div className="empty-chart">No architect data for this decade</div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="panel">
                    <div className="panel-note">
                      Leading architects by decade.
                    </div>
                    <div className="decade-table">
                      <div className="decade-table-head">
                        <div>Decade</div>
                        <div>Winner</div>
                        <div>Count</div>
                        <div>Share</div>
                        <div>Runner-up</div>
                      </div>
                      {architectTimelineSeries.bars.map((bucket) => {
                        const items = rows.filter((row) => row.decade === bucket.decade && row.architect);
                        const counts = items.reduce((acc, row) => {
                          acc.set(row.architect, (acc.get(row.architect) || 0) + 1);
                          return acc;
                        }, new Map());

                        const ranked = [...counts.entries()]
                          .map(([architect, count]) => ({ architect, count }))
                          .sort((a, b) => b.count - a.count);

                        const winner = ranked[0];
                        const runnerUp = ranked[1];
                        const share = winner && items.length ? (winner.count / items.length) * 100 : 0;

                        return (
                          <div key={bucket.decade} className="decade-table-row">
                            <div className="decade-table-decade">{bucket.decade}</div>
                            <div
                              className={`decade-table-name ${selectedArchitect === winner?.architect ? "selected" : ""}`}
                              onClick={() => winner?.architect && toggleArchitect(winner.architect)}
                            >
                              {winner?.architect || "—"}
                            </div>
                            <div className="decade-table-value">{winner?.count ?? "—"}</div>
                            <div className="decade-table-share">
                              {winner ? `${formatNumber(share, 1)}%` : "—"}
                            </div>
                            <div
                              className={`decade-table-name ${selectedArchitect === runnerUp?.architect ? "selected" : ""}`}
                              onClick={() => runnerUp?.architect && toggleArchitect(runnerUp.architect)}
                            >
                              {runnerUp?.architect || "—"}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="section-divider" />
              </section>

              <section className="section" ref={explorerRef}>
                <div className="section-head">
                  <div className="section-title">Building Explorer</div>
                  <div className="section-description">
                    Search, filter, sort, and page through the full filtered building set.
                  </div>
                </div>

                <div className="panel">
                  <div style={{ display: "grid", gap: 12, marginBottom: 14 }}>
                    <input
                      className="search-input"
                      type="text"
                      placeholder="search buildings, addresses, architects..."
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                    />

                    <div className="chip-row">
                      {ERA_FILTERS.map((option) => (
                        <button
                          key={option}
                          className={`chip ${eraFilter === option ? "active" : ""}`}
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
                          className={`chip ${useFilter === option ? "active" : ""}`}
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
                      <button className="clear-link" onClick={() => setSelectedArchitect("")}>
                        clear
                      </button>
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
                                  background: `${USE_COLORS[row.primaryUse]}1A`,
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
                  source: <a href="https://skyscraperpage.com/" target="_blank" rel="noreferrer">skyscraperpage</a>
                </div>
                <div>
                  built by <a href="https://frsantos.com/" target="_blank" rel="noreferrer">Ryan Santos</a>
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
