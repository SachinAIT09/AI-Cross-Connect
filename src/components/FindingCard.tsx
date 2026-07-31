import { clsx } from 'clsx';
import { AlertTriangle, Bot, Check, Database, MapPinned, RotateCcw, X } from 'lucide-react';
import type {
  CategoryReview,
  Decision,
  Detection,
  FindingCategory,
  ImageSourceType,
} from '../types/assessment';
import { CATEGORY_LABELS, DECISION_LABELS, REASON_CODES } from '../types/assessment';
import { HIGH_CONFIDENCE } from '../utils/confidence';
import type { Reconciliation } from '../utils/reconcile';
import { Pill } from './Pill';
import { StrengthMeter } from './StrengthMeter';
import { Tag } from './Tag';

type EditableDetection = Detection & { count?: number };

const SOURCE_TAG_LABELS: Record<ImageSourceType, string> = {
  satellite: 'Aerial photo',
  street_view: 'Street photo',
  drive_by: 'Drive-by photo',
};

interface FindingCardProps {
  category: FindingCategory;
  detection: EditableDetection;
  review: CategoryReview;
  imageSourceTypes: ImageSourceType[];
  recordsTag: string | null;
  stale: boolean;
  /** System-of-record comparison. Only meters and assemblies have one. */
  reconciliation: Reconciliation | null;
  onChange: (next: EditableDetection) => void;
  onDecide: (status: Decision, reasonCode: string | null) => void;
  onUndo: () => void;
  onNoteChange: (note: string) => void;
}

function markFor(detection: Detection): { cls: string; glyph: string } {
  if (detection.detected && detection.confidence >= HIGH_CONFIDENCE) {
    return { cls: 'alert', glyph: '!' };
  }
  if (detection.detected) return { cls: 'check', glyph: '?' };
  return { cls: 'none', glyph: '—' };
}

function recommendation(detection: Detection): string {
  if (!detection.detected) return 'Not present in supplied imagery';
  return detection.confidence >= HIGH_CONFIDENCE
    ? 'Present — confirm on site'
    : 'Possibly present — verify';
}

/**
 * One assessment category, split into two clearly separated halves: what the
 * model asserted (blue) and what the specialist determined (green / red /
 * amber). The split keeps each claim attributable to whoever made it.
 *
 * For meters and backflow assemblies a third element appears: the system of
 * record. Those are utility assets the CIS already tracks, so the model is a
 * second observer rather than the source of truth, and the useful output is
 * whether the two agree.
 */
