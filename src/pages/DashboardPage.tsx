import {
  Activity,
  ArrowRight,
  CalendarCheck,
  ClipboardList,
  Database,
  Factory,
  Home,
  Plus,
  Receipt,
  ShieldAlert,
  TrendingUp,
  Users,
} from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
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

export const DashboardPage = ({
  onNewAssessment,
  onViewAll,
  onOpenProperty,
}: DashboardPageProps) => {
  const totalRisk = RISK_DISTRIBUTION.reduce((n, r) => n + r.count, 0);
  const registriesOnline = REGISTRY_STATUS.filter((r) => r.online).length;
  const totalClassAssessments = CLASS_DISTRIBUTION.reduce((n, c) => n + c.count, 0);

  return (
    <>
      <PageHeader
        title="Cross-Connection Control"
        subtitle="Programme-wide view of AI-assisted residential property assessments."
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
          help="All assessments recorded in the programme to date. Demonstration figure."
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
          label="High Risk Properties"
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
          help="Active service connections in the billing system. Demonstration figure."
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
            Shares are of assessments, not of the customer base — the programme is residential-first
            by design, so residential runs ahead of its {Math.round(
              (DASHBOARD_STATS.customersResidential / DASHBOARD_STATS.activeCustomers) * 100
            )}% share of connections.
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
          <p className="scard-note">
            Live public endpoints. A registry is only truly verified when a lookup runs against it
            during an assessment.
          </p>
        </SectionCard>

        {/* ---------------------- Detection mix ---------------------- */}
        <SectionCard
          title="Asset Detection Breakdown"
          subtitle="Share of assessments where each asset was flagged"
          icon={<TrendingUp size={16} />}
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
