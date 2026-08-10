import { useState } from 'react';
import { DEFAULT_RADIUS_LABEL, describeRecordCount } from '../services/wellDataset';
import { clsx } from 'clsx';
import {
  Download,
  FileCheck,
  FileJson,
  FileText,
  Loader2,
  Mail,
  Printer,
  Share2,
  ShieldAlert,
} from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { RiskGauge } from '../components/ui/RiskGauge';
import { RiskBadge, StatusBadge } from '../components/ui/StatusBadge';
import { AnnotatedImageGrid } from '../components/AnnotatedImage';
import { CATEGORY_LABELS, DECISION_LABELS, isReviewStale, reasonLabel } from '../types/assessment';
import type { FindingCategory, PropertyAssessment } from '../types/assessment';
import type { HistoryEntry, PropertyRecord } from '../types/platform';
import type { RiskResult } from '../utils/risk';
import { RiskIndicatorsPanel } from '../components/RiskIndicatorsPanel';
import type { AssessmentSummary } from '../utils/summary';
import { formatDistance } from '../utils/distance';
import { feesTotal, formatMoney } from '../utils/billing';
import { ANALYSIS_ENGINE_LABEL } from '../services/vision';
import type { IntegrationReceipt, IntegrationTargetKey } from '../services/integrations';
import { INTEGRATION_TARGETS, INTEGRATION_TARGET_KEYS } from '../services/integrations';
import { IntegrationError } from '../services/integrationError';
import { BillingFeeTable } from '../components/CustomerBillingPanel';
import { CURRENT_INSPECTOR } from '../data/demoData';
import { evaluateReviewGate } from '../utils/reviewGate';

interface ReportPageProps {
  property: PropertyRecord;
  assessment: PropertyAssessment;
  risk: RiskResult;
  summary: AssessmentSummary;
  history: HistoryEntry[];
  analysedAt: string | null;
  onExportJson: () => void;
  onExportCsv: () => void;
  /** Whether this determination has been committed to the property record. */
  filed: boolean;
  onFile: () => void;
  /** Transmits the determination. Rejects with IntegrationError on failure. */
  onSendTo: (target: IntegrationTargetKey) => Promise<IntegrationReceipt>;
  /** Back to the review queue, for the breadcrumb trail. */
  onHome: () => void;
}

/**
 * The handoff is a four-state machine, not a boolean.
 *
 * The previous version set a string to render a notice saying nothing had been
 * sent. Now something is actually sent, so the UI has to be able to say it is
 * in flight, that it succeeded with the receiving system's own status, or that
 * it failed and can be retried.
 */
type HandoffState =
  | { phase: 'idle' }
  | { phase: 'sending'; target: IntegrationTargetKey }
  | { phase: 'sent'; target: IntegrationTargetKey; receipt: IntegrationReceipt }
  | {
      phase: 'failed';
      target: IntegrationTargetKey;
      message: string;
      status: number | null;
      detail: string | null;
    };

type OutputTab = 'determination' | 'notice';

