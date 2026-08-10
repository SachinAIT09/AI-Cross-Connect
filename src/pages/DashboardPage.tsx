import {
  Activity,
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
import type { FindingCategory } from '../types/assessment';
import { computeAccuracy, formatRate, leadingReason } from '../utils/accuracy';
import { REVIEWED_FINDINGS } from '../data/validationSet';
import { SectionCard } from '../components/ui/SectionCard';
import { StatCard } from '../components/ui/StatCard';
import { Sparkline } from '../components/ui/Sparkline';
import { AssessmentStatusBadge, RiskBadge, StatusBadge } from '../components/ui/StatusBadge';
import { BarRow } from '../components/BarRow';
import {
  CLASS_DISTRIBUTION,
  DASHBOARD_STATS,
  DETECTION_BREAKDOWN,
  RECENT_ASSESSMENTS,
  REGISTRY_STATUS,
  RISK_DISTRIBUTION,
  THROUGHPUT_TREND,
} from '../data/demoData';
import type { RiskTier } from '../types/platform';
import { formatMoney } from '../utils/billing';

const TIER_COLOR: Record<RiskTier, string> = {
  LOW: 'var(--green)',
  MEDIUM: 'var(--amber)',
  HIGH: 'var(--red)',
  CRITICAL: 'var(--red-deep)',
};

interface DashboardPageProps {
  /** Starts an assessment: opens the property lookup so a parcel can be chosen. */
  onNewAssessment: () => void;
  /** Navigates to the full review queue. */
  onViewAll: () => void;
  onOpenProperty: (propertyId: string) => void;
}

/*
 * Short labels for the accuracy bars. CATEGORY_LABELS is the canonical name
 * and rides along as the row tooltip; "Backflow Prevention Assemblies" set as
 * a bar label wraps the track onto two lines.
 */
const ACCURACY_BAR_LABELS: Record<FindingCategory, string> = {
  wells: 'Private wells',
  meters: 'Multiple meters',
  tanks: 'Storage tanks',
  backflowAssemblies: 'Backflow assemblies',
};

export const DashboardPage = ({
  onNewAssessment,
  onViewAll,
  onOpenProperty,
}: DashboardPageProps) => {
  /*
   * Measured once per mount. The corpus is a module constant, so this never
   * needs to recompute — but the work is a full pass over every adjudicated
   * finding and does not belong in a render.
   */
  const accuracy = useMemo(() => computeAccuracy(REVIEWED_FINDINGS), []);
  const withheld = accuracy.overall.excluded.pending + accuracy.overall.excluded.field_visit;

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
              {DASHBOARD_STATS.testsOverdue} assembly tests overdue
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

      {/* ---------------------------- KPI row ---------------------------- */}
      <div className="stat-grid">
        <StatCard
          label="Total Assessments"
          value={DASHBOARD_STATS.totalAssessments.toLocaleString()}
          delta={`${DASHBOARD_STATS.totalDelta} vs. last month`}
          deltaTone="up"
          icon={<ClipboardList size={16} />}
          help="All assessments recorded in the programme to date."
          chart={<Sparkline values={THROUGHPUT_TREND} label="Weekly assessment throughput" />}
        />
        <StatCard
          label="Pending Reviews"
          value={DASHBOARD_STATS.pendingReviews}
          delta={DASHBOARD_STATS.pendingDelta}
          deltaTone="flat"
          tone="warn"
          icon={<Activity size={16} />}
          help="Assessments where the AI has run but no specialist determination has been filed."
        />
        <StatCard
          label="High Risk — Open"
          value={DASHBOARD_STATS.highRiskProperties}
          delta={DASHBOARD_STATS.highRiskDelta}
          deltaTone="up"
          tone="danger"
          icon={<ShieldAlert size={16} />}
          help="Properties scored HIGH or CRITICAL by the risk engine and awaiting field action."
        />
        {/*
          This slot previously held an "AI Accuracy 94.2%" tile. It was an
          invented figure in the largest type on the page — nothing in this
          system measures model accuracy, and a number like that gets quoted
          back at you. Replaced with throughput, which is real programme
          reporting and needs no defending.
        */}
        <StatCard
          label="Assessments This Month"
          value={DASHBOARD_STATS.assessmentsThisMonth}
          delta={DASHBOARD_STATS.monthDelta}
          deltaTone="up"
          icon={<CalendarCheck size={16} />}
          help="Determinations filed in the current reporting period."
          chart={<Sparkline values={THROUGHPUT_TREND} label="Weekly throughput" />}
        />
      </div>

      {/*
        Customer base, from the utility billing extract. A second row rather
        than an eight-wide grid: the row above is the programme's operational
        health, this one is who the programme serves, and merging them would
        bury both. Neutral tone throughout — none of these are alarm metrics.
      */}
      <div className="stat-grid">
        <StatCard
          label="Total Active Customers"
          value={DASHBOARD_STATS.activeCustomers.toLocaleString()}
          delta={DASHBOARD_STATS.activeCustomersDelta}
          deltaTone="up"
          icon={<Users size={16} />}
          help="Active service connections in the billing system."
        />
        <StatCard
          label="Residential"
          value={DASHBOARD_STATS.customersResidential.toLocaleString()}
          delta={`${Math.round(
            (DASHBOARD_STATS.customersResidential / DASHBOARD_STATS.activeCustomers) * 100
          )}% of connections`}
          deltaTone="flat"
          icon={<Home size={16} />}
          help="Connections billed on a residential rate class — the programme's primary population."
        />
        <StatCard
          label="Commercial & Industrial"
          value={(
            DASHBOARD_STATS.customersCommercial + DASHBOARD_STATS.customersIndustrial
          ).toLocaleString()}
          delta={`${DASHBOARD_STATS.customersCommercial.toLocaleString()} commercial · ${DASHBOARD_STATS.customersIndustrial} industrial`}
          deltaTone="flat"
          icon={<Factory size={16} />}
          help="Non-residential connections. Shown together because the industrial count is small enough that its own tile would read as noise."
        />
        <StatCard
          label="Average Monthly Billing"
          value={formatMoney(DASHBOARD_STATS.avgMonthlyBilling)}
          delta={DASHBOARD_STATS.avgMonthlyBillingDelta}
          deltaTone="up"
          icon={<Receipt size={16} />}
          help="Mean total monthly bill across active connections, as billed by the utility."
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
          value={DASHBOARD_STATS.highRiskDetermined.toLocaleString()}
          delta={DASHBOARD_STATS.highRiskDeterminedDelta}
          deltaTone="flat"
          tone="danger"
          icon={<ShieldAlert size={16} />}
          help="Properties where at least one of the three hazard rules fired."
        />
        <StatCard
          label="Private Wells Found"
          value={DASHBOARD_STATS.privateWellsFound.toLocaleString()}
          delta={DASHBOARD_STATS.privateWellsDelta}
          deltaTone="flat"
          icon={<Waves size={16} />}
          help="Rule 1 — on-parcel well from the public registry, a permit on file, or imagery."
        />
        <StatCard
          label="Multiple Meter Detections"
          value={DASHBOARD_STATS.multipleMeterDetections.toLocaleString()}
          delta={DASHBOARD_STATS.multipleMetersDelta}
          deltaTone="flat"
          icon={<Gauge size={16} />}
          help="Rule 2 — more than one metered service identified."
        />
        <StatCard
          label="Tank Detections"
          value={DASHBOARD_STATS.tankDetections.toLocaleString()}
          delta={DASHBOARD_STATS.tankDetectionsDelta}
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
          value={DASHBOARD_STATS.residentialProperties.toLocaleString()}
          delta={DASHBOARD_STATS.residentialPropertiesDelta}
          deltaTone="flat"
          icon={<Home size={16} />}
          help="Residential and multi-residential parcels in the service territory — the programme's scope."
        />
        <StatCard
          label="Code Red"
          value={DASHBOARD_STATS.codeRed.toLocaleString()}
          delta={DASHBOARD_STATS.codeRedDelta}
          deltaTone="down"
          tone="danger"
          icon={<ShieldAlert size={16} />}
          help="Top of the triage order — dispatch a specialist first."
        />
        <StatCard
          label="Needs Review"
          value={DASHBOARD_STATS.needsReview.toLocaleString()}
          delta={DASHBOARD_STATS.needsReviewDelta}
          deltaTone="flat"
          tone="warn"
          icon={<AlertTriangle size={16} />}
          help="Assessed but not yet determined by an inspector."
        />
        <StatCard
          label="Assessment Progress"
          value={`${Math.round((DASHBOARD_STATS.totalAssessments / DASHBOARD_STATS.residentialProperties) * 100)}%`}
          suffix="of territory"
          delta={`${DASHBOARD_STATS.totalAssessments.toLocaleString()} of ${DASHBOARD_STATS.residentialProperties.toLocaleString()} assessed`}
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

        {/* ---------------------- Detection accuracy ---------------------- */}
        {/*
          Computed, not asserted. Every figure here comes from computeAccuracy()
          over the review history — what the model claimed about a category
          against what the specialist determined. The card used to render four
          literals under a subtitle claiming they had been measured; the
          subtitle is now literally what the number is.
        */}
        <SectionCard
          title="AI Detection Accuracy"
          subtitle={`Agreement between the AI assessment and the inspector's determination, across ${accuracy.overall.scored.toLocaleString()} reviewed findings`}
          icon={<Target size={16} />}
        >
          <div className="bars">
            <BarRow
              label="Overall"
              title={`${accuracy.overall.agreed} of ${accuracy.overall.scored} reviewed findings agreed`}
              percent={(accuracy.overall.rate ?? 0) * 100}
              value={formatRate(accuracy.overall.rate, 1)}
              narrow
            />
            {/* Iterate the report's own order: a fifth category can never be
                silently dropped from the one card that reports performance. */}
            {accuracy.order.map((category) => {
              const row = accuracy.byCategory[category];
              return (
                <BarRow
                  key={category}
                  label={ACCURACY_BAR_LABELS[category]}
                  title={`${row.label} — ${row.agreed} of ${row.scored} reviewed findings agreed`}
                  percent={(row.rate ?? 0) * 100}
                  value={formatRate(row.rate, 0)}
                  narrow
                />
              );
            })}
          </div>

          <div className="minigrid">
            <div>
              <span className="minigrid-v mono">{accuracy.overall.scored.toLocaleString()}</span>
              <span className="minigrid-k">Findings scored</span>
            </div>
            <div>
              <span className="minigrid-v mono">{formatRate(accuracy.overall.meanConfidence, 0)}</span>
              <span className="minigrid-k">Avg. confidence</span>
            </div>
            <div>
              <span className="minigrid-v mono">{withheld.toLocaleString()}</span>
              <span className="minigrid-k">Awaiting review or field-referred</span>
            </div>
          </div>

          <p className="scard-note">
            Findings awaiting a determination, referred for a site visit, or whose assessment has
            since changed are excluded — an abstention is not an incorrect answer. Confidence is the
            assessment&rsquo;s own certainty in what it reported and is not a measure of accuracy.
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

        {/* ------------------ Accuracy, attributed ------------------ */}
        {/*
          The evidence behind the headline rate. A bare "92.5%" is a claim; a
          confusion breakdown attributable to the inspector's own structured
          reason codes is something a utility can interrogate. This is what
          makes the accuracy figure demonstrated rather than asserted.
        */}
        <SectionCard
          title="Where the Assessment and the Inspector Disagreed"
          subtitle="Every scored finding, split by how it was wrong"
          icon={<Target size={16} />}
          className="dash-wide"
        >
          <div className="tablewrap">
            <table className="dt dt-rows">
              <thead>
                <tr>
                  <th>Asset category</th>
                  <th>Scored</th>
                  <th>Agreed</th>
                  <th title="Reported by the assessment, determined absent by the inspector">
                    Reported in error
                  </th>
                  <th title="Confirmed present by the inspector, not reported by the assessment">
                    Missed
                  </th>
                  <th>Leading reason</th>
                </tr>
              </thead>
              <tbody>
                {accuracy.order.map((category) => {
                  const row = accuracy.byCategory[category];
                  return (
                    <tr key={category}>
                      <td>{row.label}</td>
                      <td className="mono">{row.scored}</td>
                      <td className="mono">
                        {row.agreed} · {formatRate(row.rate, 0)}
                      </td>
                      <td className="mono">{row.falsePositive}</td>
                      <td className="mono">{row.falseNegative}</td>
                      <td>{leadingReason(accuracy, category) ?? '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="scard-note">
            A reported-in-error finding costs an inspector a review; a missed one is the failure
            that matters, because nothing downstream asks the question again. Reasons are the
            inspector&rsquo;s own structured codes, so the tally can be acted on rather than only read.
          </p>
        </SectionCard>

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
              <span className="minigrid-v mono">{DASHBOARD_STATS.reassessmentsDue}</span>
              <span className="minigrid-k">Re-assessments due</span>
            </div>
            <div>
              <span className="minigrid-v mono">{DASHBOARD_STATS.avgReviewMinutes}m</span>
              <span className="minigrid-k">Avg. review time</span>
            </div>
            <div>
              <span className="minigrid-v mono">{DASHBOARD_STATS.inspectorsActive}</span>
              <span className="minigrid-k">Active inspectors</span>
            </div>
          </div>
        </SectionCard>
      </div>
    </>
  );
};
