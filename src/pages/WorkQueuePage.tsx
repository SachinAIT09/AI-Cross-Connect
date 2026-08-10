import { useDeferredValue, useMemo, useState, useTransition } from 'react';
import { clsx } from 'clsx';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Inbox,
  Loader2,
  Play,
  Search,
  ShieldAlert,
  Star,
  UserCheck,
  X,
} from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { SectionCard } from '../components/ui/SectionCard';
import { StatCard } from '../components/ui/StatCard';
import { AssessmentStatusBadge, RiskBadge, StatusBadge } from '../components/ui/StatusBadge';
import { CURRENT_INSPECTOR, WORK_QUEUE } from '../data/demoData';
import type { PropertyRecord, QueueItem } from '../types/platform';
import {
  PRIORITY_LABEL,
  PRIORITY_ORDER,
  QUEUE_BUCKETS,
  SCOPE_LABEL,
  priorityBand,
  scopeBand,
} from '../utils/priority';
import type { QueueBucket, ScopeBand } from '../utils/priority';
import { summarisePortfolio } from '../utils/portfolio';
import { rankOf } from '../utils/riskShared';
import type { BatchJob, BatchProgress, BatchRunStatus } from '../utils/batchRun';
import { batchProgress, orderedRuns } from '../utils/batchRun';

type Scope = 'mine' | 'all';
type SortKey = 'priority' | 'address' | 'status' | 'risk' | 'waiting' | 'scope';

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'priority', label: 'Priority' },
  { key: 'address', label: 'Property' },
  { key: 'scope', label: 'Scope' },
  { key: 'status', label: 'Status' },
  { key: 'risk', label: 'Risk' },
  { key: 'waiting', label: 'Waiting' },
];

const PAGE_SIZES = [10, 25, 50];

const COLLATOR = new Intl.Collator(undefined, { numeric: true });

/** A property joined to its queue metadata, when it has any. */
interface QueueEntry {
  property: PropertyRecord;
  item: QueueItem | undefined;
}

interface WorkQueuePageProps {
  properties: PropertyRecord[];
  recentIds: string[];
  onOpenProperty: (id: string) => void;
  onToggleSave: (id: string) => void;
  onOpenSearch: () => void;
  /** The territory run in progress, or the last one finished. Null when none. */
  batchJob: BatchJob | null;
  onRunBatch: (ids: string[]) => void;
  onCancelBatch: () => void;
  onDismissBatch: () => void;
}

/**
 * The Assessment Queue — the landing surface.
 *
 * A cross-connection programme does not begin with an inspector guessing which
 * address to look up: a batch runs across the service area and produces a
 * prioritised worklist. This is that worklist.
 *
 * TWO CHANGES DRIVEN BY THE CLIENT MEETING.
 *
 * 1. It covers the TERRITORY, not the inbox. This page used to iterate
 *    `WORK_QUEUE` — six hand-authored rows, disconnected from application
 *    state — so a property nobody had triaged did not exist here at all, and
 *    filing a determination changed nothing on screen. It now iterates live
 *    `properties` and LEFT-JOINs the queue metadata, because the client's
 *    problem is an annual quota across every parcel they are responsible for,
 *    not a list of six.
 *
 * 2. It is searchable, filterable, sortable and paginated. The machinery is
 *    lifted from PropertyExplorer rather than rewritten — the same
 *    `useDeferredValue` search, the same filter chips with live counts, the
 *    same `.th-sort` headers and `.pager`. Two divergent implementations of
 *    one interaction is how a product starts to feel assembled rather than
 *    built.
 */