export const ReportPage = ({
  property,
  assessment,
  risk,
  summary,
  history,
  analysedAt,
  onExportJson,
  onExportCsv,
  filed,
  onFile,
  onSendTo,
  onHome,
}: ReportPageProps) => {
  /*
   * Unreviewed determinations cannot be exported or transmitted.
   *
   * The services enforce this by throwing, so this is presentation: the control
   * is disabled and SAYS WHY, rather than failing when pressed.
   */
  const gate = evaluateReviewGate(assessment.aiFindings, assessment.reviews);

  const [output, setOutput] = useState<OutputTab>('determination');

  const findings = assessment.aiFindings;
  const categories = findings ? (Object.keys(findings) as FindingCategory[]) : [];
  const reportId = `CCA-${assessment.id.slice(-6)}`;
  const issued = new Date().toLocaleString();
  const issuedDate = new Date().toLocaleDateString();

  const nearestRecord = assessment.wellMatch?.records.find((r) => r.distanceMeters !== undefined);

  /*
   * Source analysis (section 5). Imagery is tagged by source type at upload,
   * so street-view and satellite counts are real rather than assumed — a run
   * with no satellite tile must not claim a satellite analysis took place.
   */
  /*
   * Counted from the pass that ran, not from the upload tags.
   *
   * Filtering `images` on `sourceType === 'street_view'` excluded drive-by
   * photographs — which `groupForSource` routes INTO the street-level pass —
   * so an assessment analysed entirely from field photos reported "No
   * street-view imagery supplied" while its meter findings sat two sections
   * above.
   */
  const streetViewCount = assessment.images.filter(
    (i) => i.sourceType === 'street_view' || i.sourceType === 'drive_by'
  ).length;
  const satelliteCount = assessment.images.filter((i) => i.sourceType === 'satellite').length;
  const streetAnalysed = findings?.meters.analysed ?? false;
  const satelliteAnalysed = findings?.tanks.analysed ?? false;

  /*
   * The count is a detail of the pass, not evidence that it ran — and it is
   * routinely zero for a restored determination, because stored assessments
   * archive their findings rather than the base64 imagery (see demoAssessments).
   * Printing it unconditionally produced "0 street-level image(s) · One meter
   * visible in street-level imagery": a report contradicting itself inside a
   * single line. When there is no live image record, the pass is reported as
   * having run against archived imagery, which is what actually happened.
   */
  const imageClause = (count: number, kind: string) =>
    count > 0 ? `${count} ${kind} image(s)` : 'Archived imagery';
  const meterRule = risk.rules.find((r) => r.id === 'multiple-meters');
  const tankRule = risk.rules.find((r) => r.id === 'storage-tank');
  const meterFinding = meterRule?.evidence ?? 'Not analysed';
  const tankFinding = tankRule?.evidence ?? 'Not analysed';

  const [handoff, setHandoff] = useState<HandoffState>({ phase: 'idle' });

  const sendTo = async (target: IntegrationTargetKey) => {
    setHandoff({ phase: 'sending', target });
    try {
      const receipt = await onSendTo(target);
      setHandoff({ phase: 'sent', target, receipt });
    } catch (err) {
      // The receiving system's own status and body are what make a rejection
      // diagnosable; a bare "failed" sends the inspector to a support queue.
      setHandoff({
        phase: 'failed',
        target,
        message: err instanceof Error ? err.message : 'The handoff could not be completed.',
        status: err instanceof IntegrationError ? err.status : null,
        detail: err instanceof IntegrationError ? err.detail : null,
      });
    }
  };
  const inspectorNotes = categories
    .map((c) => ({ category: c, note: assessment.reviews[c].note.trim() }))
    .filter((n) => n.note.length > 0);

  return (
    <>
      <div className="no-print">
        <PageHeader
          crumbs={[
            { label: 'Assessment Queue', onClick: onHome },
            { label: property.address },
            { label: 'Determination' },
          ]}
          title="Assessment Determination"
          subtitle={`${reportId} · ${property.address}`}
          meta={
            <>
              <RiskBadge tier={risk.tier} />
              <StatusBadge tone="neutral">Issued {issued}</StatusBadge>
              {filed ? (
                <StatusBadge tone="ok">Filed — recorded against the property</StatusBadge>
              ) : (
                <StatusBadge tone="ai">Preview — not yet filed</StatusBadge>
              )}
              {assessment.handoffs.map((h) => (
                <StatusBadge key={`${h.target}-${h.sentAt}`} tone="ok">
                  Sent to {h.targetLabel} · {new Date(h.sentAt).toLocaleTimeString()}
                </StatusBadge>
              ))}
            </>
          }
          actions={
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={onExportJson}
                disabled={!gate.passed}
                title={gate.reason ?? undefined}
              >
                <FileJson size={15} />
                Export JSON
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={onExportCsv}
                disabled={!gate.passed}
                title={gate.reason ?? undefined}
              >
                <Download size={15} />
                Export CSV
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => window.print()}
                title="Opens the browser print dialog — choose “Save as PDF”"
              >
                <Printer size={16} />
                Generate PDF
              </button>
              {/*
                The terminal action. The page used to advertise itself as
                "not yet filed" with nothing anywhere in the app able to file
                it — so a completed assessment never reached the work queue,
                the status hubs or the determinations list.
              */}
              {/*
                Driven from the registry, not two hardcoded blocks — the same
                reason the CSV iterates CATEGORY_LABELS. A target with no
                endpoint configured stays disabled and says why, exactly as the
                imagery buttons do.
              */}
              {INTEGRATION_TARGET_KEYS.map((key) => {
                const spec = INTEGRATION_TARGETS[key];
                const sending = handoff.phase === 'sending' && handoff.target === key;
                return (
                  <button
                    key={key}
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => void sendTo(key)}
                    disabled={!spec.configured || !gate.passed || handoff.phase === 'sending'}
                    title={
                      !spec.configured
                        ? spec.unconfiguredReason
                        : !gate.passed
                          ? (gate.reason ?? undefined)
                          : `Send this determination to ${spec.label}`
                    }
                  >
                    {sending ? <Loader2 size={15} className="spin" /> : <Share2 size={15} />}
                    {sending ? `Sending to ${spec.label}…` : `Send to ${spec.label}`}
                  </button>
                );
              })}
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={onFile}
                disabled={filed}
                title={
                  filed
                    ? 'Already recorded against this property'
                    : 'Record this determination against the property'
                }
              >
                <FileCheck size={16} />
                {filed ? 'Filed' : 'File determination'}
              </button>
            </>
          }
        />
      </div>

      {/*
        Two outputs, not one. A utility does not file a nine-section PDF for a
        single-family home — it records a determination internally and sends the
        customer a letter. Both are printed from here.
      */}
      <div className="tabbar no-print" role="tablist" aria-label="Output">
        <button
          type="button"
          role="tab"
          aria-selected={output === 'determination'}
          className={clsx('tab', output === 'determination' && 'is-active')}
          onClick={() => setOutput('determination')}
        >
          <FileText size={15} />
          Assessment Determination
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={output === 'notice'}
          className={clsx('tab', output === 'notice' && 'is-active')}
          onClick={() => setOutput('notice')}
        >
          <Mail size={15} />
          Customer Notice
        </button>
      </div>

      {handoff.phase === 'sending' && (
        <div className="notice notice-info no-print">
          <Loader2 size={16} className="spin" />
          <div>
            <strong>Sending determination to {INTEGRATION_TARGETS[handoff.target].label}…</strong>
            <div>Transmitting the full determination record, including inspector decisions.</div>
          </div>
        </div>
      )}

      {handoff.phase === 'sent' && (
        <div className="notice notice-ok no-print">
          <FileCheck size={16} />
          <div>
            <strong>
              Sent to {handoff.receipt.targetLabel} ·{' '}
              {new Date(handoff.receipt.sentAt).toLocaleTimeString()} · HTTP{' '}
              {handoff.receipt.httpStatus}
            </strong>
            <div>
              {handoff.receipt.referenceId
                ? `${handoff.receipt.targetLabel} accepted the determination and returned reference ${handoff.receipt.referenceId}.`
                : `${handoff.receipt.targetLabel} accepted the determination. No reference identifier was returned.`}
            </div>
            {/* The receiving system's own words. Evidence that something
                crossed the wire, not a claim that it did. */}
            {handoff.receipt.responseSnippet && (
              <div className="mono handoff-response">{handoff.receipt.responseSnippet}</div>
            )}
            <div className="btnrow">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setHandoff({ phase: 'idle' })}
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {handoff.phase === 'failed' && (
        <div className="notice notice-danger no-print" role="alert">
          <ShieldAlert size={16} />
          <div>
            <strong>
              {INTEGRATION_TARGETS[handoff.target].label} handoff failed
              {handoff.status !== null ? ` · HTTP ${handoff.status}` : ''}
            </strong>
            <div>{handoff.message}</div>
            {handoff.detail && <div className="mono handoff-response">{handoff.detail}</div>}
            <div>
              The determination is unchanged and can be sent again. Export JSON carries the same
              record if it needs to be delivered by hand.
            </div>
            <div className="btnrow">
              <button
                type="button"
                className="btn btn-soft"
                onClick={() => void sendTo(handoff.target)}
              >
                <Share2 size={15} />
                Retry
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={onExportJson}
                disabled={!gate.passed}
                title={gate.reason ?? undefined}
              >
                <FileJson size={15} />
                Export determination (JSON)
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setHandoff({ phase: 'idle' })}
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {output === 'notice' && (
        <CustomerNotice
          property={property}
          risk={risk}
          reportId={reportId}
          issuedDate={issuedDate}
        />
      )}

      {/* ------------------------- The document ------------------------- */}
      <article
        className="report"
        id="assessment-report"
        style={output === 'notice' ? { display: 'none' } : undefined}
      >
        <header className="report-head">
          <div className="report-brand">
            <img src="/powerconnect-logo.png" alt="PowerConnect.AI" className="report-logo" />
            <div>
              <p className="report-kicker">Residential Cross-Connection Control</p>
              <h2>Assessment Determination</h2>
            </div>
          </div>
          <dl className="report-ref">
            <div>
              <dt>Report</dt>
              <dd className="mono">{reportId}</dd>
            </div>
            <div>
              <dt>Issued</dt>
              <dd className="mono">{issued}</dd>
            </div>
            <div>
              <dt>Inspector</dt>
              <dd>
                {CURRENT_INSPECTOR.name} · <span className="mono">{CURRENT_INSPECTOR.badge}</span>
              </dd>
            </div>
          </dl>
        </header>

        {/* 1 — Property information */}
        <section className="report-section">
          <h3>1. Property Information</h3>
          <dl className="report-grid">
            <div>
              <dt>Address</dt>
              <dd>{assessment.address || property.address}</dd>
            </div>
            <div>
              <dt>Parcel number</dt>
              <dd className="mono">{property.parcelNumber}</dd>
            </div>
            <div>
              <dt>Water district</dt>
              <dd>{property.waterDistrict}</dd>
            </div>
            <div>
              <dt>Service account</dt>
              <dd className="mono">{property.serviceAccount}</dd>
            </div>
            <div>
              <dt>Coordinates</dt>
              <dd className="mono">
                {assessment.latitude?.toFixed(6) ?? '—'}, {assessment.longitude?.toFixed(6) ?? '—'}
              </dd>
            </div>
            <div>
              <dt>Property type</dt>
              <dd>{property.propertyType}</dd>
            </div>
            <div>
              <dt>Year built</dt>
              <dd className="mono">{property.yearBuilt ?? '—'}</dd>
            </div>
            <div>
              <dt>Last inspection</dt>
              <dd className="mono">{property.lastInspection ?? 'None on file'}</dd>
            </div>
          </dl>
        </section>

        {/* 2 — Customer & service connection */}
        <section className="report-section">
          <h3>2. Customer & Service Connection</h3>
          <dl className="report-grid">
            <div>
              <dt>Customer name</dt>
              <dd>{property.customer.customerName || '—'}</dd>
            </div>
            <div>
              <dt>Account number</dt>
              <dd className="mono">{property.customer.accountNumber || '—'}</dd>
            </div>
            <div>
              <dt>Customer class</dt>
              <dd>{property.customer.customerClass}</dd>
            </div>
            <div>
              <dt>Meter size</dt>
              <dd className="mono">{property.customer.meterSize ?? '—'}</dd>
            </div>
            <div>
              <dt>Service status</dt>
              <dd>{property.customer.serviceStatus}</dd>
            </div>
            <div>
              <dt>Connection type</dt>
              <dd>{property.customer.connectionType ?? '—'}</dd>
            </div>
            <div>
              <dt>Service start date</dt>
              <dd className="mono">{property.customer.serviceStartDate ?? '—'}</dd>
            </div>
            <div>
              <dt>Metered services</dt>
              <dd className="mono">
                {property.cis.meterCount === 0 ? 'None on file' : property.cis.meterCount}
              </dd>
            </div>
          </dl>
        </section>

        {/* 3 — Billing summary */}
        <section className="report-section">
          <h3>3. Billing Summary</h3>
          <dl className="report-grid">
            <div>
              <dt>Monthly service charge</dt>
              <dd className="mono">{formatMoney(property.billing.monthlyServiceCharge)}</dd>
            </div>
            <div>
              <dt>Additional fees</dt>
              <dd className="mono">
                {property.billing.additionalFees.length > 0
                  ? formatMoney(feesTotal(property.billing.additionalFees))
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>Total monthly bill</dt>
              <dd className="mono">{formatMoney(property.billing.totalMonthly)}</dd>
            </div>
            <div>
              <dt>Annual billing</dt>
              <dd className="mono">{formatMoney(property.billing.totalAnnual)}</dd>
            </div>
            <div>
              <dt>Billing period</dt>
              <dd className="mono">{property.billing.billingPeriod ?? '—'}</dd>
            </div>
            <div>
              <dt>Last bill date</dt>
              <dd className="mono">{property.billing.lastBillDate ?? '—'}</dd>
            </div>
          </dl>
          <BillingFeeTable billing={property.billing} />
          <p className="report-note">
            Charges as billed by the utility billing system and reproduced here unchanged. Billing is
            business context for this determination; it is not evidence of a cross-connection and does
            not contribute to the risk score in section 4.
          </p>
        </section>

        {/* 4 — Risk indicators (the three deterministic rules) */}
        <section className="report-section">
          <h3>4. Risk Indicators</h3>
          <RiskIndicatorsPanel risk={risk} print />
        </section>

        {/* 5 — Source-by-source analysis */}
        <section className="report-section">
          <h3>5. Source Analysis</h3>
          <dl className="report-grid">
            <div>
              <dt>Public well registry</dt>
              <dd>
                {assessment.wellMatch
                  ? `${assessment.wellMatch.source} — ${describeRecordCount(assessment.wellMatch)} within ${DEFAULT_RADIUS_LABEL}`
                  : 'Not checked'}
              </dd>
            </div>
            <div>
              <dt>Street-level analysis</dt>
              <dd>
                {streetAnalysed
                  ? `${imageClause(streetViewCount, 'street-level')} · ${meterFinding}`
                  : 'Not performed — no street-level imagery supplied'}
              </dd>
            </div>
            <div>
              <dt>Aerial analysis</dt>
              <dd>
                {satelliteAnalysed
                  ? `${imageClause(satelliteCount, 'aerial')} · ${tankFinding}`
                  : 'Not performed — no aerial imagery supplied'}
              </dd>
            </div>
          </dl>
          <p className="report-note">
            Each rule in section 4 is attributed to the source that established it. Registry results
            reflect the coverage of the source dataset; a nil result is not proof that no well exists.
          </p>
        </section>

        {/* 6 — Overall risk */}
        <section className="report-section report-risk">
          <h3>6. Overall Risk Determination</h3>
          <div className="report-riskrow">
            <RiskGauge score={risk.score} tier={risk.tier} size={150} />
            <div>
              <p className="report-riskhead">{risk.headline}</p>
              {risk.activeFactors.length > 0 ? (
                <ul className="report-reasons">
                  {risk.activeFactors.map((f) => (
                    <li key={f.id}>
                      <b>{f.label}</b>
                      <span>+{f.impact}</span>
                      <p>{f.detail}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="report-note">No hazard indicators were triggered for this parcel.</p>
              )}
            </div>
          </div>
        </section>

        {/* 7 — AI summary */}
        <section className="report-section">
          <h3>7. AI Assessment Summary</h3>
          <p className="report-lead">{summary.headline}</p>
          {summary.detail.map((line) => (
            <p key={line} className="report-body">
              {line}
            </p>
          ))}
          <p className="report-note">
            Generated by {ANALYSIS_ENGINE_LABEL}
            {analysedAt ? ` on ${new Date(analysedAt).toLocaleString()}` : ''}. Advisory only.
          </p>
        </section>

        {/* 8 — Detected assets */}
        <section className="report-section">
          <h3>8. Detected Assets & Inspector Determination</h3>
          <div className="tablewrap">
            <table className="dt report-table">
              <thead>
                <tr>
                  <th>Asset category</th>
                  <th>AI finding</th>
                  <th>Confidence</th>
                  <th>Count</th>
                  <th>Inspector decision</th>
                  <th>Decided</th>
                </tr>
              </thead>
              <tbody>
                {findings ? (
                  categories.map((c) => {
                    const d = findings[c];
                    const r = assessment.reviews[c];
                    const stale = isReviewStale(r, d);
                    return (
                      <tr key={c}>
                        <td className="cell-strong">{CATEGORY_LABELS[c]}</td>
                        {/*
                          This table is the filed record. It printed
                          "Not detected · 0%" for categories no model examined,
                          which on paper is indistinguishable from a checked and
                          cleared result — and paper is what gets defended.
                        */}
                        <td>
                          {!d.analysed
                            ? 'Not analysed'
                            : d.detected
                              ? 'Detected'
                              : 'Not detected'}
                        </td>
                        <td className="mono">
                          {d.analysed ? `${Math.round(d.confidence * 100)}%` : '—'}
                        </td>
                        <td className="mono">
                          {c === 'meters' && d.analysed ? findings.meters.count : '—'}
                        </td>
                        <td>
                          <span className={`decision d-${r.status}`}>
                            {DECISION_LABELS[r.status]}
                          </span>
                          {r.reasonCode && (
                            <span className="decision-reason">{reasonLabel(r.reasonCode)}</span>
                          )}
                          {stale && <span className="decision-stale">stale</span>}
                        </td>
                        <td className="mono">
                          {r.decidedAt ? new Date(r.decidedAt).toLocaleDateString() : '—'}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={6}>No AI findings recorded.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {findings && (
            <div className="report-modelnotes">
              {categories
                .filter((c) => findings[c].notes.trim().length > 0)
                .map((c) => (
                  <p key={c}>
                    <b>{CATEGORY_LABELS[c]}:</b> {findings[c].notes}
                  </p>
                ))}
            </div>
          )}
        </section>

        {/* 9 — Registry */}
        <section className="report-section">
          <h3>9. Government Well Registry</h3>
          {assessment.wellMatch ? (
            <>
              <dl className="report-grid">
                <div>
                  <dt>Registry</dt>
                  <dd>{assessment.wellMatch.source}</dd>
                </div>
                <div>
                  <dt>Result</dt>
                  <dd>
                    {assessment.wellMatch.matched
                      ? `${describeRecordCount(assessment.wellMatch)} within ${DEFAULT_RADIUS_LABEL}`
                      : `No records within ${DEFAULT_RADIUS_LABEL}`}
                  </dd>
                </div>
                <div>
                  <dt>Nearest record</dt>
                  <dd className="mono">
                    {nearestRecord?.distanceMeters !== undefined
                      ? formatDistance(nearestRecord.distanceMeters)
                      : '—'}
                  </dd>
                </div>
              </dl>
              <p className="report-note">{assessment.wellMatch.caveat}</p>
            </>
          ) : (
            <p className="report-body">No registry lookup was run for this assessment.</p>
          )}
        </section>

        {/* 10 — Annotated imagery */}
        <section className="report-section report-imagery">
          {/* Not "Annotated" — the overlays were removed because the model
              returns no coordinates. The heading should not promise them. */}
          <h3>10. Property Imagery</h3>
          <AnnotatedImageGrid images={assessment.images} findings={findings} />
        </section>

        {/* 11 — Inspector notes */}
        <section className="report-section">
          <h3>11. Inspector Notes</h3>
          {inspectorNotes.length === 0 ? (
            <p className="report-body">No inspector notes were recorded for this assessment.</p>
          ) : (
            <ul className="report-notes">
              {inspectorNotes.map((n) => (
                <li key={n.category}>
                  <b>{CATEGORY_LABELS[n.category]}</b>
                  <p>{n.note}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 12 — Recommendation */}
        <section className="report-section report-reco">
          <h3>12. Recommendation</h3>
          <div className="report-recobox">
            <ShieldAlert size={18} />
            <div>
              <p className="report-recotier">
                Overall risk: <b>{risk.tier}</b> ({risk.score}/100)
              </p>
              <p>{risk.recommendation}</p>
            </div>
          </div>
        </section>

        {/* 13 — Prior history */}
        {history.length > 0 && (
          <section className="report-section">
            <h3>13. Prior Inspection History</h3>
            <div className="tablewrap">
              <table className="dt report-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Status</th>
                    <th>Inspector</th>
                    <th>Risk</th>
                    <th>AI confidence</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id}>
                      <td className="mono">{h.date}</td>
                      <td>{h.status}</td>
                      <td>{h.inspector}</td>
                      <td>{h.risk}</td>
                      <td className="mono">{Math.round(h.aiConfidence * 100)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/*
          On the printed determination, not just the screen. The filed document
          is what gets defended later, and "this was transmitted to CCS at
          14:32 and accepted as reference X" is part of the record.
        */}
        {assessment.handoffs.length > 0 && (
          <section className="report-section">
            <h3>14. System of Record Handoff</h3>
            <div className="tablewrap">
              <table className="dt report-table">
                <thead>
                  <tr>
                    <th>System</th>
                    <th>Transmitted</th>
                    <th>Response</th>
                    <th>Reference</th>
                  </tr>
                </thead>
                <tbody>
                  {assessment.handoffs.map((h) => (
                    <tr key={`${h.target}-${h.sentAt}`}>
                      <td>{h.targetLabel}</td>
                      <td className="mono">{new Date(h.sentAt).toLocaleString()}</td>
                      <td className="mono">HTTP {h.httpStatus}</td>
                      <td className="mono">{h.referenceId ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="report-note">
              The record transmitted is the complete determination, including every inspector
              decision and the assessment engine that produced the findings.
            </p>
          </section>
        )}

        <footer className="report-foot">
          <p>
            <b>Advisory document.</b> This report was produced by an AI-assisted assessment tool
            and is advisory only. Asset detections are automated findings based on supplied imagery, not a
            site survey. Confidence values are uncalibrated self-reports. Registry results reflect
            the coverage and accuracy of the source dataset. A certified cross-connection control
            specialist must make the final determination.
          </p>
          <p className="mono">
            {reportId} · {property.parcelNumber} · Generated {issued}
          </p>
        </footer>
      </article>

      <div className="dash-cta no-print">
        <div>
          <h3>Export this determination</h3>
          <p>
            PDF renders this document through the browser print dialog. JSON carries the complete
            record including every inspector decision; CSV gives one row per asset category.
          </p>
        </div>
        <div className="btnrow">
          <button
            type="button"
            className="btn btn-soft"
            onClick={onExportJson}
            disabled={!gate.passed}
            title={gate.reason ?? undefined}
          >
            <FileJson size={15} />
            JSON
          </button>
          <button
            type="button"
            className="btn btn-soft"
            onClick={onExportCsv}
            disabled={!gate.passed}
            title={gate.reason ?? undefined}
          >
            <Download size={15} />
            CSV
          </button>
          <button type="button" className="btn btn-primary btn-lg" onClick={() => window.print()}>
            <Printer size={16} />
            Generate PDF
          </button>
        </div>
      </div>
    </>
  );
};

// ---------------------------------------------------------------------------

interface CustomerNoticeProps {
  property: PropertyRecord;
  risk: RiskResult;
  reportId: string;
  issuedDate: string;
}

/**
 * The customer-facing output.
 *
 * This — not the internal determination — is what a residential customer
 * actually receives. It is written in plain language, states what is required
 * of them, and deliberately never mentions the AI: the utility is making the
 * determination and the utility is accountable for it.
 */
const CustomerNotice = ({ property, risk, reportId, issuedDate }: CustomerNoticeProps) => {
  const actionRequired = risk.tier !== 'LOW';

  return (
    <article className="report notice-letter" id="customer-notice">
      <header className="report-head">
        <div className="report-brand">
          <img src="/powerconnect-logo.png" alt="" className="report-logo" />
          <div>
            <p className="report-kicker">{property.waterDistrict}</p>
            <h2>Cross-Connection Control Notice</h2>
          </div>
        </div>
        <dl className="report-ref">
          <div>
            <dt>Reference</dt>
            <dd className="mono">{reportId}</dd>
          </div>
          <div>
            <dt>Date</dt>
            <dd className="mono">{issuedDate}</dd>
          </div>
          <div>
            <dt>Account</dt>
            <dd className="mono">{property.serviceAccount}</dd>
          </div>
        </dl>
      </header>

      <section className="letter-body">
        <p className="letter-address">
          The Property Owner / Occupier
          <br />
          {property.address}
        </p>

        <p className="letter-re">
          <b>Re: Cross-connection control survey — {property.parcelNumber}</b>
        </p>

        <p>Dear Customer,</p>

        <p>
          As part of our obligation to protect the public drinking water supply, {property.waterDistrict}{' '}
          periodically reviews properties for <b>cross-connections</b> — any point where water from a
          source other than our mains could flow back into the public supply.
        </p>

        {actionRequired ? (
          <>
            <p>
              We have completed a review of your property and identified{' '}
              <b>
                {risk.activeFactors.length} matter
                {risk.activeFactors.length === 1 ? '' : 's'}
              </b>{' '}
              we would like to verify with you:
            </p>
            <ul className="letter-list">
              {risk.activeFactors.slice(0, 4).map((f) => (
                <li key={f.id}>{f.label}</li>
              ))}
            </ul>
            <p>
              <b>What we need from you.</b>{' '}
              {risk.tier === 'CRITICAL'
                ? 'A certified specialist will contact you within 10 business days to arrange a site survey. Please ensure access to your water meter and any outdoor plumbing.'
                : risk.tier === 'HIGH'
                  ? 'We will contact you within 30 days to arrange a site survey. Please ensure access to your water meter and any outdoor plumbing.'
                  : 'Please complete and return the enclosed cross-connection survey within 30 days. A site visit may follow.'}
            </p>
            {risk.requiredProtection && (
              <p>
                Depending on what the survey finds, a backflow prevention assembly may be required at
                your service connection. Where one is required, the indicated class for a property of
                this type is <b>{risk.requiredProtection}</b>. Installation and annual testing are the
                property owner’s responsibility under our cross-connection control ordinance.
              </p>
            )}
          </>
        ) : (
          <>
            <p>
              We have completed a review of your property and{' '}
              <b>no further action is required at this time</b>. Your property will be reviewed again
              as part of our standard re-assessment cycle.
            </p>
            <p>
              If you install a private well, irrigation system, swimming pool, or any other water
              source or storage on the property, you must notify us. These can create a
              cross-connection and may require a backflow prevention assembly.
            </p>
          </>
        )}

        <p>
          If you believe this notice has been sent in error, or you would like to discuss it, please
          contact our Cross-Connection Control team quoting reference{' '}
          <span className="mono">{reportId}</span>.
        </p>

        <p className="letter-sign">
          Yours sincerely,
          <br />
          <b>{CURRENT_INSPECTOR.name}</b>
          <br />
          {CURRENT_INSPECTOR.role}
          <br />
          <span className="mono">{CURRENT_INSPECTOR.badge}</span> · {property.waterDistrict}
        </p>
      </section>

      <footer className="report-foot">
        <p>
          This notice concerns the protection of the public water supply and is issued under the
          utility’s adopted cross-connection control ordinance. Retain it for your records.
        </p>
        <p className="mono">
          {reportId} · {property.serviceAccount} · {issuedDate}
        </p>
      </footer>
    </article>
  );
};
