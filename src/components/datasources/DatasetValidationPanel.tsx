import { clsx } from 'clsx';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ClipboardCheck,
  RotateCcw,
  X,
} from 'lucide-react';
import { SectionCard } from '../ui/SectionCard';
import { StatusBadge } from '../ui/StatusBadge';
import type { CheckLevel, Dataset } from '../../types/dataSource';
import { DATASET_KIND_LABEL, DATASET_STATUS_TONE, IMPORT_METHOD_LABEL } from '../../types/dataSource';

const LEVEL_ICON: Record<CheckLevel, typeof Check> = {
  pass: Check,
  warn: AlertTriangle,
  fail: X,
};

const STATUS_COPY: Record<Dataset['status'], string> = {
  Ready: 'Every required field mapped cleanly. This dataset can be used as-is.',
  'Needs Attention':
    'The dataset is usable, but some rows carry gaps. Affected rows are marked in the explorer and cannot be assessed until resolved.',
  'Validation Failed':
    'A required field could not be mapped. Correct the source file and re-import before continuing.',
};

interface DatasetValidationPanelProps {
  dataset: Dataset;
  onContinue: () => void;
  onDiscard: () => void;
}

export const DatasetValidationPanel = ({
  dataset,
  onContinue,
  onDiscard,
}: DatasetValidationPanelProps) => {
  const passes = dataset.checks.filter((c) => c.level === 'pass').length;
  const warnings = dataset.checks.filter((c) => c.level === 'warn').length;
  const failures = dataset.checks.filter((c) => c.level === 'fail').length;
  const blocked = dataset.records.filter((r) => r.blockedReason).length;
  const assessable = dataset.rows - blocked;
  const readyPercent = dataset.rows === 0 ? 0 : Math.round((assessable / dataset.rows) * 100);

  return (
    <SectionCard
      title="Dataset Validation"
      subtitle="Column mapping and row-level integrity, checked on import"
      icon={<ClipboardCheck size={16} />}
      actions={
        <>
          <StatusBadge tone={DATASET_STATUS_TONE[dataset.status]}>{dataset.status}</StatusBadge>
        </>
      }
    >
      {/* ---------------------- dataset metadata ---------------------- */}
      <dl className="datalist">
        <div>
          <dt>Dataset name</dt>
          <dd>{dataset.name}</dd>
        </div>
        <div>
          <dt>Dataset type</dt>
          <dd>{DATASET_KIND_LABEL[dataset.kind]}</dd>
        </div>
        <div>
          <dt>Import method</dt>
          <dd>{IMPORT_METHOD_LABEL[dataset.method]}</dd>
        </div>
        <div>
          <dt>Source</dt>
          <dd className="mono dv-source">{dataset.sourceLabel}</dd>
        </div>
        <div>
          <dt>Rows</dt>
          <dd className="mono">{dataset.rows.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Columns</dt>
          <dd className="mono">{dataset.columns}</dd>
        </div>
        <div>
          <dt>Import time</dt>
          <dd className="mono">{new Date(dataset.importedAt).toLocaleString()}</dd>
        </div>
        <div>
          <dt>Imported by</dt>
          <dd>{dataset.importedBy}</dd>
        </div>
        <div>
          <dt>Registry region</dt>
          <dd>{dataset.region}</dd>
        </div>
      </dl>

      {!dataset.parsed && (
        <div className="notice notice-info">
          <AlertTriangle size={16} />
          <div>
            <strong>Simulated import</strong>
            <div>
              Rows for this source were supplied by a stand-in payload — an .xlsx binary or a remote
              URL, neither of which can be read in the browser. The validation below still ran
              against those rows for real.
            </div>
          </div>
        </div>
      )}

      {/* ---------------------- readiness bar ---------------------- */}
      <div className="dv-readiness">
        <div className="dv-readiness-top">
          <span>Rows ready for assessment</span>
          <b className="mono">
            {assessable.toLocaleString()} / {dataset.rows.toLocaleString()}
          </b>
        </div>
        <div className="dv-bar">
          <span
            className={clsx(readyPercent === 100 ? 'is-full' : readyPercent >= 60 && 'is-part')}
            style={{ width: `${readyPercent}%` }}
          />
        </div>
        <div className="dv-tally">
          <span className="dv-chip is-pass">
            <Check size={11} strokeWidth={3} /> {passes} passed
          </span>
          <span className="dv-chip is-warn">
            <AlertTriangle size={11} /> {warnings} warning{warnings === 1 ? '' : 's'}
          </span>
          <span className="dv-chip is-fail">
            <X size={11} strokeWidth={3} /> {failures} failed
          </span>
        </div>
      </div>

      {/* ---------------------- results ---------------------- */}
      <div>
        <p className="riskpanel-label">Validation results</p>
        <ul className="checklist">
          {dataset.checks.map((check) => {
            const Icon = LEVEL_ICON[check.level];
            return (
              <li key={check.id} className={clsx('checkrow', `lvl-${check.level}`)}>
                <span className="checkrow-mark">
                  <Icon size={12} strokeWidth={check.level === 'warn' ? 2 : 3} />
                </span>
                <div className="checkrow-body">
                  <strong>{check.label}</strong>
                  <p>{check.detail}</p>
                </div>
                {check.count !== undefined && (
                  <span className="checkrow-count mono">{check.count}</span>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* ---------------------- overall status ---------------------- */}
      <div className={clsx('dv-verdict', `is-${DATASET_STATUS_TONE[dataset.status]}`)}>
        <div>
          <p className="dv-verdict-label">Overall dataset status</p>
          <p className="dv-verdict-status">{dataset.status}</p>
          <p className="dv-verdict-copy">{STATUS_COPY[dataset.status]}</p>
        </div>
        <div className="btnrow">
          <button type="button" className="btn btn-ghost" onClick={onDiscard}>
            <RotateCcw size={15} />
            Discard &amp; re-import
          </button>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={onContinue}
            disabled={dataset.status === 'Validation Failed'}
            title={
              dataset.status === 'Validation Failed'
                ? 'Resolve the failed checks before continuing'
                : 'Open the property explorer'
            }
          >
            Continue
            <ArrowRight size={16} />
          </button>
        </div>
      </div>

      {/* ---------------------- column map ---------------------- */}
      <details className="dv-columns">
        <summary>{dataset.columns} source columns detected</summary>
        <div className="dv-columnchips">
          {dataset.columnNames.map((c) => (
            <span key={c} className="mono">
              {c}
            </span>
          ))}
        </div>
      </details>
    </SectionCard>
  );
};
