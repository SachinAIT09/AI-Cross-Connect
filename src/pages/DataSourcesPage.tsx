import { clsx } from 'clsx';
import { Check, Database, HardDriveDownload, History, Layers, Trash2 } from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { SectionCard } from '../components/ui/SectionCard';
import { StatCard } from '../components/ui/StatCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { ImportDatasetPanel } from '../components/datasources/ImportDatasetPanel';
import { DatasetValidationPanel } from '../components/datasources/DatasetValidationPanel';
import { PropertyExplorer } from '../components/datasources/PropertyExplorer';
import { DataSourceSummary } from '../components/datasources/DataSourceSummary';
import type { Dataset, DatasetRow } from '../types/dataSource';
import { DATASET_STATUS_TONE, IMPORT_METHOD_LABEL } from '../types/dataSource';
import type { PropertyAssessment } from '../types/assessment';
import type { PropertyRecord } from '../types/platform';

/** Where the user is inside the Data Sources module itself. */
export type DataSourceStep = 'import' | 'validate' | 'explore';

const STEPS: { id: DataSourceStep; label: string }[] = [
  { id: 'import', label: 'Import' },
  { id: 'validate', label: 'Validate' },
  { id: 'explore', label: 'Explore' },
];

interface DataSourcesPageProps {
  datasets: Dataset[];
  activeDataset: Dataset | null;
  step: DataSourceStep;
  property: PropertyRecord | null;
  assessment: PropertyAssessment;
  registryLabel: string | null;
  registryChecked: boolean;
  onImported: (dataset: Dataset) => void;
  onStepChange: (step: DataSourceStep) => void;
  onDiscard: () => void;
  onSelectDataset: (id: string) => void;
  onRemoveDataset: (id: string) => void;
  onSelectRow: (row: DatasetRow) => void;
  onHome: () => void;
}

