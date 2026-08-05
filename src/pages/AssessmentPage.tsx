import { useState } from 'react';
import { clsx } from 'clsx';
import {
  ArrowRight,
  ClipboardCheck,
  Database,
  History,
  Loader2,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  Sparkles,
  Waves,
} from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { SectionCard } from '../components/ui/SectionCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { AiSummaryCard } from '../components/AiSummaryCard';
import { RiskPanel } from '../components/RiskPanel';
import { AnnotatedImageGrid } from '../components/AnnotatedImage';
import { ReviewForm } from '../components/ReviewForm';
import { WellMatchPanel } from '../components/WellMatchPanel';
import { AssessmentHistoryPanel } from '../components/AssessmentHistoryPanel';
import { reconcileAll } from '../utils/reconcile';
import type { RiskResult } from '../utils/risk';
import type { AssessmentSummary } from '../utils/summary';
import type {
  AssessmentFindings,
  Decision,
  FindingCategory,
  PropertyAssessment,
} from '../types/assessment';
import type { HistoryEntry, PropertyRecord } from '../types/platform';
import type { WellDatasetProvider } from '../services/wellDataset';
import { VISION_MODEL_LABEL } from '../services/vision';

type TabId = 'detections' | 'review' | 'records' | 'registry' | 'history';

const TABS: { id: TabId; label: string; icon: typeof ScanSearch }[] = [
  { id: 'review', label: 'Inspector Review', icon: ClipboardCheck },
  { id: 'records', label: 'Record Reconciliation', icon: Database },
  { id: 'detections', label: 'Image Evidence', icon: ScanSearch },
  { id: 'registry', label: 'Well Registry', icon: Waves },
  { id: 'history', label: 'History', icon: History },
];

interface AssessmentPageProps {
  property: PropertyRecord;
  assessment: PropertyAssessment;
  risk: RiskResult;
  summary: AssessmentSummary;
  history: HistoryEntry[];
  analysedAt: string | null;
  wellProviders: WellDatasetProvider[];
  wellProviderKey: string;
  wellLookupBusy: boolean;
  /** Registry selection has changed since the results were fetched. */
  registryStale: boolean;
  /** Images retained elsewhere when viewing a previously filed determination. */
  archivedImageCount: number | null;
  onWellProviderChange: (key: string) => void;
  onLookupWells: () => void;
  onRunAnalysis: () => void;
  onUpdateFindings: (findings: AssessmentFindings) => void;
  onDecideCategory: (
    category: FindingCategory,
    status: Decision,
    reasonCode: string | null
  ) => void;
  onUndoCategory: (category: FindingCategory) => void;
  onReviewNoteChange: (category: FindingCategory, note: string) => void;
  onContinue: () => void;
  /** Back to the review queue, for the breadcrumb trail. */
  onHome: () => void;
}