export const WorkQueuePage = ({
  properties,
  recentIds,
  onOpenProperty,
  onToggleSave,
  onOpenSearch,
  batchJob,
  onRunBatch,
  onCancelBatch,
  onDismissBatch,
}: WorkQueuePageProps) => {
  const [scope, setScope] = useState<Scope>('all');
  const [bucket, setBucket] = useState<QueueBucket>('all');
  const [scopeFilter, setScopeFilter] = useState<ScopeBand | 'any'>('any');
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('priority');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  const [isPending, startTransition] = useTransition();

  const byId = useMemo(
    () => Object.fromEntries(properties.map((p) => [p.id, p])) as Record<string, PropertyRecord>,
    [properties]
  );

  /** Queue metadata keyed by property, so the join is O(1) per row. */
  const queueByProperty = useMemo(
    () => Object.fromEntries(WORK_QUEUE.map((q) => [q.propertyId, q])) as Record<string, QueueItem>,
    []
  );

  const entries = useMemo<QueueEntry[]>(
    () => properties.map((property) => ({ property, item: queueByProperty[property.id] })),
    [properties, queueByProperty]
  );

  const mineCount = entries.filter((e) => e.item?.assignedTo === CURRENT_INSPECTOR.name).length;
  const scoped = useMemo(
    () =>
      scope === 'mine'
        ? entries.filter((e) => e.item?.assignedTo === CURRENT_INSPECTOR.name)
        : entries,
    [entries, scope]
  );

  /**
   * Bucket counts are computed against the current scope, so they always add up.
   *
   * Delegated to `summarisePortfolio` rather than counted here: a batch run has
   * no component to hold this, and PropertyExplorer needs the same numbers.
   */
  const summary = useMemo(
    () => summarisePortfolio(scoped.map((e) => e.property)),
    [scoped]
  );
  const counts = summary.buckets;

  const deferredQuery = useDeferredValue(query);
  const terms = useMemo(
    () => deferredQuery.trim().toLowerCase().split(/\s+/).filter(Boolean),
    [deferredQuery]
  );

  const searchIndex = useMemo(
    () =>
      scoped.map((entry) => ({
        entry,
        haystack: [
          entry.property.address,
          entry.property.parcelNumber,
          entry.property.waterDistrict,
          entry.property.propertyType,
          entry.property.customer.customerName,
          entry.item?.trigger ?? '',
          entry.item?.assignedTo ?? '',
        ]
          .join(' ')
          .toLowerCase(),
      })),
    [scoped]
  );

  const visible = useMemo(() => {
    const matcher = QUEUE_BUCKETS.find((b) => b.key === bucket)!.match;
    const filtered = searchIndex
      .filter(({ entry, haystack }) => {
        if (!matcher(entry.property)) return false;
        if (scopeFilter !== 'any' && scopeBand(entry.property) !== scopeFilter) return false;
        if (terms.length === 0) return true;
        return terms.every((t) => haystack.includes(t));
      })
      .map((s) => s.entry);

    const dir = sortDir === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => {
      switch (sortKey) {
        case 'priority':
          return (
            (PRIORITY_ORDER[priorityBand(a.property)] - PRIORITY_ORDER[priorityBand(b.property)]) *
              dir || rankOf(b.property.riskTier) - rankOf(a.property.riskTier)
          );
        case 'risk':
          return (rankOf(a.property.riskTier) - rankOf(b.property.riskTier)) * dir;
        case 'waiting':
          return ((a.item?.ageDays ?? -1) - (b.item?.ageDays ?? -1)) * dir;
        case 'status':
          return COLLATOR.compare(a.property.assessmentStatus, b.property.assessmentStatus) * dir;
        case 'scope':
          return COLLATOR.compare(scopeBand(a.property), scopeBand(b.property)) * dir;
        default:
          return COLLATOR.compare(a.property.address, b.property.address) * dir;
      }
    });
  }, [searchIndex, bucket, scopeFilter, terms, sortKey, sortDir]);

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
        // Text sorts read naturally ascending; rankings read descending.
        setSortDir(key === 'address' || key === 'status' || key === 'scope' ? 'asc' : 'desc');
      }
      setPage(0);
    });
  };

  const batchRunning = batchJob !== null && batchJob.status === 'running';
  const progress = batchJob ? batchProgress(batchJob) : null;

  /*
   * A run targets THE FILTERED VIEW, not a tick-box selection.
   *
   * This page already has three selection mechanisms — the search box, the
   * bucket chips and the scope filter — and every one of them narrows to
   * exactly the parcels the inspector means. Adding checkboxes on top asked
   * them to state the same intent twice, and made the common case ("assess
   * everything still pending") a manual click per row.
   *
   * So the rule is: whatever the queue is showing is what runs. `visible` is
   * the filtered, sorted set across all pages — not just the current page —
   * and the button states the count so the scope is never a surprise.
   */
  const runnable = visible.map((e) => e.property.id);

  const runVisible = () => {
    if (runnable.length === 0 || batchRunning) return;
    onRunBatch(runnable);
  };

  const codeRed = counts['code-red'];
  const needsReview = counts['needs-review'];
  const pendingCount = counts.pending;
  const saved = properties.filter((p) => p.saved).slice(0, 5);
  const recent = recentIds
    .map((id) => byId[id])
    .filter((p): p is PropertyRecord => Boolean(p))
    .slice(0, 5);

  return (
    <>
      <PageHeader
        title={`Good morning, ${CURRENT_INSPECTOR.name}`}
        subtitle={
          mineCount > 0
            ? `${mineCount} of the ${entries.length} properties in the territory are assigned to you.`
            : `${entries.length} properties in the territory.`
        }
        meta={
          <>
            <StatusBadge tone="neutral">
              <UserCheck size={12} />
              {CURRENT_INSPECTOR.role}
            </StatusBadge>
            <StatusBadge tone="neutral">{CURRENT_INSPECTOR.badge}</StatusBadge>
          </>
        }
        actions={
          <button type="button" className="btn btn-ghost" onClick={onOpenSearch}>
            <Search size={15} />
            Find a property
          </button>
        }
      />

      <div className="stat-grid">
        <StatCard
          label="Code Red"
          value={codeRed}
          delta={codeRed > 0 ? 'Dispatch within 10 days' : 'None outstanding'}
          deltaTone={codeRed > 0 ? 'down' : 'flat'}
          tone={codeRed > 0 ? 'danger' : 'ok'}
          icon={<ShieldAlert size={16} />}
          help="Properties scored CRITICAL — the top of the triage order."
        />
        <StatCard
          label="Needs Review"
          value={needsReview}
          delta="Awaiting a determination"
          tone={needsReview > 0 ? 'warn' : 'ok'}
          icon={<AlertTriangle size={16} />}
        />
        <StatCard
          label="Pending assessment"
          value={pendingCount}
          delta="Never assessed"
          icon={<Inbox size={16} />}
          help="Counted apart from low risk: never assessed is an open question, not a clear result."
        />
        <StatCard
          label="Assigned to me"
          value={mineCount}
          delta="Awaiting your determination"
          icon={<ClipboardList size={16} />}
        />
      </div>

      {batchJob && progress && (
        <BatchPanel
          job={batchJob}
          progress={progress}
          onCancel={onCancelBatch}
          onDismiss={onDismissBatch}
        />
      )}

      <SectionCard
        title="Assessment Queue"
        subtitle="Every property in the service territory, ranked by triage priority"
        icon={<ClipboardList size={16} />}
        actions={
          <div className="scard-actionrow">
            <button
              type="button"
              className="btn btn-primary"
              onClick={runVisible}
              disabled={runnable.length === 0 || batchRunning}
              title={
                batchRunning
                  ? 'A territory run is already in progress'
                  : 'Assesses every property currently shown — narrow the view first to run fewer'
              }
            >
              <Play size={15} />
              {runnable.length === 1 ? 'Assess 1 property' : `Assess ${runnable.length} properties`}
            </button>
            <StatusBadge tone="info">{visible.length} shown</StatusBadge>
            <div className="queue-scope" role="group" aria-label="Queue scope">
              <button
                type="button"
                className={clsx('queue-scope-btn', scope === 'all' && 'is-active')}
                onClick={() => {
                  setScope('all');
                  setPage(0);
                }}
              >
                Territory ({entries.length})
              </button>
              <button
                type="button"
                className={clsx('queue-scope-btn', scope === 'mine' && 'is-active')}
                onClick={() => {
                  setScope('mine');
                  setPage(0);
                }}
              >
                Mine ({mineCount})
              </button>
            </div>
          </div>
        }
      >
        <div className="explorer-controls">
          <div className="explorer-search">
            <Search size={15} aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                startTransition(() => setPage(0));
              }}
              placeholder="Search address, parcel, district, owner or trigger"
              aria-label="Search the assessment queue"
              className="input-focus"
            />
            {(isPending || query !== deferredQuery) && (
              <Loader2 size={14} className="spin explorer-busy" aria-hidden="true" />
            )}
          </div>

          <label className="explorer-select">
            Scope
            <select
              value={scopeFilter}
              onChange={(e) => {
                setScopeFilter(e.target.value as ScopeBand | 'any');
                setPage(0);
              }}
              className="input-focus"
            >
              <option value="any">All property types</option>
              <option value="residential">{SCOPE_LABEL.residential}</option>
              <option value="multi-residential">{SCOPE_LABEL['multi-residential']}</option>
              <option value="out-of-scope">{SCOPE_LABEL['out-of-scope']}</option>
            </select>
          </label>
        </div>

        <div className="explorer-filters" role="group" aria-label="Queue buckets">
          {QUEUE_BUCKETS.map((b) => (
            <button
              key={b.key}
              type="button"
              className={clsx(
                'filterchip',
                bucket === b.key && 'is-active',
                b.key === 'code-red' && 'is-codered'
              )}
              onClick={() => {
                setBucket(b.key);
                setPage(0);
              }}
              aria-pressed={bucket === b.key}
            >
              {b.label}
              <span className="filterchip-n mono">{counts[b.key]}</span>
            </button>
          ))}
        </div>

        {rows.length === 0 ? (
          <div className="emptystate">
            <Inbox size={26} />
            <p className="emptystate-title">Nothing in this view</p>
            <p className="emptystate-text">
              Clear the search, choose a different bucket, or widen the scope filter.
            </p>
          </div>
        ) : (
          <div className="tablewrap">
            <table className="dt dt-rows queue-table">
              <caption className="sr-only">
                Properties in the service territory, ranked by triage priority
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
                  <th>Why it is queued</th>
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {rows.map(({ property, item }) => (
                  <QueueRow
                    key={property.id}
                    property={property}
                    item={item}
                    runStatus={batchJob?.runs[property.id]?.status ?? null}
                    onOpen={() => onOpenProperty(property.id)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}

        {visible.length > PAGE_SIZES[0] && (
          <nav className="pager" aria-label="Queue pages">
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
                    setPageSize(Number(e.target.value));
                    setPage(0);
                  }}
                  className="input-focus"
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
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={current === 0}
                aria-label="Previous page"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="mono">
                {current + 1} / {pageCount}
              </span>
              <button
                type="button"
                className="pager-step"
                onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                disabled={current >= pageCount - 1}
                aria-label="Next page"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </nav>
        )}
      </SectionCard>

      <div className="search-grid">
        <SectionCard title="Recently opened" icon={<Clock size={16} />}>
          {recent.length === 0 ? (
            <p className="scard-note">No recent activity.</p>
          ) : (
            <div className="resultlist">
              {recent.map((p) => (
                <MiniRow
                  key={p.id}
                  property={p}
                  onOpen={() => onOpenProperty(p.id)}
                  onToggleSave={onToggleSave}
                />
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Saved properties" icon={<Bookmark size={16} />}>
          {saved.length === 0 ? (
            <p className="scard-note">Nothing saved — use the star on any property.</p>
          ) : (
            <div className="resultlist">
              {saved.map((p) => (
                <MiniRow
                  key={p.id}
                  property={p}
                  onOpen={() => onOpenProperty(p.id)}
                  onToggleSave={onToggleSave}
                />
              ))}
            </div>
          )}
        </SectionCard>
      </div>
    </>
  );
};

// ---------------------------------------------------------------------------

/**
 * Progress for a territory run.
 *
 * Two things it says out loud rather than implying:
 *
 *   - Stopping lets running parcels finish. The vision services do not accept a
 *     cancellation, so those calls complete and are charged either way. A
 *     control labelled "Cancel" that cannot cancel is worse than an honest one.
 *   - Results are SCORED, not determined. Nothing in a batch has been reviewed,
 *     so every parcel it touches lands in Needs Review and still needs an
 *     inspector to open it.
 */
const BatchPanel = ({
  job,
  progress,
  onCancel,
  onDismiss,
}: {
  job: BatchJob;
  progress: BatchProgress;
  onCancel: () => void;
  onDismiss: () => void;
}) => {
  const running = job.status === 'running';
  const pct = progress.total > 0 ? Math.round((progress.settled / progress.total) * 100) : 0;
  const attention = orderedRuns(job).filter((r) => r.status === 'failed');

  return (
    <SectionCard
      title={running ? 'Assessment run in progress' : 'Assessment run complete'}
      subtitle={
        running
          ? 'Properties are assessed a few at a time. You can keep working — opening a property will not interrupt the run.'
          : 'Every property scored below is awaiting review. Open one to record a determination.'
      }
      icon={running ? <Loader2 size={16} className="spin" /> : <ClipboardList size={16} />}
      actions={
        running ? (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onCancel}
            disabled={job.cancelRequested}
          >
            <X size={15} />
            {job.cancelRequested ? 'Stopping…' : 'Stop'}
          </button>
        ) : (
          <button type="button" className="btn btn-ghost" onClick={onDismiss}>
            Dismiss
          </button>
        )
      }
    >
      <div
        className="batch-bar"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span className="batch-bar-fill" style={{ width: `${pct}%` }} />
      </div>

      <div className="batch-counts">
        <span className="batch-count">
          <b className="mono">
            {progress.settled}/{progress.total}
          </b>{' '}
          complete
        </span>
        {progress.running > 0 && (
          <span className="batch-count">
            <b className="mono">{progress.running}</b> assessing
          </span>
        )}
        {progress.queued > 0 && (
          <span className="batch-count">
            <b className="mono">{progress.queued}</b> waiting
          </span>
        )}
        {progress.failed > 0 && (
          <span className="batch-count is-bad">
            <b className="mono">{progress.failed}</b> failed
          </span>
        )}
        {progress.cancelled > 0 && (
          <span className="batch-count">
            <b className="mono">{progress.cancelled}</b> not started
          </span>
        )}
      </div>

      {job.cancelRequested && running && (
        <p className="batch-note">
          Properties already being assessed will finish — they cannot be recalled once sent.
        </p>
      )}

      {attention.length > 0 && (
        <div className="batch-fails">
          {attention.map((run) => (
            <p key={run.propertyId} className="batch-fail">
              <span className="batch-fail-addr">{run.address}</span>
              <span className="batch-fail-why">{run.error ?? 'Assessment failed'}</span>
            </p>
          ))}
        </div>
      )}
    </SectionCard>
  );
};

const QueueRow = ({
  property,
  item,
  runStatus,
  onOpen,
}: {
  property: PropertyRecord;
  item: QueueItem | undefined;
  runStatus: BatchRunStatus | null;
  onOpen: () => void;
}) => {
  const band = priorityBand(property);
  const scope = scopeBand(property);
  return (
    <tr
      className={clsx('is-clickable', runStatus === 'running' && 'is-assessing')}
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <td>
        <span className={clsx('prioband', `is-${band}`)}>{PRIORITY_LABEL[band]}</span>
      </td>
      <td>
        <span className="cell-strong">
          {property.address}
          {runStatus === 'running' && (
            <Loader2 size={12} className="spin queue-runmark" aria-label="Assessment running" />
          )}
        </span>
        <span className="cell-sub mono">{property.parcelNumber}</span>
      </td>
      <td>
        {/*
          Out-of-scope is muted rather than hidden. The client assesses
          non-residential under a separate programme, so those rows are context
          rather than work — but dropping parcels a customer supplied would be
          its own kind of wrong.
        */}
        <span className={clsx('scopetag', scope === 'out-of-scope' && 'is-out')}>
          {SCOPE_LABEL[scope]}
        </span>
      </td>
      <td>
        <AssessmentStatusBadge status={property.assessmentStatus} />
      </td>
      <td>
        {property.riskTier ? (
          <RiskBadge tier={property.riskTier} disposition={property.disposition} />
        ) : (
          <span className="text-muted-dim">—</span>
        )}
      </td>
      <td>
        {item ? (
          <span className={clsx('queue-age mono', item.ageDays >= 5 && 'is-old')}>
            {item.ageDays}d
          </span>
        ) : (
          <span className="text-muted-dim">—</span>
        )}
      </td>
      <td className="text-soft queue-trigger">
        {item?.trigger ?? <span className="text-muted-dim">Not yet triaged</span>}
      </td>
      <td className="cell-go">
        <ArrowRight size={14} />
      </td>
    </tr>
  );
};

const MiniRow = ({
  property,
  onOpen,
  onToggleSave,
}: {
  property: PropertyRecord;
  onOpen: () => void;
  onToggleSave: (id: string) => void;
}) => (
  <div className="prow">
    <button type="button" className="prow-main" onClick={onOpen}>
      <span className="prow-body">
        <span className="prow-address">{property.address}</span>
        <span className="prow-meta">
          <span className="mono">{property.parcelNumber}</span>
          <span>{property.waterDistrict}</span>
        </span>
      </span>
      <span className="prow-badges">
        {property.riskTier && <RiskBadge tier={property.riskTier} disposition={property.disposition} />}
        <AssessmentStatusBadge status={property.assessmentStatus} />
      </span>
    </button>
    <button
      type="button"
      className={clsx('prow-save', property.saved && 'is-saved')}
      onClick={() => onToggleSave(property.id)}
      aria-pressed={property.saved}
      title={property.saved ? 'Remove from saved' : 'Save property'}
    >
      <Star size={15} />
    </button>
  </div>
);