export const FindingCard = ({
  category,
  detection,
  review,
  imageSourceTypes,
  recordsTag,
  stale,
  reconciliation,
  onChange,
  onDecide,
  onUndo,
  onNoteChange,
}: FindingCardProps) => {
  const mark = markFor(detection);
  const decided = review.status !== 'pending';
  const reasons =
    review.status === 'rejected'
      ? REASON_CODES.rejected
      : review.status === 'needs_field_visit'
        ? REASON_CODES.needs_field_visit
        : null;

  return (
    <article
      className={clsx(
        'fcard',
        `is-${review.status}`,
        decided && !stale && 'is-settled',
        stale && 'is-stale'
      )}
    >
      <header className="fcard-head">
        <span className={clsx('mark', mark.cls)} aria-hidden="true">
          {mark.glyph}
        </span>
        <div className="fcard-titles">
          <h3 className="fcard-title">{CATEGORY_LABELS[category]}</h3>
          <div className="fcard-tags">
            {imageSourceTypes.map((source) => (
              <Tag key={source} variant="photo">
                {SOURCE_TAG_LABELS[source]}
              </Tag>
            ))}
            {recordsTag && <Tag variant="records">{recordsTag}</Tag>}
          </div>
        </div>
        <span className={clsx('verdict', verdictClass(review.status))}>
          {DECISION_LABELS[review.status]}
        </span>
      </header>

      {stale && (
        <p className="fcard-stale">
          <AlertTriangle size={13} />
          The model’s assertion changed since this decision was recorded — worth re-reviewing.
        </p>
      )}

      {/* --------------- System of record, where one exists --------------- */}
      {reconciliation && (
        <div className={clsx('fcard-cis', `is-${reconciliation.state}`)}>
          <span className="fcard-cis-icon">
            <Database size={13} />
          </span>
          <div className="fcard-cis-body">
            <div className="fcard-cis-row">
              <span>
                <b>System of record:</b> {reconciliation.ofRecord}
              </span>
              <span>
                <b>Imagery:</b> {reconciliation.observed}
              </span>
              <span
                className={clsx(
                  'fcard-cis-state',
                  reconciliation.state === 'discrepancy' && 'is-flag'
                )}
              >
                {reconciliation.state === 'discrepancy'
                  ? 'Discrepancy'
                  : reconciliation.state === 'agree'
                    ? 'Agrees'
                    : reconciliation.state === 'no-record'
                      ? 'No record'
                      : '—'}
              </span>
            </div>
            <p>{reconciliation.implication}</p>
          </div>
        </div>
      )}

      <div className="fcard-split">
        {/* ---------------- AI side ---------------- */}
        <section className="fpane fpane-ai">
          <p className="fpane-label">
            <Bot size={13} />
            AI finding
          </p>

          <p className="fpane-verdict">{recommendation(detection)}</p>
          <StrengthMeter confidence={detection.confidence} />
          {!decided && detection.confidence <= 0 && <Pill variant="neutral">Not scored</Pill>}

          <label className="fpane-check">
            <input
              type="checkbox"
              checked={detection.detected}
              onChange={(e) => onChange({ ...detection, detected: e.target.checked })}
            />
            Detected (assessor-confirmed)
          </label>

          {category === 'meters' && (
            <label className="fpane-field">
              Meters visible in imagery
              <input
                type="number"
                min={0}
                value={detection.count ?? 0}
                onChange={(e) => {
                  const parsed = Number(e.target.value);
                  onChange({
                    ...detection,
                    count: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
                  });
                }}
                className="fpane-num input-focus"
              />
            </label>
          )}

          <label className="fpane-field">
            Model notes
            <textarea
              value={detection.notes}
              onChange={(e) => onChange({ ...detection, notes: e.target.value })}
              rows={2}
              placeholder="No notes returned for this category."
              className="input-focus"
            />
          </label>
        </section>

        {/* ------------- Inspector side ------------- */}
        <section className="fpane fpane-human">
          <p className="fpane-label">
            <MapPinned size={13} />
            Inspector determination
          </p>

          <div className="fpane-decide">
            {decided ? (
              <>
                <p className={clsx('fpane-outcome', review.status)}>
                  {review.status === 'confirmed' ? (
                    <Check size={15} />
                  ) : review.status === 'rejected' ? (
                    <X size={15} />
                  ) : (
                    <MapPinned size={15} />
                  )}
                  {DECISION_LABELS[review.status]}
                </p>
                {/*
                  Confirmed, because Undo is the one genuinely destructive
                  control in the review. It clears decidedAt, decidedBy, the
                  reason code AND the modelAsserted/modelConfidence snapshot —
                  i.e. the signed audit record of what the specialist saw at
                  the moment they decided. ReviewForm argues at length that
                  bulk-decide is "a liability hazard, not a convenience";
                  erasing a signed determination on one misclick is the same
                  hazard pointed the other way.
                */}
                <button
                  type="button"
                  onClick={() => {
                    const ok = window.confirm(
                      `Undo the "${DECISION_LABELS[review.status]}" determination for ${CATEGORY_LABELS[category]}?\n\n` +
                        'This clears the decision, the reason code, and the record of what the model asserted when it was signed. It cannot be recovered.'
                    );
                    if (ok) onUndo();
                  }}
                  className="btn btn-sm btn-ghost"
                >
                  <RotateCcw size={13} />
                  Undo
                </button>
              </>
            ) : (
              <div className="fpane-actions">
                <button
                  type="button"
                  onClick={() => onDecide('confirmed', null)}
                  className="btn btn-sm btn-confirm"
                >
                  <Check size={13} />
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => onDecide('rejected', REASON_CODES.rejected[0].id)}
                  className="btn btn-sm btn-reject"
                >
                  <X size={13} />
                  Reject
                </button>
                {/* The most common real outcome of a desktop screen. */}
                <button
                  type="button"
                  onClick={() =>
                    onDecide('needs_field_visit', REASON_CODES.needs_field_visit[0].id)
                  }
                  className="btn btn-sm btn-field"
                >
                  <MapPinned size={13} />
                  Field visit
                </button>
              </div>
            )}
          </div>

          {reasons && (
            <label className="fpane-field">
              Reason
              <select
                value={review.reasonCode ?? reasons[0].id}
                onChange={(e) => onDecide(review.status as Decision, e.target.value)}
                className="input-focus"
              >
                {reasons.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="fpane-field">
            Inspector note
            <textarea
              value={review.note}
              onChange={(e) => onNoteChange(e.target.value)}
              rows={1}
              placeholder="Recorded against the determination, separate from the model's notes"
              className="input-focus"
            />
          </label>

          {review.decidedAt ? (
            <p className="fpane-stamp">
              {review.decidedBy ?? 'Inspector'} · {new Date(review.decidedAt).toLocaleString()}
              {review.modelConfidence !== null && (
                <> · model was at {Math.round(review.modelConfidence * 100)}%</>
              )}
            </p>
          ) : (
            <p className="fpane-stamp is-muted">No determination recorded yet.</p>
          )}
        </section>
      </div>
    </article>
  );
};

function verdictClass(status: CategoryReview['status']): string {
  if (status === 'confirmed') return 'ok';
  if (status === 'rejected') return 'no';
  if (status === 'needs_field_visit') return 'field';
  return 'pending';
}
