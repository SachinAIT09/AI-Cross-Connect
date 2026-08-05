import { useDeferredValue, useMemo, useState, useTransition } from 'react';
import { clsx } from 'clsx';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Ban,
  Download,
  Loader2,
  Search,
  Table2,
} from 'lucide-react';
import { SectionCard } from '../ui/SectionCard';
import { AssessmentStatusBadge, RiskBadge, StatusBadge } from '../ui/StatusBadge';
import type { Dataset, DatasetRow } from '../../types/dataSource';
import { BILLING_RANGES, formatMoney, normalizeMeterSize } from '../../utils/billing';
import { exportServiceConnectionsAsCsv } from '../../services/exportServiceConnections';

type SortKey =
  | 'propertyId'
  | 'address'
  | 'parcelNumber'
  | 'waterDistrict'
  | 'customerClass'
  | 'meterSize'
  | 'totalMonthly'
  | 'assessmentStatus'
  | 'riskTier'
  | 'lastAssessment';
type FilterKey = 'all' | 'pending' | 'completed' | 'highRisk' | 'needsReview' | 'blocked';

const COLUMNS: { key: SortKey; label: string; className?: string }[] = [
  { key: 'propertyId', label: 'Property ID' },
  { key: 'address', label: 'Address' },
  { key: 'parcelNumber', label: 'Parcel Number' },
  { key: 'waterDistrict', label: 'Water District' },
  { key: 'customerClass', label: 'Customer Class' },
  { key: 'meterSize', label: 'Meter Size' },
  { key: 'totalMonthly', label: 'Monthly Bill' },
  { key: 'assessmentStatus', label: 'Assessment Status' },
  { key: 'riskTier', label: 'Risk' },
  { key: 'lastAssessment', label: 'Last Assessment' },
];

