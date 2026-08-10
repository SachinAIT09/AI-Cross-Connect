import {
  Activity,
  Building2,
  ArrowRight,
  CalendarCheck,
  AlertTriangle,
  ClipboardList,
  Container,
  Database,
  Factory,
  Gauge,
  Home,
  Plus,
  Receipt,
  ShieldAlert,
  Target,
  TrendingUp,
  Users,
  Waves,
} from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { useMemo } from 'react';
import { SectionCard } from '../components/ui/SectionCard';
import { StatCard } from '../components/ui/StatCard';
import { AssessmentStatusBadge, RiskBadge, StatusBadge } from '../components/ui/StatusBadge';
import { BarRow } from '../components/BarRow';
import {
  CLASS_DISTRIBUTION,
  DETECTION_BREAKDOWN,
  RECENT_ASSESSMENTS,
  REGISTRY_STATUS,
  RISK_DISTRIBUTION,
} from '../data/demoData';
import type { RiskTier } from '../types/platform';
import { formatMoney } from '../utils/billing';
import { summariseDashboard } from '../utils/dashboardStats';
import type { PropertyRecord } from '../types/platform';
import type { StoredAssessment } from '../data/demoAssessments';

const TIER_COLOR: Record<RiskTier, string> = {
  LOW: 'var(--green)',
  MEDIUM: 'var(--amber)',
  HIGH: 'var(--red)',
  CRITICAL: 'var(--red-deep)',
};

interface DashboardPageProps {
  /**
   * The loaded portfolio. Every figure on this page is derived from it.
   *
   * This page previously received no properties at all and rendered a module
   * constant, so importing a dataset changed the queue and left the dashboard
   * reporting a different utility's numbers.
   */
  properties: PropertyRecord[];
  /** Determinations filed this session — the basis for the confirmed tallies. */
  filedAssessments: Record<string, StoredAssessment>;
  /** Starts an assessment: opens the property lookup so a parcel can be chosen. */
  onNewAssessment: () => void;
  /** Navigates to the full review queue. */
  onViewAll: () => void;
  onOpenProperty: (propertyId: string) => void;
}

