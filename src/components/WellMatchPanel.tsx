import { useEffect, useState } from 'react';
import { DEFAULT_RADIUS_LABEL, describeRecordCount } from '../services/wellDataset';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { clsx } from 'clsx';
import type { WellDatasetMatch } from '../types/assessment';
import { formatDistance, osmPointUrl } from '../utils/distance';
import { CONTAINMENT_LABELS } from '../types/wellDetermination';
import type { WellContainmentState } from '../types/wellDetermination';
import type { WellContainmentSummary } from '../services/wellFusion';
import { BarRow } from './BarRow';

const PAGE_SIZE_OPTIONS = [10, 25, 50];


/** Bar colour per determination state. Green only where a well IS on the parcel. */
const STATE_BAR_COLOR: Record<WellContainmentState, string> = {
  on_parcel_by_apn: 'var(--red)',
  on_parcel: 'var(--red)',
  ambiguous: 'var(--amber)',
  off_parcel: 'var(--green)',
  undetermined: 'var(--muted-dim)',
};

/** Pill class per state. `undetermined` is never green — it is an open question. */
function containmentPill(state: WellContainmentState | null): string {
  if (!state) return 'pill neutral';
  if (state === 'on_parcel' || state === 'on_parcel_by_apn') return 'pill high';
  if (state === 'ambiguous') return 'pill mod';
  if (state === 'off_parcel') return 'pill low';
  return 'pill neutral';
}

interface WellMatchPanelProps {
  match: WellDatasetMatch;
  /**
   * On-parcel determinations for these records. Null when none were made —
   * the panel then reports every row as "Not determined" rather than implying
   * an answer it does not have.
   */
  containment: WellContainmentSummary | null;
}

export const WellMatchPanel = ({ match, containment }: WellMatchPanelProps) => {
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE_OPTIONS[0]);

  // A fresh lookup must land the reader back on page 1.
  useEffect(() => setPage(0), [match]);

  /*
   * Counted by DETERMINATION, not by distance band. The bars previously showed
   * "on/adjacent parcel", "same immediate area" and "distant" — three ways of
   * restating a radius, none of which answered whether a well was on the land.
   */
  const byState = containment?.counts ?? null;
  const counts = (
    ['on_parcel_by_apn', 'on_parcel', 'ambiguous', 'off_parcel', 'undetermined'] as WellContainmentState[]
  )
    .map((state) => ({ state, n: byState ? byState[state] : 0 }))
    .filter((c) => c.n > 0);

  /** Determination per record id, so each row states its own answer. */
  const stateById = new Map<string, WellContainmentState>(
    (containment?.determinations ?? []).map((d): [string, WellContainmentState] => [d.well.id, d.state])
  );

  const total = match.records.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pageCount - 1);
  const start = current * pageSize;
  const rows = match.records.slice(start, start + pageSize);
  const pageNumbers = Array.from({ length: pageCount }, (_, i) => i);

  /*
   * Truncation is reported by the provider, not guessed here.
   *
   * This used to infer it as `total >= 25` against a copy of the provider cap.
   * That over-reported: a registry holding exactly 25 records is complete, and
   * the inference labelled it "25+". The lookup now asks for one more row than
   * it keeps, so `truncated` is exact.
   */
  const capped = match.truncated;

  return (
    <div className="card text-sm space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="ptitle">{match.source}</p>
        <span className="text-xs text-muted-dim">
          {match.matched
            ? `${describeRecordCount(match)} within ${DEFAULT_RADIUS_LABEL}`
            : `No records within ${DEFAULT_RADIUS_LABEL}`}
        </span>
      </div>

      {counts.length > 0 && (
        <div className="bars">
          {counts.map((c) => (
            <BarRow
              key={c.state}
              label={CONTAINMENT_LABELS[c.state]}
              title={CONTAINMENT_LABELS[c.state]}
              percent={(c.n / (containment?.determinations.length || 1)) * 100}
              value={String(c.n)}
              color={STATE_BAR_COLOR[c.state]}
              narrow
            />
          ))}
        </div>
      )}

      {total > 0 && (
        <div className="tablewrap">
          <table className="dt">
            <thead>
              <tr>
                <th>Well ID</th>
                <th>Location</th>
                <th>Distance</th>
                <th>Relevance</th>
                <th>Map</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const state = stateById.get(r.id) ?? null;
                return (
                  <tr key={r.id}>
                    <td className="mono text-muted-dim">#{r.id || '—'}</td>
                    <td className="text-soft">
                      {[r.city, r.county && `${r.county} County`].filter(Boolean).join(', ') || '—'}
                    </td>
                    <td className="mono text-soft">
                      {r.distanceMeters !== undefined ? formatDistance(r.distanceMeters) : '—'}
                    </td>
                    <td>
                      <span className={containmentPill(state)}>
                        {state ? CONTAINMENT_LABELS[state] : 'Not determined'}
                      </span>
                    </td>
                    <td>
                      {/* Stored/demo records carry no geometry, so this degrades to a dash. */}
                      {r.latitude !== undefined && r.longitude !== undefined ? (
                        <a
                          className="maplink"
                          href={osmPointUrl(r.latitude, r.longitude)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`View well ${r.id || 'record'} on OpenStreetMap`}
                        >
                          View
                          <ExternalLink size={13} aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="text-muted-dim">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {total > PAGE_SIZE_OPTIONS[0] && (
        <nav className="pager" aria-label="Well records pages">
          <div className="pager-left">
            <span className="pager-range" aria-live="polite">
              Showing <b className="mono">{start + 1}–{Math.min(start + pageSize, total)}</b> of{' '}
              <b className="mono">
                {total}
                {capped ? '+' : ''}
              </b>
            </span>

            <label className="pager-size">
              Rows
              <select
                value={pageSize}
                onChange={(e) => {
                  // Keep the first visible row visible when the size changes,
                  // so the reader doesn't lose their place.
                  const next = Number(e.target.value);
                  setPage(Math.floor(start / next));
                  setPageSize(next);
                }}
              >
                {PAGE_SIZE_OPTIONS.filter((n, i) => i === 0 || n < total).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
                <option value={total}>All</option>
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

            {pageNumbers.map((n) => (
              <button
                key={n}
                type="button"
                className={clsx('pager-num', n === current && 'is-active')}
                onClick={() => setPage(n)}
                aria-label={`Page ${n + 1}`}
                aria-current={n === current ? 'page' : undefined}
              >
                {n + 1}
              </button>
            ))}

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

      {capped && (
        <p className="text-xs text-muted-dim">
          The registry holds more records than are shown here — these are the {total} nearest.
          Narrow the search area to see the rest.
        </p>
      )}

      <p className="pdesc">{match.caveat}</p>
    </div>
  );
};
