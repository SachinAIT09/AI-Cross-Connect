import { CheckCircle2, CircleSlash, HelpCircle, ShieldAlert } from 'lucide-react';
import { clsx } from 'clsx';
import type { RiskResult } from '../utils/risk';
import { DISPOSITION_LABEL } from '../utils/risk';

/** Model confidence as a whole percent — matches how FindingCard reports it. */
const pct = (confidence: number) => `${Math.round(confidence * 100)}%`;

/**
 * The three deterministic rules, shown as a fixed roster.
 *
 * Every rule renders whether or not it fired. A "Not detected" row is a
 * positive statement — this was checked and came back clear — and omitting the
 * rules that did not fire would leave the reader unable to tell "clear" from
 * "never looked at". That distinction is the whole point of REQUIRES REVIEW.
 */

const DISPOSITION_TONE: Record<RiskResult['disposition'], string> = {
  HIGH_RISK: 'is-high',
  REQUIRES_REVIEW: 'is-review',
  LOW_RISK: 'is-low',
};

export const RiskIndicatorsPanel = ({
  risk,
  /** The report renders on paper and cannot rely on hover or colour alone. */
  print = false,
}: {
  risk: RiskResult;
  print?: boolean;
}) => (
  <div className={clsx('riskind', print && 'riskind-print')}>
    <ul className="riskind-list">
      {risk.rules.map((rule) => (
        <li
          key={rule.id}
          className={clsx(
            'riskind-row',
            rule.triggered && 'is-triggered',
            !rule.triggered && !rule.analysed && 'is-unchecked'
          )}
        >
          <span className="riskind-icon" aria-hidden="true">
            {rule.triggered ? (
              <ShieldAlert size={15} />
            ) : rule.analysed ? (
              <CircleSlash size={14} />
            ) : (
              <HelpCircle size={14} />
            )}
          </span>
          <span className="riskind-body">
            <span className="riskind-label">
              {rule.label}
              {/*
                "Verified" alone was ambiguous on a Not-detected row — verified
                as present, or verified as absent? A rejected finding sets
                humanConfirmed too, so both states occur and they mean opposite
                things. The label now says which.
              */}
              {rule.humanConfirmed && (
                <span
                  className="riskind-verified"
                  title={
                    rule.triggered
                      ? 'The inspector confirmed this finding'
                      : 'The inspector reviewed this and found nothing'
                  }
                >
                  <CheckCircle2 size={11} />
                  {rule.triggered ? 'Inspector confirmed' : 'Inspector cleared'}
                </span>
              )}
            </span>
            <span className="riskind-evidence">{rule.evidence}</span>
          </span>
          <span className="riskind-meta">
            {/*
              Three states, not two. "Not analysed" is amber and distinct from
              "Not detected" — the first says nobody looked, the second says
              somebody looked and found nothing. Rendering them identically is
              how an unchecked property gets filed as clear.
            */}
            <span
              className={clsx(
                'riskind-state',
                rule.triggered ? 'is-yes' : rule.analysed ? 'is-no' : 'is-unknown'
              )}
            >
              {rule.triggered ? 'Detected' : rule.analysed ? 'Not detected' : 'Not analysed'}
            </span>
            <span className="riskind-source">{rule.source}</span>
            {rule.confidence !== null && (
              <span className="riskind-conf mono">{pct(rule.confidence)}</span>
            )}
          </span>
        </li>
      ))}
    </ul>

    <div className={clsx('riskind-verdict', DISPOSITION_TONE[risk.disposition])}>
      <div className="riskind-verdict-top">
        <span className="riskind-verdict-label">Overall risk</span>
        <span className="riskind-verdict-value">{DISPOSITION_LABEL[risk.disposition]}</span>
      </div>

      {/*
        The client asked for the reason, not just the verdict. When no rule
        fired there is nothing to enumerate, so the panel says what was checked
        instead of showing an empty list.
      */}
      <p className="riskind-reason-label">Reason</p>
      {risk.riskReasons.length > 0 ? (
        <ul className="riskind-reasons">
          {risk.riskReasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : (
        <p className="riskind-reason-none">
          {risk.disposition === 'LOW_RISK'
            ? 'The well registry, street-view and satellite checks all completed and none of the hazard rules were met.'
            : 'No hazard rule was met, but at least one input has not been checked — see the recommendation below.'}
        </p>
      )}

      <p className="riskind-reason-label">Recommendation</p>
      <p className="riskind-reco">{risk.recommendation}</p>
    </div>
  </div>
);