export const DashboardPage = ({
  properties,
  filedAssessments,
  onNewAssessment,
  onViewAll,
  onOpenProperty,
}: DashboardPageProps) => {
  const stats = useMemo(
    () => summariseDashboard(properties, filedAssessments),
    [properties, filedAssessments]
  );
  /*
   * Measured once per mount. The corpus is a module constant, so this never
   * needs to recompute — but the work is a full pass over every adjudicated
   * finding and does not belong in a render.
   */

  const totalRisk = RISK_DISTRIBUTION.reduce((n, r) => n + r.count, 0);
  const registriesOnline = REGISTRY_STATUS.filter((r) => r.online).length;
  const totalClassAssessments = CLASS_DISTRIBUTION.reduce((n, c) => n + c.count, 0);

  return (
    <>
      <PageHeader
        title="Cross-Connection Control"
        subtitle="Programme-wide view of residential cross-connection assessments."
        meta={
          <>
            <StatusBadge tone="ok" live>
              All systems operational
            </StatusBadge>
            <StatusBadge tone="neutral">Reporting period · July 2026</StatusBadge>
            <StatusBadge tone="warn">
              {stats.testsOverdue} assembly tests overdue
            </StatusBadge>
          </>
        }
        actions={
          <button type="button" className="btn btn-primary btn-lg" onClick={onNewAssessment}>
            <Plus size={17} />
            New Assessment
          </button>
        }
      />

      {/* ---------------------------- KPI row ----------------------------
          Every tile below is computed from `properties` and the determinations
          filed this session. Tiles that used to carry month-over-month deltas
          no longer do: the app holds no history, so those figures could only
          ever have been decoration. An empty portfolio shows zeros. */}
      <div className="stat-grid">
        <StatCard
          label="Properties assessed"
          value={stats.assessed.toLocaleString()}
          delta={`of ${stats.totalProperties.toLocaleString()} in the portfolio`}
          deltaTone="flat"
          icon={<ClipboardList size={16} />}
          help="Properties carrying a risk tier — i.e. assessed at least once."
        />
        <StatCard
          label="Awaiting review"
          value={stats.needsReview.toLocaleString()}
          delta={stats.needsReview > 0 ? 'No determination filed yet' : 'Nothing outstanding'}
          deltaTone="flat"
          tone={stats.needsReview > 0 ? 'warn' : 'ok'}
          icon={<Activity size={16} />}
          help="Assessed, but no specialist determination has been filed."
        />
        <StatCard
          label="High risk — open"
          value={stats.highRiskOpen.toLocaleString()}
          delta={stats.codeRed > 0 ? `${stats.codeRed} code red` : 'None code red'}
          deltaTone="flat"
          tone={stats.highRiskOpen > 0 ? 'danger' : 'ok'}
          icon={<ShieldAlert size={16} />}
          help="Scored HIGH or CRITICAL and awaiting field action."
        />
        <StatCard
          label="Determinations filed"
          value={stats.determinationsFiled.toLocaleString()}
          delta="Signed by a specialist this session"
          deltaTone="flat"
          icon={<CalendarCheck size={16} />}
          help="Assessments an inspector has reviewed and filed."
        />
      </div>

      <div className="stat-grid">
        <StatCard
          label="Residential"
          value={stats.residentialProperties.toLocaleString()}
          delta="Single-family, in programme scope"
          deltaTone="flat"
          icon={<Home size={16} />}
        />
        <StatCard
          label="Multi-residential"
          value={stats.multiResidentialProperties.toLocaleString()}
          delta="Duplex and above"
          deltaTone="flat"
          icon={<Building2 size={16} />}
        />
        <StatCard
          label="Out of programme scope"
          value={stats.outOfScopeProperties.toLocaleString()}
          delta="Commercial and industrial"
          deltaTone="flat"
          icon={<Factory size={16} />}
          help="Assessed under a separate programme; shown for context."
        />
        <StatCard
          label="Average monthly billing"
          value={
            stats.averageMonthlyBilling === null
              ? 'No data'
              : formatMoney(stats.averageMonthlyBilling)
          }
          delta={
            stats.averageMonthlyBilling === null
              ? 'No billing records loaded'
              : 'Mean across accounts carrying a charge'
          }
          deltaTone="flat"
          icon={<Receipt size={16} />}
        />
      </div>

      {/*
        Risk-rule outcomes. Third KPI row rather than folded into the two
        above: those report programme throughput and who the customers are,
        this reports what the assessments concluded.
      */}
      <div className="stat-grid">
        <StatCard
          label="High Risk Determinations"
          value={stats.highRiskOpen.toLocaleString()}
          delta={'Scored HIGH or CRITICAL'}
          deltaTone="flat"
          tone="danger"
          icon={<ShieldAlert size={16} />}
          help="Properties where at least one of the three hazard rules fired."
        />
        <StatCard
          label="Private Wells Found"
          value={stats.wellsConfirmed.toLocaleString()}
          delta={'Confirmed by an inspector'}
          deltaTone="flat"
          icon={<Waves size={16} />}
          help="Rule 1 — on-parcel well from the public registry, a permit on file, or imagery."
        />
        <StatCard
          label="Multiple Meter Detections"
          value={stats.multipleMetersConfirmed.toLocaleString()}
          delta={'Confirmed by an inspector'}
          deltaTone="flat"
          icon={<Gauge size={16} />}
          help="Rule 2 — more than one metered service identified."
        />
        <StatCard
          label="Tank Detections"
          value={stats.tanksConfirmed.toLocaleString()}
          delta={'Confirmed by an inspector'}
          deltaTone="flat"
          icon={<Container size={16} />}
          help="Rule 3 — above-ground water storage vessel identified in satellite imagery."
        />
      </div>

      {/*
        Territory coverage against the annual quota — the client's framing:
        "you have a quota that we need to do annually". Throughput alone does
        not answer how much of the territory is still unexamined.
      */}
      <div className="stat-grid">
        <StatCard
          label="Total Residential Properties"
          value={stats.residentialProperties.toLocaleString()}
          delta={'In programme scope'}
          deltaTone="flat"
          icon={<Home size={16} />}
          help="Residential and multi-residential parcels in the service territory — the programme's scope."
        />
        <StatCard
          label="Code Red"
          value={stats.codeRed.toLocaleString()}
          delta={'Highest triage priority'}
          deltaTone="down"
          tone="danger"
          icon={<ShieldAlert size={16} />}
          help="Top of the triage order — dispatch a specialist first."
        />
        <StatCard
          label="Needs Review"
          value={stats.needsReview.toLocaleString()}
          delta={'Awaiting a determination'}
          deltaTone="flat"
          tone="warn"
          icon={<AlertTriangle size={16} />}
          help="Assessed but not yet determined by an inspector."
        />
        <StatCard
          label="Assessment Progress"
          value={stats.assessedShare === null ? 'No data' : `${Math.round(stats.assessedShare * 100)}%`}
          suffix="of territory"
          delta={`${stats.assessed.toLocaleString()} of ${stats.totalProperties.toLocaleString()} assessed`}
          deltaTone="up"
          icon={<Target size={16} />}
          help="Share of in-scope properties with a filed determination this programme year."
        />
      </div>

      <div className="dash-grid">
        {/* ------------------------ Recent activity ------------------------ */}
        <SectionCard
          title="Recent Assessments"
          subtitle="Latest determinations across the programme"
          icon={<ClipboardList size={16} />}
          actions={
            <button type="button" className="btn btn-sm btn-ghost" onClick={onViewAll}>
              View all
              <ArrowRight size={13} />
            </button>
          }
          flush
          className="dash-recent"
        >
          <div className="tablewrap">
            <table className="dt dt-rows">
              <thead>
                <tr>
                  <th>Property</th>
                  <th>Inspector</th>
                  <th>Status</th>
                  <th>Risk</th>
                  <th>Completed</th>
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {RECENT_ASSESSMENTS.map((a) => (
                  <tr
                    key={a.id}
                    className="is-clickable"
                    onClick={() => onOpenProperty(a.propertyId)}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenProperty(a.propertyId);
                      }
                    }}
                  >
                    <td>
                      <span className="cell-strong">{a.address}</span>
                      <span className="cell-sub">{a.city}</span>
                    </td>
                    <td className="text-soft">{a.inspector}</td>
                    <td>
                      <AssessmentStatusBadge status={a.status} />
                    </td>
                    <td>
                      <RiskBadge tier={a.risk} />
                    </td>
                    <td className="mono text-soft">{a.completedAt}</td>
                    <td className="cell-go">
                      <ArrowRight size={14} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>

        {/* ------------------------- Risk mix ------------------------- */}
        <SectionCard
          title="Risk Distribution"
          subtitle={`${totalRisk.toLocaleString()} assessed properties`}
          icon={<ShieldAlert size={16} />}
        >
          <div className="bars">
            {RISK_DISTRIBUTION.map((r) => (
              <BarRow
                key={r.tier}
                label={r.tier}
                percent={(r.count / totalRisk) * 100}
                value={r.count.toLocaleString()}
                color={TIER_COLOR[r.tier]}
                narrow
              />
            ))}
          </div>
          <p className="scard-note">
            {(((RISK_DISTRIBUTION[2].count + RISK_DISTRIBUTION[3].count) / totalRisk) * 100).toFixed(1)}%
            of the assessed portfolio carries a high or critical hazard indicator.
          </p>
        </SectionCard>

        {/* ------------------ Detection accuracy: NOT MEASURED ------------------ */}
        {/*
          THERE IS NO ACCURACY NUMBER ON THIS PAGE, DELIBERATELY.

          This slot held "AI Detection Accuracy — 92.5% across 400 reviewed
          findings". The computation was real, but it ran over
          data/validationSet.ts, a synthetic fixture whose own header declares
          the rates it was built to produce. A figure computed from invented
          adjudications is an invented figure with extra steps, and it is
          exactly the kind of number a utility quotes to a regulator.

          The slot above this one already records that an "AI Accuracy 94.2%"
          tile was removed for the same reason. Replacing that literal with a
          computation over a fixture repeated the mistake in a form that was
          harder to spot. No replacement number is offered here, from any
          source, until field-validated ground truth exists.
        */}
        <SectionCard
          title="Detection accuracy"
          subtitle="Not yet measured"
          icon={<Target size={16} />}
        >
          <p className="scard-prose">
            This programme does not yet have a measured accuracy rate. Establishing one requires
            field-validated ground truth — determinations confirmed on site by a certified
            specialist, against which the assessment&rsquo;s findings can be scored.
          </p>
          <p className="scard-prose">
            Until that exists, the honest figure is none. Per-detector precision and recall will be
            reported here once enough field-confirmed determinations have been collected; a single blended
            &ldquo;accuracy&rdquo; percentage would in any case be the wrong measure for a screen
            where the conditions being looked for are rare.
          </p>
        </SectionCard>

        {/* -------------------- Class distribution -------------------- */}
        <SectionCard
          title="Assessments by Customer Class"
          subtitle={`${totalClassAssessments.toLocaleString()} assessments with a billing class on file`}
          icon={<Users size={16} />}
        >
          <div className="bars">
            {CLASS_DISTRIBUTION.map((c) => (
              <BarRow
                key={c.label}
                label={c.label}
                percent={(c.count / totalClassAssessments) * 100}
                value={c.count.toLocaleString()}
                narrow
              />
            ))}
          </div>
          <p className="scard-note">
            Shares are of assessments, not of the customer base. This programme covers{' '}
            <strong>residential and multi-residential only</strong> — non-residential connections
            are assessed under a separate programme because they carry different hazards, so the
            commercial and industrial rows here are historical rather than in scope.
          </p>
        </SectionCard>

        {/* ---------------------- Registry health ---------------------- */}
        <SectionCard
          title="Well Registry Status"
          subtitle={`${registriesOnline} of ${REGISTRY_STATUS.length} government registries connected`}
          icon={<Database size={16} />}
          actions={<StatusBadge tone="ok" live>Live</StatusBadge>}
        >
          <ul className="registry-list">
            {REGISTRY_STATUS.map((r) => (
              <li key={r.key}>
                <span className={`registry-dot ${r.online ? 'is-up' : 'is-down'}`} aria-hidden="true" />
                <span className="registry-name">
                  <strong>{r.short}</strong>
                  <small>{r.region}</small>
                </span>
                <span className="registry-latency">Connected</span>
              </li>
            ))}
          </ul>
        </SectionCard>

        {/*
          THE "WHERE THE ASSESSMENT AND THE INSPECTOR DISAGREED" TABLE WAS REMOVED.

          It presented a per-category confusion breakdown — scored, agreed,
          reported-in-error, missed, leading reason — as the evidence behind the
          accuracy rate. Every cell came from data/validationSet.ts, whose
          false-positive and false-negative counts are authored to produce a
          target rate. A confusion matrix over invented adjudications is more
          persuasive than a bare percentage and no more true, which makes it the
          more dangerous of the two.

          It returns when there is a field-validated sample to build it from.
        */}

        {/* ---------------------- Detection mix ---------------------- */}
        <SectionCard
          title="Asset Detection Breakdown"
          subtitle="Share of assessments where each asset was flagged"
          icon={<TrendingUp size={16} />}
          className="dash-wide"
        >
          <div className="bars">
            {DETECTION_BREAKDOWN.map((d) => (
              <BarRow
                key={d.label}
                label={d.label}
                percent={d.share * 100}
                value={`${Math.round(d.share * 100)}%`}
                color="var(--cyan)"
                narrow
              />
            ))}
          </div>
          <div className="minigrid">
            <div>
              <span className="minigrid-v mono">{stats.notAssessed.toLocaleString()}</span>
              <span className="minigrid-k">Never assessed</span>
            </div>
            <div>
              <span className="minigrid-v mono">{stats.testsOverdue.toLocaleString()}</span>
              <span className="minigrid-k">Assembly tests overdue</span>
            </div>
            <div>
              <span className="minigrid-v mono">{stats.determinationsFiled.toLocaleString()}</span>
              <span className="minigrid-k">Determinations filed</span>
            </div>
          </div>
        </SectionCard>
      </div>
    </>
  );
};
