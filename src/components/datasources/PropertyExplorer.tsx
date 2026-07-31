import { useDeferredValue, useMemo, useState, useTransition } from 'react';
import { clsx } from 'clsx';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Ban,
  Loader2,
  Search,
  Table2,
} from 'lucide-react';
import { SectionCard } from '../ui/SectionCard';
import { AssessmentStatusBadge, RiskBadge, StatusBadge } from '../ui/StatusBadge';
import type { Dataset, DatasetRow } from '../../types/dataSource';

type SortKey = 'propertyId' | 'address' | 'parcelNumber' | 'waterDistrict' | 'assessmentStatus' | 'riskTier' | 'lastAssessment';
type FilterKey = 'all' | 'pending' | 'completed' | 'highRisk' | 'needsReview' | 'blocked';

const COLUMNS: { key: SortKey; label: string; className?: string }[] = [
  { key: 'propertyId', label: 'Property ID' },
  { key: 'address', label: 'Address' },
  { key: 'parcelNumber', label: 'Parcel Number' },
  { key: 'waterDistrict', label: 'Water District' },
  { key: 'assessmentStatus', label: 'Assessment Status' },
  { key: 'riskTier', label: 'Risk' },
  { key: 'lastAssessment', label: 'Last Assessment' },
];

const RISK_RANK: Record<string, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

/*
 * Hoisted, not inline.
 *
 * `a.localeCompare(b, undefined, { numeric: true })` constructs a fresh
 * Intl.Collator on every single comparison, which for a 45k-row sort is 45k×
 * log(45k) collator allocations — measured at 408 ms versus 16 ms for one
 * reused collator, for byte-identical ordering. This was the dominant cost in
 * the explorer, well ahead of the filter.
 */
const COLLATOR = new Intl.Collator(undefined, { numeric: true });

const FILTERS: { key: FilterKey; label: string; match: (r: DatasetRow) => boolean }[] = [
  { key: 'all', label: 'All', match: () => true },
  { key: 'pending', label: 'Pending', match: (r) => r.assessmentStatus === 'Not assessed' },
  { key: 'completed', label: 'Completed', match: (r) => r.assessmentStatus === 'Assessed' },
  {
    key: 'highRisk',
    label: 'High Risk',
    match: (r) => r.riskTier === 'HIGH' || r.riskTier === 'CRITICAL',
  },
  {
    key: 'needsReview',
    label: 'Needs Review',
    match: (r) => r.assessmentStatus === 'In review' || r.assessmentStatus === 'Escalated',
  },
  { key: 'blocked', label: 'Not assessable', match: (r) => Boolean(r.blockedReason) },
];

const PAGE_SIZES = [10, 25, 50];

interface PropertyExplorerProps {
  dataset: Dataset;
  onSelect: (row: DatasetRow) => void;
}

/**
 * The GIS-style record browser. Selecting a row hands off to the existing
 * Property Overview screen unchanged — rows that failed validation are held
 * back here rather than being allowed to fail further downstream.
 */