/** The four independent dropdown dimensions, ANDed with each other and the chip. */
const ANY = 'any';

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
  const [classFilter, setClassFilter] = useState<string>(ANY);
  const [meterFilter, setMeterFilter] = useState<string>(ANY);
  const [billFilter, setBillFilter] = useState<string>(ANY);
  const [riskFilter, setRiskFilter] = useState<string>(ANY);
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
        haystack: [
          r.propertyId,
          r.address,
          r.parcelNumber,
          r.waterDistrict,
          r.customerId,
          r.customerName,
          r.customerClass,
          r.meterSize ?? '',
        ]
          .join(' ')
          .toLowerCase(),
      })),
    [dataset.records]
  );

  /*
   * Dropdown options come from the rows actually loaded, not a hardcoded list:
   * a property extract has no meter sizes at all, and offering an empty filter
   * would imply the data is there and simply matched nothing.
   */
  const classOptions = useMemo(
    () => [...new Set(dataset.records.map((r) => r.customerClass))].sort(),
    [dataset.records]
  );
  const meterOptions = useMemo(() => {
    const sizes = dataset.records
      .map((r) => normalizeMeterSize(r.meterSize))
      .filter((s): s is string => Boolean(s));
    return [...new Set(sizes)].sort((a, b) => COLLATOR.compare(a, b));
  }, [dataset.records]);

  const visible = useMemo(() => {
    const matcher = FILTERS.find((f) => f.key === filter)!.match;
    const billRange = BILLING_RANGES.find((b) => b.key === billFilter);

    const filtered = searchIndex
      .filter(({ record, haystack }) => {
        if (!matcher(record)) return false;
        if (classFilter !== ANY && record.customerClass !== classFilter) return false;
        if (meterFilter !== ANY && normalizeMeterSize(record.meterSize) !== meterFilter) return false;
        if (billRange && !billRange.match(record.totalMonthly)) return false;
        if (riskFilter !== ANY && (record.riskTier ?? '') !== riskFilter) return false;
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
      if (sortKey === 'totalMonthly') {
        // Numeric, and unbilled connections always sort last regardless of
        // direction — a null is absent data, not the cheapest connection.
        if (a.totalMonthly === null && b.totalMonthly === null) return 0;
        if (a.totalMonthly === null) return 1;
        if (b.totalMonthly === null) return -1;
        return (a.totalMonthly - b.totalMonthly) * dir;
      }
      const av = String(a[sortKey] ?? '');
      const bv = String(b[sortKey] ?? '');
      return COLLATOR.compare(av, bv) * dir;
    });
  }, [searchIndex, terms, filter, sortKey, sortDir, classFilter, meterFilter, billFilter, riskFilter]);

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
        <div className="scard-actionrow">
          <StatusBadge tone="info">{visible.length.toLocaleString()} shown</StatusBadge>
          {/*
            Exports what is on screen, not the whole dataset — the filters above
            are how an analyst scopes "active residential connections", and an
            export that silently ignored them would be the wrong spreadsheet.
          */}
          <button
            type="button"
            className="btn btn-soft"
            onClick={() => exportServiceConnectionsAsCsv(visible, dataset.name)}
            disabled={visible.length === 0}
            title="Download the filtered rows as a service-connection spreadsheet"
          >
            <Download size={14} />
            Export CSV
          </button>
        </div>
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

      {/*
        Four independent dimensions, so selects rather than more chips: the
        chips above are mutually exclusive by design, and these AND with each
        other, with the active chip and with the search terms.
      */}
      <div className="explorer-selects" role="group" aria-label="Customer, meter, billing and risk filters">
        <label className="explorer-select">
          Customer class
          <select
            value={classFilter}
            onChange={(e) => {
              setClassFilter(e.target.value);
              setPage(0);
            }}
            className="input-focus"
          >
            <option value={ANY}>All classes</option>
            {classOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>

        <label className="explorer-select">
          Meter size
          <select
            value={meterFilter}
            onChange={(e) => {
              setMeterFilter(e.target.value);
              setPage(0);
            }}
            className="input-focus"
            disabled={meterOptions.length === 0}
          >
            <option value={ANY}>
              {meterOptions.length === 0 ? 'No meter sizes in this dataset' : 'All meter sizes'}
            </option>
            {meterOptions.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>

        <label className="explorer-select">
          Billing range
          <select
            value={billFilter}
            onChange={(e) => {
              setBillFilter(e.target.value);
              setPage(0);
            }}
            className="input-focus"
          >
            <option value={ANY}>Any monthly bill</option>
            {BILLING_RANGES.map((b) => (
              <option key={b.key} value={b.key}>
                {b.label}
              </option>
            ))}
          </select>
        </label>

        <label className="explorer-select">
          Risk
          <select
            value={riskFilter}
            onChange={(e) => {
              setRiskFilter(e.target.value);
              setPage(0);
            }}
            className="input-focus"
          >
            <option value={ANY}>Any risk tier</option>
            {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
            <option value="">Not yet assessed</option>
          </select>
        </label>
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
                    {/*
                      Cells clip to one line (see .explorer-table in index.css),
                      so each carries its own `title`. Without it a truncated
                      address would be unrecoverable — the row-level title only
                      says "Open property overview".
                    */}
                    <td className="mono text-soft">{r.propertyId}</td>
                    <td>
                      <span className="cell-strong" title={r.address || undefined}>
                        {r.address || '—'}
                      </span>
                      {blocked && (
                        <span className="cell-blocked" title={r.blockedReason ?? undefined}>
                          <Ban size={10} />
                          {r.blockedReason}
                        </span>
                      )}
                    </td>
                    <td className="mono text-soft" title={r.parcelNumber || undefined}>
                      {r.parcelNumber || '—'}
                    </td>
                    <td className="text-soft" title={r.waterDistrict || undefined}>
                      {r.waterDistrict || '—'}
                    </td>
                    <td className="text-soft">{r.customerClass}</td>
                    <td className="mono text-soft">{r.meterSize || '—'}</td>
                    <td className="mono text-soft">{formatMoney(r.totalMonthly)}</td>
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