export const DataSourcesPage = ({
  datasets,
  activeDataset,
  step,
  property,
  assessment,
  registryLabel,
  registryChecked,
  onImported,
  onStepChange,
  onDiscard,
  onSelectDataset,
  onRemoveDataset,
  onSelectRow,
  onHome,
}: DataSourcesPageProps) => {
  const totalRows = datasets.reduce((n, d) => n + d.rows, 0);
  const assessable = datasets.reduce(
    (n, d) => n + d.records.filter((r) => !r.blockedReason).length,
    0
  );
  const flagged = totalRows - assessable;

  const reachedValidate = Boolean(activeDataset);
  const reachedExplore = Boolean(activeDataset) && activeDataset?.status !== 'Validation Failed';

  const canGo = (target: DataSourceStep) =>
    target === 'import' || (target === 'validate' && reachedValidate) || (target === 'explore' && reachedExplore);

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Assessment Queue', onClick: onHome }, { label: 'Data Sources' }]}
        title="Data Sources"
        subtitle="Import, validate and manage the property datasets that feed every assessment."
        meta={
          <>
            <StatusBadge tone="neutral">
              <Layers size={12} />
              {datasets.length} dataset{datasets.length === 1 ? '' : 's'} loaded
            </StatusBadge>
            {activeDataset && (
              <StatusBadge tone={DATASET_STATUS_TONE[activeDataset.status]}>
                {activeDataset.name} · {activeDataset.status}
              </StatusBadge>
            )}
          </>
        }
      />

      {/* ---------------------- module stepper ---------------------- */}
      <nav className="dsteps" aria-label="Data source workflow">
        {STEPS.map((s, i) => {
          const currentIndex = STEPS.findIndex((x) => x.id === step);
          const done = i < currentIndex;
          const active = s.id === step;
          const usable = canGo(s.id) && !active;
          return (
            <button
              key={s.id}
              type="button"
              className={clsx('dstep', done && 'is-done', active && 'is-active')}
              onClick={() => usable && onStepChange(s.id)}
              disabled={!usable && !active}
              aria-current={active ? 'step' : undefined}
            >
              <span className="dstep-dot">{done ? <Check size={12} strokeWidth={3} /> : i + 1}</span>
              {s.label}
            </button>
          );
        })}
      </nav>

      {/* ---------------------- portfolio KPIs ---------------------- */}
      <div className="stat-grid">
        <StatCard
          label="Datasets loaded"
          value={datasets.length}
          delta={datasets.length === 0 ? 'Import one to begin' : 'In this session'}
          icon={<Database size={16} />}
          help="Datasets imported during this session."
        />
        <StatCard
          label="Total records"
          value={totalRows.toLocaleString()}
          delta="Across all loaded datasets"
          icon={<Layers size={16} />}
        />
        <StatCard
          label="Ready to assess"
          value={assessable.toLocaleString()}
          delta={totalRows > 0 ? `${Math.round((assessable / totalRows) * 100)}% of records` : '—'}
          deltaTone="up"
          tone="ok"
          icon={<Check size={16} />}
          help="Records that passed validation and carry usable coordinates."
        />
        <StatCard
          label="Flagged rows"
          value={flagged.toLocaleString()}
          delta={flagged === 0 ? 'No gaps found' : 'Need attention before assessment'}
          deltaTone={flagged === 0 ? 'flat' : 'down'}
          tone={flagged === 0 ? 'ok' : 'warn'}
          icon={<HardDriveDownload size={16} />}
        />
      </div>

      {/* ---------------------- SECTION 1 ---------------------- */}
      {step === 'import' && <ImportDatasetPanel onImported={onImported} />}

      {/* ---------------------- SECTION 2 ---------------------- */}
      {step === 'validate' && activeDataset && (
        <DatasetValidationPanel
          dataset={activeDataset}
          onContinue={() => onStepChange('explore')}
          onDiscard={onDiscard}
        />
      )}

      {/* ---------------------- SECTION 3 ---------------------- */}
      {step === 'explore' && activeDataset && (
        <PropertyExplorer dataset={activeDataset} onSelect={onSelectRow} />
      )}

      {/* ---------------------- SECTION 4 + library ---------------------- */}
      <div className="dsource-grid">
        <DataSourceSummary
          dataset={activeDataset}
          property={property}
          assessment={assessment}
          registryLabel={registryLabel}
          registryChecked={registryChecked}
        />

        <SectionCard
          title="Dataset Library"
          subtitle="Everything imported in this session"
          icon={<History size={16} />}
        >
          {datasets.length === 0 ? (
            <div className="emptystate">
              <Database size={24} />
              <p className="emptystate-title">No datasets yet</p>
              <p className="emptystate-text">
                Upload a file, import from a URL, or load one of the connected datasets above.
              </p>
            </div>
          ) : (
            <ul className="dslibrary">
              {datasets.map((d) => (
                <li key={d.id} className={clsx('dslib-row', activeDataset?.id === d.id && 'is-active')}>
                  <button type="button" className="dslib-main" onClick={() => onSelectDataset(d.id)}>
                    <span className="dslib-icon">
                      <Database size={15} />
                    </span>
                    <span className="dslib-body">
                      <strong>{d.name}</strong>
                      <span>
                        {IMPORT_METHOD_LABEL[d.method]} · {d.rows.toLocaleString()} rows ·{' '}
                        {d.columns} cols · {new Date(d.importedAt).toLocaleTimeString()}
                      </span>
                    </span>
                    <StatusBadge tone={DATASET_STATUS_TONE[d.status]}>{d.status}</StatusBadge>
                  </button>
                  <button
                    type="button"
                    className="dslib-remove"
                    // Confirmed: nothing is persisted, so a removed dataset and
                    // its validation report cannot be recovered without
                    // re-importing the source file.
                    onClick={() => {
                      const ok = window.confirm(
                        `Remove "${d.name}"?\n\n${d.rows.toLocaleString()} row(s) and their validation report will be discarded. This cannot be undone — the source file would have to be imported again.`
                      );
                      if (ok) onRemoveDataset(d.id);
                    }}
                    title="Remove this dataset"
                    aria-label={`Remove ${d.name}`}
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </>
  );
};
