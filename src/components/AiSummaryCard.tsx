import { Sparkles } from 'lucide-react';
import type { AssessmentSummary } from '../utils/summary';

interface AiSummaryCardProps {
  summary: AssessmentSummary;
  /** Model + run context, shown in the footer so the narrative is attributable. */
  modelLabel: string;
  generatedAt: string | null;
}

/**
 * The assessment narrative. Composed locally from the findings on screen (see
 * `utils/summary.ts`) rather than a second model call, so it can never disagree
 * with the cards below it.
 */
export const AiSummaryCard = ({ summary, modelLabel, generatedAt }: AiSummaryCardProps) => (
  <section className="aisummary">
    <div className="aisummary-head">
      <span className="aisummary-badge">
        <Sparkles size={13} />
        AI Assessment Summary
      </span>
      {generatedAt && (
        <span className="aisummary-time">Generated {new Date(generatedAt).toLocaleString()}</span>
      )}
    </div>

    <p className="aisummary-lead">{summary.headline}</p>

    <div className="aisummary-body">
      {summary.detail.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>

    {summary.highlights.length > 0 && (
      <dl className="aisummary-chips">
        {summary.highlights.map((h) => (
          <div key={h.label}>
            <dt>{h.label}</dt>
            <dd>{h.value}</dd>
          </div>
        ))}
      </dl>
    )}

    <p className="aisummary-foot">
      Drafted from <b>{modelLabel}</b> output and government registry records. Advisory only — a
      certified specialist makes the determination.
    </p>
  </section>
);
