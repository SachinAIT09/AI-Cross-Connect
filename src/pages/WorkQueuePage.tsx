import { useMemo, useState } from 'react';
import { clsx } from 'clsx';
import {
  AlertTriangle,
  ArrowRight,
  Bookmark,
  CalendarClock,
  ClipboardList,
  Clock,
  Inbox,
  Search,
  Star,
  UserCheck,
} from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { SectionCard } from '../components/ui/SectionCard';
import { StatCard } from '../components/ui/StatCard';
import { AssessmentStatusBadge, RiskBadge, StatusBadge } from '../components/ui/StatusBadge';
import { CURRENT_INSPECTOR, WORK_QUEUE } from '../data/demoData';
import type { PropertyRecord, QueueItem, RiskTier } from '../types/platform';

const RISK_RANK: Record<RiskTier, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

type Scope = 'mine' | 'all';

interface WorkQueuePageProps {
  properties: PropertyRecord[];
  recentIds: string[];
  onOpenProperty: (id: string) => void;
  onToggleSave: (id: string) => void;
  onOpenSearch: () => void;
}

/**
 * The landing surface.
 *
 * A cross-connection programme does not begin with an inspector guessing which
 * address to look up — a batch runs across the service area and produces a
 * prioritised worklist. This is that worklist, and it is why the former
 * "Property Search" stage no longer exists: the software should be telling the
 * inspector what to work on.
 */
export const WorkQueuePage = ({
  properties,
  recentIds,
  onOpenProperty,
  onToggleSave,
  onOpenSearch,
}: WorkQueuePageProps) => {
  const [scope, setScope] = useState<Scope>('mine');
  const [tier, setTier] = useState<RiskTier | 'ALL'>('ALL');

  const byId = useMemo(
    () => Object.fromEntries(properties.map((p) => [p.id, p])) as Record<string, PropertyRecord>,
    [properties]
  );

  const mine = WORK_QUEUE.filter((q) => q.assignedTo === CURRENT_INSPECTOR.name);
  const scoped = scope === 'mine' ? mine : WORK_QUEUE;

  const visible = useMemo(
    () =>
      [...scoped]
        .filter((q) => tier === 'ALL' || q.priority === tier)
        .sort(
          (a, b) => RISK_RANK[b.priority] - RISK_RANK[a.priority] || b.ageDays - a.ageDays
        ),
    [scoped, tier]
  );

  const critical = scoped.filter((q) => q.priority === 'CRITICAL').length;
  const overdueSoon = scoped.filter((q) => q.ageDays >= 5).length;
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
          mine.length > 0
            ? `You have ${mine.length} propert${mine.length === 1 ? 'y' : 'ies'} awaiting review.`
            : 'Your queue is clear.'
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
          label="Assigned to me"
          value={mine.length}
          delta="Awaiting your determination"
          icon={<Inbox size={16} />}
        />
        <StatCard
          label="Critical priority"
          value={critical}
          delta={critical > 0 ? 'Dispatch within 10 days' : 'None outstanding'}
          deltaTone={critical > 0 ? 'down' : 'flat'}
          tone={critical > 0 ? 'danger' : 'ok'}
          icon={<AlertTriangle size={16} />}
        />
        <StatCard
          label="Ageing 5+ days"
          value={overdueSoon}
          delta="Approaching the review window"
          tone={overdueSoon > 0 ? 'warn' : 'ok'}
          icon={<Clock size={16} />}
        />
        <StatCard
          label="Queue total"
          value={WORK_QUEUE.length}
          delta="Across all inspectors"
          icon={<ClipboardList size={16} />}
        />
      </div>

      <SectionCard
        title="Review Queue"
        subtitle="Ranked by hazard priority, then by how long it has been waiting"
        icon={<ClipboardList size={16} />}
        actions={
          <div className="scard-actionrow">
            <div className="queue-scope" role="group" aria-label="Queue scope">
              <button
                type="button"
                className={clsx('queue-scope-btn', scope === 'mine' && 'is-active')}
                onClick={() => setScope('mine')}
              >
                Mine ({mine.length})
              </button>
              <button
                type="button"
                className={clsx('queue-scope-btn', scope === 'all' && 'is-active')}
                onClick={() => setScope('all')}
              >
                All ({WORK_QUEUE.length})
              </button>
            </div>
            <select
              value={tier}
              onChange={(e) => setTier(e.target.value as RiskTier | 'ALL')}
              className="input-focus"
              aria-label="Filter by priority"
            >
              <option value="ALL">All priorities</option>
              <option value="CRITICAL">Critical</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>
          </div>
        }
        flush
      >
        {visible.length === 0 ? (
          <div className="emptystate" style={{ margin: '1.25rem' }}>
            <Inbox size={26} />
            <p className="emptystate-title">Nothing in this view</p>
            <p className="emptystate-text">Change the scope or priority filter to see more.</p>
          </div>
        ) : (
          <div className="tablewrap">
            <table className="dt dt-rows queue-table">
              <caption className="sr-only">
                Properties awaiting review, ranked by hazard priority then by time waiting
              </caption>
              <thead>
                <tr>
                  <th>Priority</th>
                  <th>Property</th>
                  <th>Why it is queued</th>
                  <th>Assigned</th>
                  <th>Waiting</th>
                  <th>Due</th>
                  <th>State</th>
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {visible.map((q) => (
                  <QueueRow
                    key={q.id}
                    item={q}
                    property={byId[q.propertyId]}
                    onOpen={() => onOpenProperty(q.propertyId)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <div className="search-grid">
        <SectionCard title="Recently opened" icon={<Clock size={16} />}>
          {recent.length === 0 ? (
            <p className="scard-note">No recent activity.</p>
          ) : (
            <div className="resultlist">
              {recent.map((p) => (
                <MiniRow key={p.id} property={p} onOpen={() => onOpenProperty(p.id)} onToggleSave={onToggleSave} />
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
                <MiniRow key={p.id} property={p} onOpen={() => onOpenProperty(p.id)} onToggleSave={onToggleSave} />
              ))}
            </div>
          )}
        </SectionCard>
      </div>
    </>
  );
};

// ---------------------------------------------------------------------------

const QueueRow = ({
  item,
  property,
  onOpen,
}: {
  item: QueueItem;
  property: PropertyRecord | undefined;
  onOpen: () => void;
}) => (
  <tr
    className="is-clickable"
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
      <RiskBadge tier={item.priority} />
    </td>
    <td>
      <span className="cell-strong">{property?.address ?? item.propertyId}</span>
      <span className="cell-sub mono">{property?.parcelNumber ?? ''}</span>
    </td>
    <td className="text-soft queue-trigger">{item.trigger}</td>
    <td className="text-soft">{item.assignedTo}</td>
    <td>
      <span className={clsx('queue-age mono', item.ageDays >= 5 && 'is-old')}>
        {item.ageDays}d
      </span>
    </td>
    <td className="mono text-soft">{item.dueOn}</td>
    <td>
      <span className="queue-state">
        <CalendarClock size={11} />
        {item.state}
      </span>
    </td>
    <td className="cell-go">
      <ArrowRight size={14} />
    </td>
  </tr>
);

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
        {property.riskTier && <RiskBadge tier={property.riskTier} />}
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