export const AssessmentPage = ({
  property,
  assessment,
  risk,
  summary,
  history,
  analysedAt,
  wellProviders,
  wellProviderKey,
  wellLookupBusy,
  registryStale,
  archivedImageCount,
  onWellProviderChange,
  onLookupWells,
  onRunAnalysis,
  onUpdateFindings,
  onDecideCategory,
  onUndoCategory,
  onReviewNoteChange,
  onContinue,
  onHome,
}: AssessmentPageProps) => {
  const [tab, setTab] = useState<TabId>('review');

  const findings = assessment.aiFindings;
  const categories = findings ? (Object.keys(findings) as FindingCategory[]) : [];
  const decided = categories.filter((c) => assessment.reviews[c].status !== 'pending').length;
  const allDecided = categories.length > 0 && decided === categories.length;
  const analysing = assessment.status === 'extracting';
  const selectedProvider = wellProviders.find((p) => p.key === wellProviderKey);
  const reconciliations = reconcileAll(findings, property.cis);
  const discrepancies = reconciliations.filter((r) => r.state === 'discrepancy').length;

  return (
    <>
      <PageHeader
        crumbs={[
          { label: 'Dashboard', onClick: onHome },
          { label: property.address },
          { label: 'Assessment Review' },
        ]}
        title="Assessment Review"
        subtitle={property.address}
        meta={
          <>
            <StatusBadge tone="ai">
              <Sparkles size={12} />
              {VISION_MODEL_LABEL}
            </StatusBadge>
            <StatusBadge tone={allDecided ? 'ok' : 'warn'}>
              {decided} of {categories.length} categories reviewed
            </StatusBadge>
            {assessment.wellMatch && (
              <StatusBadge tone="neutral">
                <Waves size={12} />
                {assessment.wellMatch.recordCount} registry record(s)
              </StatusBadge>
            )}
          </>
        }
        actions={
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onRunAnalysis}
              disabled={analysing || assessment.images.length === 0}
              title="Re-run the vision model. Existing inspector decisions are preserved."
            >
              {analysing ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
              {analysing ? 'Re-analysing…' : 'Re-run analysis'}
            </button>
            <button type="button" className="btn btn-primary btn-lg" onClick={onContinue}>
              Determination
              <ArrowRight size={16} />
            </button>
          </>
        }
      />

      {assessment.error && (
        <div className="notice notice-danger">
          <ShieldAlert size={16} />
          <div>
            <strong>Something went wrong</strong>
            <div>{assessment.error}</div>
          </div>
        </div>
      )}

      {/*
        Two columns: the work on the left, the score as a rail on the right.

        Previously the summary card and the risk panel sat side by side in a
        single hero row, and the findings ran full width beneath them. The risk
        panel is roughly twice the height of the summary — a gauge, four
        contributing factors, a containment note and a recommended action — so
        that row left around 500px of empty space beside it.

        Spanning the rail down the whole page removes the gap and gives the
        score a better job: it stays beside the findings while the inspector
        works through them, so a confirm or reject can be watched moving the
        number. The left column is narrower as a result, but `.review-grid` is
        auto-fit, so the finding cards simply go one-up and each card ends up
        wider than it was before.
      */}
      <div className="assess-layout">
        <div className="assess-main">
          <AiSummaryCard summary={summary} modelLabel={VISION_MODEL_LABEL} generatedAt={analysedAt} />

      {/*
        REMOVED: a five-tile KPI strip.
        Every figure on it appeared twice more on the same screen — "Assets
        flagged / High confidence / Meters seen / Registry" in the summary
        card's chip row, and "3 of 4 categories reviewed / 3 registry
        record(s)" in the page header. One of the tiles was worse than
        redundant: it read "Images 0" on a restored determination while the
        Image Evidence tab correctly said the assessment was filed against four
        archived images. A third copy of the same numbers that contradicts the
        other two is not density, it is a defect.
      */}

      {/* --------------------------- Tabs --------------------------- */}
      <div className="tabbar" role="tablist" aria-label="Assessment sections">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={clsx('tab', tab === t.id && 'is-active')}
              onClick={() => setTab(t.id)}
            >
              <Icon size={15} />
              {t.label}
              {t.id === 'review' && !allDecided && categories.length > 0 && (
                <span className="tab-count">{categories.length - decided}</span>
              )}
              {t.id === 'records' && discrepancies > 0 && (
                <span className="tab-count is-flag">{discrepancies}</span>
              )}
            </button>
          );
        })}
      </div>

      {tab === 'detections' && (
        <SectionCard
          title="Image Detection View"
          subtitle="Attached imagery with the assets the model reported"
          icon={<ScanSearch size={16} />}
        >
          <AnnotatedImageGrid
            images={assessment.images}
            findings={findings}
            archivedImageCount={archivedImageCount}
          />
        </SectionCard>
      )}

      {tab === 'review' && (
        <SectionCard
          title="AI Findings & Inspector Decision"
          subtitle="The model's assertion on the left, your determination on the right"
          icon={<ClipboardCheck size={16} />}
        >
          <ReviewForm
            assessment={assessment}
            cis={property.cis}
            customer={property.customer}
            billing={property.billing}
            onUpdateFindings={onUpdateFindings}
            onDecideCategory={onDecideCategory}
            onUndoCategory={onUndoCategory}
            onReviewNoteChange={onReviewNoteChange}
          />
        </SectionCard>
      )}

      {tab === 'records' && (
        <SectionCard
          title="System of Record Reconciliation"
          subtitle="Meters and assemblies are utility assets — the model is a second observer, not the source of truth"
          icon={<Database size={16} />}
        >
          <div className="reconlist">
            {reconciliations.map((r) => (
              <div key={r.category} className={clsx('reconrow', `is-${r.state}`)}>
                <div className="reconrow-head">
                  <strong>{r.label}</strong>
                  <span className="reconrow-state">
                    {r.state === 'discrepancy'
                      ? 'Discrepancy'
                      : r.state === 'agree'
                        ? 'Agrees'
                        : r.state === 'no-record'
                          ? 'No record'
                          : 'Not assessed'}
                  </span>
                </div>
                <div className="reconrow-cols">
                  <div>
                    <span className="reconrow-key">System of record</span>
                    <span className="reconrow-val">{r.ofRecord}</span>
                  </div>
                  <div>
                    <span className="reconrow-key">Imagery</span>
                    <span className="reconrow-val">{r.observed}</span>
                  </div>
                </div>
                <p>{r.implication}</p>
              </div>
            ))}
          </div>
          <p className="scard-note">
            The utility already knows how many meters are on this account and whether an assembly is
            permitted. What the model adds here is disagreement — and a disagreement usually means an
            unrecorded connection.
          </p>
        </SectionCard>
      )}

      {tab === 'registry' && (
        <SectionCard
          title="Government Well Registry"
          subtitle="Independent corroboration for the wells category only"
          icon={<Waves size={16} />}
          actions={
            <div className="scard-actionrow">
              <select
                value={wellProviderKey}
                onChange={(e) => onWellProviderChange(e.target.value)}
                className="input-focus"
                aria-label="Well registry"
              >
                {wellProviders.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.region}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-sm btn-soft"
                onClick={onLookupWells}
                disabled={
                  wellLookupBusy || assessment.latitude === null || assessment.longitude === null
                }
              >
                {wellLookupBusy ? <Loader2 size={13} className="spin" /> : <Waves size={13} />}
                {wellLookupBusy ? 'Checking…' : 'Re-check registry'}
              </button>
            </div>
          }
        >
          {registryStale && assessment.wellMatch && (
            <div className="notice notice-info">
              <ShieldAlert size={16} />
              <div>
                <strong>These results are from a different registry</strong>
                <div>
                  Shown below: <b>{assessment.wellMatch.source}</b>. The selector now reads{' '}
                  <b>{selectedProvider?.name ?? 'another registry'}</b>. Re-check to refresh.
                </div>
              </div>
            </div>
          )}
          {assessment.wellMatch ? (
            <WellMatchPanel match={assessment.wellMatch} />
          ) : (
            <div className="emptystate">
              <Waves size={26} />
              <p className="emptystate-title">No registry lookup on record</p>
              <p className="emptystate-text">
                Run a lookup against the selected registry to corroborate the wells finding.
              </p>
            </div>
          )}
        </SectionCard>
      )}

      {tab === 'history' && (
        <SectionCard
          title="Assessment History"
          subtitle="Previous inspections recorded against this parcel"
          icon={<History size={16} />}
        >
          <AssessmentHistoryPanel entries={history} />
        </SectionCard>
      )}

      <div className="dash-cta">
        <div>
          <h3>{allDecided ? 'Review complete' : 'Finish the inspector review'}</h3>
          <p>
            {allDecided
              ? 'Every category has a recorded determination. Generate the final report to file this assessment.'
              : `${categories.length - decided} categor${categories.length - decided === 1 ? 'y' : 'ies'} still awaiting a confirm or reject decision. You can still preview the report.`}
          </p>
        </div>
        <button type="button" className="btn btn-primary btn-lg" onClick={onContinue}>
          Final Report
          <ArrowRight size={16} />
        </button>
      </div>
        </div>

        <aside className="assess-rail" aria-label="Property risk score">
          <SectionCard
            title="Property Risk Score"
            subtitle="Recalculates as the inspector confirms or rejects findings"
            icon={<ShieldAlert size={16} />}
            className="assess-risk"
          >
            <RiskPanel risk={risk} />
          </SectionCard>
        </aside>
      </div>
    </>
  );
};
