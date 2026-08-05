import { Bot, ClipboardCheck, MapPinned, Receipt, UserCheck } from 'lucide-react';
import type {
  AssessmentFindings,
  Decision,
  Detection,
  FindingCategory,
  ImageSourceType,
  PropertyAssessment,
} from '../types/assessment';
import { isReviewStale } from '../types/assessment';
import { classifyRelevance, RELEVANCE_LABELS } from '../utils/distance';
import type { BillingRecord, CisRecord, CustomerAccount } from '../types/platform';
import { reconcileBackflow, reconcileMeters } from '../utils/reconcile';
import { FindingCard } from './FindingCard';
import { BillingDetailsList, CustomerDetailsList } from './CustomerBillingPanel';
import { formatMoney } from '../utils/billing';

interface ReviewFormProps {
  assessment: PropertyAssessment;
  cis: CisRecord;
  customer: CustomerAccount;
  billing: BillingRecord;
  onUpdateFindings: (findings: AssessmentFindings) => void;
  onDecideCategory: (category: FindingCategory, status: Decision, reasonCode: string | null) => void;
  onUndoCategory: (category: FindingCategory) => void;
  onReviewNoteChange: (category: FindingCategory, note: string) => void;
}

/**
 * The inspector review surface: a progress rail plus one FindingCard per
 * category.
 *
 * NOTE ON A REMOVED FEATURE: this component previously offered "Confirm all
 * pending" / "Reject all pending". Those are gone deliberately. A single click
 * that stamps four determinations — each one attributed to a named certified
 * specialist and each one a regulatory record — is a liability hazard, not a
 * convenience. Four categories do not need a bulk action.
 */
export const ReviewForm = ({
  assessment,
  cis,
  customer,
  billing,
  onUpdateFindings,
  onDecideCategory,
  onUndoCategory,
  onReviewNoteChange,
}: ReviewFormProps) => {
  const findings = assessment.aiFindings;

  const updateCategory = (category: FindingCategory, next: Detection & { count?: number }) => {
    if (!findings) return;
    onUpdateFindings({ ...findings, [category]: next } as AssessmentFindings);
  };

  const imageSourceTypes = [
    ...new Set(assessment.images.map((img) => img.sourceType)),
  ] as ImageSourceType[];

  const nearestWellRecord = assessment.wellMatch?.records.find(
    (r) => r.distanceMeters !== undefined
  );
  const wellsRecordsTag =
    assessment.wellMatch?.matched && nearestWellRecord?.distanceMeters !== undefined
      ? `Well log · ${RELEVANCE_LABELS[classifyRelevance(nearestWellRecord.distanceMeters)].toLowerCase()}`
      : null;

  if (!findings) {
    return (
      <div className="emptystate">
        <ClipboardCheck size={26} />
        <p className="emptystate-title">No findings to review</p>
        <p className="emptystate-text">Run the AI assessment to populate the review queue.</p>
      </div>
    );
  }

  const categories = Object.keys(findings) as FindingCategory[];
  const decided = categories.filter((c) => assessment.reviews[c].status !== 'pending');
  const fieldVisits = categories.filter(
    (c) => assessment.reviews[c].status === 'needs_field_visit'
  ).length;
  const staleCount = categories.filter((c) =>
    isReviewStale(assessment.reviews[c], findings[c])
  ).length;
  const progress = Math.round((decided.length / categories.length) * 100);

  const reconciliationFor = (category: FindingCategory) =>
    category === 'meters'
      ? reconcileMeters(findings, cis)
      : category === 'backflowAssemblies'
        ? reconcileBackflow(findings, cis)
        : null;

  return (
    <div className="review">
      <div className="review-rail">
        <div className="review-progress">
          <div className="review-progress-top">
            <span>
              <ClipboardCheck size={14} />
              Inspector review
            </span>
            <b className="mono">
              {decided.length} / {categories.length} determined
            </b>
          </div>
          <div className="review-bar">
            <span style={{ width: `${progress}%` }} />
          </div>
          {staleCount > 0 && (
            <p className="review-stale">
              {staleCount} determination{staleCount === 1 ? '' : 's'} may be out of date after the
              last analysis re-run.
            </p>
          )}
          {fieldVisits > 0 && (
            <p className="review-field">
              <MapPinned size={12} />
              {fieldVisits} categor{fieldVisits === 1 ? 'y' : 'ies'} referred for a field visit.
            </p>
          )}
        </div>
      </div>

      {/*
        Account context an inspector may want while judging a finding — a
        1 1/2" irrigation connection reads differently from a 5/8" domestic one.
        Collapsed by default and using the same native <details> idiom as the
        risk panel and the validation column list, so the determination cards
        below stay the focus of the screen.
      */}
      <details className="review-context">
        <summary>
          <Receipt size={13} />
          Customer, billing & service connection
          <span className="review-context-hint">
            {customer.customerClass}
            {customer.meterSize ? ` · ${customer.meterSize} meter` : ''}
            {billing.totalMonthly !== null ? ` · ${formatMoney(billing.totalMonthly)}/mo` : ''}
          </span>
        </summary>
        <div className="review-context-body">
          <section>
            <p className="riskpanel-label">Customer information</p>
            <CustomerDetailsList customer={customer} />
          </section>
          <section>
            <p className="riskpanel-label">Billing summary</p>
            <BillingDetailsList billing={billing} />
          </section>
          <section>
            <p className="riskpanel-label">Service connection details</p>
            <dl className="datalist">
              <div>
                <dt>Metered services</dt>
                <dd>
                  {cis.meterCount === 0
                    ? 'None on file'
                    : `${cis.meterCount} · ${cis.meterSerials.join(', ')}`}
                </dd>
              </div>
              <div>
                <dt>Backflow assembly</dt>
                <dd>
                  {cis.backflowAssembly.present
                    ? `${cis.backflowAssembly.type} · tested ${cis.backflowAssembly.lastTested}`
                    : 'None on file'}
                </dd>
              </div>
              <div>
                <dt>Permits on file</dt>
                <dd>
                  {[
                    cis.wellPermitOnFile && 'Well',
                    cis.irrigationPermitOnFile && 'Irrigation',
                    cis.poolPermitOnFile && 'Pool',
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'None'}
                </dd>
              </div>
            </dl>
          </section>
        </div>
        <p className="scard-note">
          Reference only. Billing is not evidence of a cross-connection and does not contribute to the
          risk score.
        </p>
      </details>

      <div className="review-legend">
        <span className="legend-key legend-ai">
          <Bot size={12} /> AI finding
        </span>
        <span className="legend-key legend-ok">
          <UserCheck size={12} /> Confirmed
        </span>
        <span className="legend-key legend-no">
          <UserCheck size={12} /> Rejected
        </span>
        <span className="legend-key legend-field">
          <MapPinned size={12} /> Needs field visit
        </span>
      </div>

      <div className="review-grid">
        {categories.map((category) => (
          <FindingCard
            key={category}
            category={category}
            detection={findings[category]}
            review={assessment.reviews[category]}
            imageSourceTypes={imageSourceTypes}
            recordsTag={category === 'wells' ? wellsRecordsTag : null}
            stale={isReviewStale(assessment.reviews[category], findings[category])}
            reconciliation={reconciliationFor(category)}
            onChange={(next) => updateCategory(category, next)}
            onDecide={(status, reasonCode) => onDecideCategory(category, status, reasonCode)}
            onUndo={() => onUndoCategory(category)}
            onNoteChange={(note) => onReviewNoteChange(category, note)}
          />
        ))}
      </div>
    </div>
  );
};
