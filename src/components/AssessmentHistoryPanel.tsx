import { Clock } from 'lucide-react';
import type { HistoryEntry } from '../types/platform';
import { RiskBadge } from './ui/StatusBadge';

interface AssessmentHistoryPanelProps {
  entries: HistoryEntry[];
}

/**
 * Prior inspections for the parcel. Demo data in this POC — a deployment would
 * read these from the utility's inspection system of record.
 */
export const AssessmentHistoryPanel = ({ entries }: AssessmentHistoryPanelProps) => {
  if (entries.length === 0) {
    return (
      <div className="emptystate">
        <Clock size={24} />
        <p className="emptystate-title">No prior inspections on file</p>
        <p className="emptystate-text">This will be the first recorded assessment for this parcel.</p>
      </div>
    );
  }

  return (
    <div className="history">
      <ol className="timeline">
        {entries.map((e, i) => (
          <li key={e.id} className="timeline-item">
            <span className="timeline-dot" aria-hidden="true" />
            {i < entries.length - 1 && <span className="timeline-line" aria-hidden="true" />}
            <div className="timeline-card">
              <div className="timeline-top">
                <time className="mono">{e.date}</time>
                <RiskBadge tier={e.risk} />
              </div>
              <p className="timeline-status">{e.status}</p>
              <p className="timeline-note">{e.note}</p>
              <div className="timeline-meta">
                <span>Inspector · {e.inspector}</span>
                <span className="mono">AI confidence {Math.round(e.aiConfidence * 100)}%</span>
              </div>
            </div>
          </li>
        ))}
      </ol>

      <div className="tablewrap history-table">
        <table className="dt">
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
            {entries.map((e) => (
              <tr key={e.id}>
                <td className="mono text-soft">{e.date}</td>
                <td className="text-soft">{e.status}</td>
                <td className="text-soft">{e.inspector}</td>
                <td>
                  <RiskBadge tier={e.risk} />
                </td>
                <td className="mono text-soft">{Math.round(e.aiConfidence * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
