import { clsx } from 'clsx';
import { AlertTriangle, Check, Database, MapPinned, RotateCcw, X } from 'lucide-react';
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

/** Meters carry a count; every other category does not. Read-only either way. */
type ReportedDetection = Detection & { count?: number };

const SOURCE_TAG_LABELS: Record<ImageSourceType, string> = {
  satellite: 'Aerial photo',
  street_view: 'Street photo',
  drive_by: 'Drive-by photo',
};

interface FindingCardProps {
  category: FindingCategory;
  detection: ReportedDetection;
  review: CategoryReview;
  recordsTag: string | null;
  stale: boolean;
  /** System-of-record comparison. Only meters and assemblies have one. */
  reconciliation: Reconciliation | null;
  onDecide: (status: Decision, reasonCode: string | null) => void;
  onUndo: () => void;
  onNoteChange: (note: string) => void;
}

function markFor(detection: Detection): { cls: string; glyph: string } {
  // An unexamined category is a question, not a clean negative — it must not
  // share the em-dash that means "looked, found nothing".
  if (!detection.analysed) return { cls: 'unknown', glyph: '?' };
  if (detection.detected && detection.confidence >= HIGH_CONFIDENCE) {
    return { cls: 'alert', glyph: '!' };
  }
  if (detection.detected) return { cls: 'check', glyph: '?' };
  return { cls: 'none', glyph: '—' };
}

function recommendation(detection: Detection): string {
  /*
   * "Not present in supplied imagery" was returned for categories where no
   * imagery capable of answering them had been supplied at all — a fabricated
   * negative on the screen where the inspector signs off.
   */
  if (!detection.analysed) return 'Not analysed — no imagery of this kind supplied';
  if (!detection.detected) return 'Not present in supplied imagery';
  return detection.confidence >= HIGH_CONFIDENCE
    ? 'Present — confirm on site'
    : 'Possibly present — verify';
}

/**
 * One assessment category, as a single decision row.
 *
 * This was previously two side-by-side panes — the assessment on the left, the
 * inspector on the right — each about 230px wide on a full-size screen. Every
 * verdict wrapped onto two lines, the note field was one row tall behind a
 * scrollbar, and only two of the four categories fitted on screen, so a
 * routine four-category review meant constant scrolling.
 *
 * It now reads top to bottom in the order the work happens: what was found,
 * what the system of record says, what you decide, and why. The decision is
 * the only interactive element until one is made, which is what makes the row
 * scannable — an inspector with nothing to change should be able to see all
 * four categories and act without reading a form.
 *
 * For meters and backflow assemblies the system of record appears too. Those
 * are utility assets the CIS already tracks, so the assessment is a second
 * observer rather than the source of truth, and the useful output is whether
 * the two agree.
 */
export const FindingCard = ({
  category,
  detection,
  review,
  recordsTag,
  stale,
  reconciliation,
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
            {/*
              ONE tag, from this finding's own source.

              This used to render the deduped set of every attached image's
              source type, identically on all four cards — so a Tanks card
              showed "Street photo" whenever any street image existed, even
              though the aerial pass is the only one that ever sees tanks. The
              tag described the upload set, not the evidence.
            */}
            {detection.analysed && detection.source && (
              <Tag variant="photo">{SOURCE_TAG_LABELS[detection.source]}</Tag>
            )}
            {!detection.analysed && <Tag variant="records">Not analysed</Tag>}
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
          The AI assessment changed since this decision was recorded — worth re-reviewing.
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

      {/* --------------------- The finding, read only --------------------- */}
      {/*
        A record of what was reported, not a form.
        This pane used to carry an editable "Detected" checkbox and an editable
        notes field, so an inspector could rewrite the assessment they were
        being asked to judge. That destroyed the original claim and quietly
        corrupted the accuracy measurement, which compares what the assessment
        asserted against what the inspector decided. The inspector's view now
        lives entirely in their determination and note, where it is attributed
        to them.
      */}
      <div className="fcard-finding">
        <p className="fcard-verdict">{recommendation(detection)}</p>
        {detection.analysed ? (
          <StrengthMeter confidence={detection.confidence} />
        ) : (
          <Pill variant="neutral">No imagery analysed</Pill>
        )}
        {category === 'meters' && detection.analysed && detection.detected && (
          <span className="fcard-count">
            {detection.count === 1 ? '1 meter visible' : `${detection.count ?? 0} meters visible`}
          </span>
        )}
      </div>

      {detection.notes.trim() && <p className="fcard-notes">{detection.notes}</p>}

      {/* ---------------------- The determination ---------------------- */}
      <div className="fcard-decide">
        {decided ? (
          <div className="fcard-outcome-row">
            <p className={clsx('fcard-outcome', review.status)}>
              {review.status === 'confirmed' ? (
                <Check size={15} />
              ) : review.status === 'rejected' ? (
                <X size={15} />
              ) : (
                <MapPinned size={15} />
              )}
              {DECISION_LABELS[review.status]}
            </p>
            {reasons && (
              <label className="fcard-reason">
                <span className="sr-only">Reason</span>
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
            {/*
              Confirmed, because Undo is the one genuinely destructive control
              in the review. It clears decidedAt, decidedBy, the reason code
              AND the assertion snapshot — the signed record of what the
              specialist saw at the moment they decided.
            */}
            <button
              type="button"
              onClick={() => {
                const ok = window.confirm(
                  `Undo the "${DECISION_LABELS[review.status]}" determination for ${CATEGORY_LABELS[category]}?

` +
                    'This clears the decision, the reason code, and the record of what the assessment reported when it was signed. It cannot be recovered.'
                );
                if (ok) onUndo();
              }}
              className="btn btn-sm btn-ghost fcard-undo"
            >
              <RotateCcw size={13} />
              Undo
            </button>
          </div>
        ) : (
          <div className="fcard-actions">
            <button
              type="button"
              onClick={() => onDecide('confirmed', null)}
              className="btn btn-sm btn-confirm"
            >
              <Check size={13} />
              Confirm present
            </button>
            <button
              type="button"
              onClick={() => onDecide('rejected', REASON_CODES.rejected[0].id)}
              className="btn btn-sm btn-reject"
            >
              <X size={13} />
              Not present
            </button>
            {/* The most common real outcome of a desktop screen. */}
            <button
              type="button"
              onClick={() => onDecide('needs_field_visit', REASON_CODES.needs_field_visit[0].id)}
              className="btn btn-sm btn-field"
            >
              <MapPinned size={13} />
              Field visit
            </button>
          </div>
        )}
      </div>

      {/* The note is only meaningful once a determination exists to attach it to. */}
      {decided && (
        <label className="fcard-note">
          <span>Inspector note</span>
          <textarea
            value={review.note}
            onChange={(e) => onNoteChange(e.target.value)}
            rows={2}
            placeholder="Optional — recorded against this determination"
            className="input-focus"
          />
        </label>
      )}

      {review.decidedAt && (
        <p className="fcard-stamp">
          {review.decidedBy ?? 'Inspector'} · {new Date(review.decidedAt).toLocaleString()}
          {review.modelConfidence !== null && (
            <> · assessment reported {Math.round(review.modelConfidence * 100)}%</>
          )}
        </p>
      )}

    </article>
  );
};

function verdictClass(status: CategoryReview['status']): string {
  if (status === 'confirmed') return 'ok';
  if (status === 'rejected') return 'no';
  if (status === 'needs_field_visit') return 'field';
  return 'pending';
}
