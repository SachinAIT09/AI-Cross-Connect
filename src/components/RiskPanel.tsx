import { clsx } from 'clsx';
import { AlertTriangle, ShieldCheck, Sparkles, UserCheck } from 'lucide-react';
import type { RiskResult } from '../utils/risk';
import { RISK_TIER_CLASS } from '../types/platform';
import { RiskGauge } from './ui/RiskGauge';

interface RiskPanelProps {
  risk: RiskResult;
  /** Compact mode drops the factor list — used in the report preview. */
  compact?: boolean;
}

export const RiskPanel = ({ risk, compact = false }: RiskPanelProps) => {
  const coverage = Math.round(risk.reviewCoverage * 100);

  return (
    <div className={clsx('riskpanel', RISK_TIER_CLASS[risk.tier])}>
      <div className="riskpanel-gauge">
        <RiskGauge score={risk.score} tier={risk.tier} size={172} />
        <p className="riskpanel-headline">{risk.headline}</p>
        {risk.activeFactors.length > 0 && (
          <p className="riskpanel-coverage">
            <UserCheck size={13} />
            {coverage}% of contributing factors inspector-verified
          </p>
        )}
      </div>

      {!compact && (
        <div className="riskpanel-factors">
          <p className="riskpanel-label">Contributing factors</p>

          {risk.activeFactors.length === 0 ? (
            <div className="riskfactor is-clear">
              <span className="riskfactor-mark">
                <ShieldCheck size={14} />
              </span>
              <div>
                <strong>No hazard indicators</strong>
                <p>Nothing in the imagery or registry raised a cross-connection concern.</p>
              </div>
            </div>
          ) : (
            <ul className="riskfactor-list">
              {risk.activeFactors.map((f) => (
                <li
                  key={f.id}
                  className={clsx(
                    'riskfactor',
                    `sev-${f.severity}`,
                    f.origin === 'inferred' && 'is-inferred'
                  )}
                >
                  <span className="riskfactor-mark">
                    <AlertTriangle size={13} />
                  </span>
                  <div className="riskfactor-body">
                    <strong>
                      {f.label}
                      <span className="riskfactor-source" title="Where this evidence came from">
                        {f.source}
                      </span>
                      {/*
                        The client specified three triggers: a well on the
                        property, multiple meters, a tank. Everything else in
                        this model is our own domain logic, and it says so here
                        rather than reading as though it had been asked for.
                      */}
                      {f.origin === 'inferred' && (
                        <span
                          className="riskfactor-inferred"
                          title="Not a client-specified trigger — domain logic added by this system"
                        >
                          inferred
                        </span>
                      )}
                      {f.humanConfirmed && (
                        <span className="riskfactor-verified" title="Confirmed by the inspector">
                          <UserCheck size={11} />
                          verified
                        </span>
                      )}
                    </strong>
                    <p>{f.detail}</p>
                  </div>
                  <span className="riskfactor-impact">+{f.impact}</span>
                </li>
              ))}
            </ul>
          )}

          {/* Protection is recorded here, never as a positive contribution to
              the score — an earlier revision added points for detecting a
              backflow assembly, which is backwards. */}
          {risk.mitigations.length > 0 && (
            <div className="riskmitigations">
              <p className="riskpanel-label">Mitigating factors</p>
              <ul>
                {risk.mitigations.map((m) => (
                  <li key={m.id}>
                    <span className="riskmit-mark">
                      <ShieldCheck size={13} />
                    </span>
                    <div>
                      <strong>{m.label}</strong>
                      <p>{m.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Factors evaluated but not triggered — shown so the score is auditable. */}
          {risk.factors.some((f) => !f.active) && (
            <details className="riskfactor-cleared">
              <summary>{risk.factors.filter((f) => !f.active).length} factors evaluated and cleared</summary>
              <ul>
                {risk.factors
                  .filter((f) => !f.active)
                  .map((f) => (
                    <li key={f.id}>{f.label}</li>
                  ))}
              </ul>
            </details>
          )}

          {risk.requiredProtection && (
            <div className="riskpanel-protection">
              <Sparkles size={14} />
              <div>
                <strong>Indicated containment: {risk.requiredProtection}</strong>
                <p>
                  Indicative only. The binding requirement is set by the adopted local
                  cross-connection ordinance, not by this tool.
                </p>
              </div>
            </div>
          )}

          <div className="riskpanel-reco">
            <p className="riskpanel-label">Recommended action</p>
            <p>{risk.recommendation}</p>
          </div>
        </div>
      )}
    </div>
  );
};