export const PropertyExplorer = ({ dataset, onSelect }: PropertyExplorerProps) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [sortKey, setSortKey] = useState<SortKey>('propertyId');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  // Sort/filter changes are transitions so the table can repaint without
  // blocking the control that triggered them.
  const [isPending, startTransition] = useTransition();

  const counts = useMemo(
    () =>
      Object.fromEntries(
        FILTERS.map((f) => [f.key, dataset.records.filter(f.match).length])
      ) as Record<FilterKey, number>,
    [dataset.records]
  );

  /**
   * Every whitespace-separated term must appear somewhere in the row, in any
   * order. A plain substring match failed the obvious case: searching
   * "Riverside Fresno" returned nothing even though "1420 Riverside Drive,
   * Fresno" was right there, because the literal string never occurs. Users
   * read that as missing data.
   */
  /*
   * The typed value drives the input; a deferred copy drives the (expensive)
   * filter+sort. Only `setPage(0)` was wrapped in a transition before, so the
   * filter and the full localeCompare sort ran synchronously on every
   * keystroke — measured at ~1.1s per character over 100k rows, i.e. the field
   * visibly locked up while typing. Deferring lets React paint the character
   * first and recompute the table behind it.
   */
  const deferredQuery = useDeferredValue(query);
  const terms = useMemo(
    () => deferredQuery.trim().toLowerCase().split(/\s+/).filter(Boolean),
    [deferredQuery]
  );

  /*
   * The searchable string per row, built once per dataset instead of once per
   * row per keystroke. This was five property reads, a join and a toLowerCase
   * for every record on every character typed.
   */
  const searchIndex = useMemo(
    () =>
      dataset.records.map((r) => ({
        record: r,
        haystack: [r.propertyId, r.address, r.parcelNumber, r.waterDistrict, r.customerId]
          .join(' ')
          .toLowerCase(),
      })),
    [dataset.records]
  );

  const visible = useMemo(() => {
    const matcher = FILTERS.find((f) => f.key === filter)!.match;

    const filtered = searchIndex
      .filter(({ record, haystack }) => {
        if (!matcher(record)) return false;
        if (terms.length === 0) return true;
        return terms.every((t) => haystack.includes(t));
      })
      .map((entry) => entry.record);

    const dir = sortDir === 'asc' ? 1 : -1;
    // `filtered` is already a fresh array from .map(), so sort it in place
    // rather than copying the whole record list a second time.
    return filtered.sort((a, b) => {
      if (sortKey === 'riskTier') {
        return ((RISK_RANK[a.riskTier ?? ''] ?? 0) - (RISK_RANK[b.riskTier ?? ''] ?? 0)) * dir;
      }
      const av = String(a[sortKey] ?? '');
      const bv = String(b[sortKey] ?? '');
      return COLLATOR.compare(av, bv) * dir;
    });
  }, [searchIndex, terms, filter, sortKey, sortDir]);

  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const current = Math.min(page, pageCount - 1);
  const start = current * pageSize;
  const rows = visible.slice(start, start + pageSize);

  const toggleSort = (key: SortKey) => {
    startTransition(() => {
      if (key === sortKey) {
        setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortKey(key);
        setSortDir('asc');
      }
      setPage(0);
    });
  };

  return (
    <SectionCard
      title="Property Explorer"
      subtitle={`${dataset.rows.toLocaleString()} records from ${dataset.name}`}
      icon={<Table2 size={16} />}
      actions={
        <>
          <StatusBadge tone="info">{visible.length.toLocaleString()} shown</StatusBadge>
        </>
      }
    >
      {/* ------------------------- controls ------------------------- */}
      <div className="explorer-controls">
        <div className="explorer-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              const next = e.target.value;
              setQuery(next);
              startTransition(() => setPage(0));
            }}
            placeholder="Search address, parcel, customer or property ID"
            aria-label="Search properties"
            className="input-focus"
          />
          {/*
            `isPending` alone is now dead while typing: search goes through
            useDeferredValue, and the only keystroke work left inside a
            transition is setPage(0), which React bails out of once page is
            already 0. `query !== deferredQuery` is the signal that the table
            below is stale — which is exactly when this needs to show.
          */}
          {(isPending || query !== deferredQuery) && (
            <Loader2 size={14} className="spin explorer-busy" aria-hidden="true" />
          )}
        </div>

        <label className="explorer-sort">
          Sort
          <select
            value={`${sortKey}:${sortDir}`}
            onChange={(e) => {
              const [k, d] = e.target.value.split(':');
              setSortKey(k as SortKey);
              setSortDir(d as 'asc' | 'desc');
              setPage(0);
            }}
            className="input-focus"
          >
            {COLUMNS.map((c) => (
              <optgroup key={c.key} label={c.label}>
                <option value={`${c.key}:asc`}>{c.label} ↑</option>
                <option value={`${c.key}:desc`}>{c.label} ↓</option>
              </optgroup>
            ))}
          </select>
        </label>
      </div>

      <div className="explorer-filters" role="group" aria-label="Status filters">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            className={clsx('filterchip', filter === f.key && 'is-active', f.key === 'blocked' && 'is-blocked')}
            onClick={() => {
              setFilter(f.key);
              setPage(0);
            }}
            aria-pressed={filter === f.key}
          >
            {f.label}
            <span className="filterchip-n mono">{counts[f.key]}</span>
          </button>
        ))}
      </div>

      {/* ------------------------- table ------------------------- */}
      {rows.length === 0 ? (
        <div className="emptystate">
          <Search size={24} />
          <p className="emptystate-title">No matching records</p>
          <p className="emptystate-text">Adjust the search term or clear the status filter.</p>
        </div>
      ) : (
        <div className="tablewrap">
          <table className="dt dt-rows explorer-table">
            <caption className="sr-only">
              Imported property records. Rows that failed validation are not selectable.
            </caption>
            <thead>
              <tr>
                {COLUMNS.map((c) => (
                  <th key={c.key}>
                    <button type="button" className="th-sort" onClick={() => toggleSort(c.key)}>
                      {c.label}
                      {sortKey === c.key &&
                        (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </button>
                  </th>
                ))}
                <th aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const blocked = Boolean(r.blockedReason);
                return (
                  <tr
                    key={`${r.propertyId}-${r.rowNumber}`}
                    className={clsx(!blocked && 'is-clickable', blocked && 'is-blocked')}
                    tabIndex={blocked ? -1 : 0}
                    title={r.blockedReason ?? 'Open property overview'}
                    onClick={() => !blocked && onSelect(r)}
                    onKeyDown={(e) => {
                      if (blocked) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelect(r);
                      }
                    }}
                  >
                    <td className="mono text-soft">{r.propertyId}</td>
                    <td>
                      <span className="cell-strong">{r.address || '—'}</span>
                      {blocked && (
                        <span className="cell-blocked">
                          <Ban size={10} />
                          {r.blockedReason}
                        </span>
                      )}
                    </td>
                    <td className="mono text-soft">{r.parcelNumber || '—'}</td>
                    <td className="text-soft">{r.waterDistrict || '—'}</td>
                    <td>
                      <AssessmentStatusBadge status={r.assessmentStatus} />
                    </td>
                    <td>{r.riskTier ? <RiskBadge tier={r.riskTier} /> : <span className="text-muted-dim">—</span>}</td>
                    <td className="mono text-soft">{r.lastAssessment || '—'}</td>
                    <td className="cell-go">{!blocked && <ChevronRight size={14} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ------------------------- pager ------------------------- */}
      {visible.length > PAGE_SIZES[0] && (
        <nav className="pager" aria-label="Property pages">
          <div className="pager-left">
            <span className="pager-range" aria-live="polite">
              Showing{' '}
              <b className="mono">
                {start + 1}–{Math.min(start + pageSize, visible.length)}
              </b>{' '}
              of <b className="mono">{visible.length}</b>
            </span>
            <label className="pager-size">
              Rows
              <select
                value={pageSize}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setPage(Math.floor(start / next));
                  setPageSize(next);
                }}
              >
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="pager-nav">
            <button
              type="button"
              className="pager-step"
              onClick={() => setPage(current - 1)}
              disabled={current === 0}
              aria-label="Previous page"
            >
              <ChevronLeft size={15} />
            </button>
            <span className="pager-range mono">
              {current + 1} / {pageCount}
            </span>
            <button
              type="button"
              className="pager-step"
              onClick={() => setPage(current + 1)}
              disabled={current >= pageCount - 1}
              aria-label="Next page"
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </nav>
      )}

      <p className="scard-note">
        Selecting a record opens the existing Property Overview, seeded from this dataset. Rows
        flagged during validation are held back until their gaps are resolved.
      </p>
    </SectionCard>
  );
};
