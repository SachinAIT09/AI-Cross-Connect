import { clsx } from 'clsx';
import {
  Camera,
  Car,
  Check,
  Database,
  FileSpreadsheet,
  Layers,
  Minus,
  Satellite,
  Waves,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { SectionCard } from '../ui/SectionCard';
import type { Dataset } from '../../types/dataSource';
import type { PropertyAssessment } from '../../types/assessment';
import type { PropertyRecord } from '../../types/platform';

type FeedState = 'ready' | 'pending' | 'absent';

interface Feed {
  id: string;
  label: string;
  value: string;
  state: FeedState;
  icon: ReactNode;
}

const STATE_LABEL: Record<FeedState, string> = {
  ready: 'Ready',
  pending: 'Pending',
  absent: 'Not available',
};

interface DataSourceSummaryProps {
  dataset: Dataset | null;
  property: PropertyRecord | null;
  assessment: PropertyAssessment;
  registryLabel: string | null;
  registryChecked: boolean;
}

/**
 * Section 4 — provenance for whatever assessment is currently staged.
 *
 * Its job is reassurance before the model runs: every input the assessment will
 * draw on, and whether it is actually present. States are read from live app
 * state, so this panel cannot claim an input the assessment does not have.
 */
export const DataSourceSummary = ({
  dataset,
  property,
  assessment,
  registryLabel,
  registryChecked,
}: DataSourceSummaryProps) => {
  const satellite = assessment.images.filter((i) => i.sourceType === 'satellite').length;
  const street = assessment.images.filter((i) => i.sourceType === 'street_view').length;
  const driveBy = assessment.images.filter((i) => i.sourceType === 'drive_by').length;
  const hasCoords = assessment.latitude !== null && assessment.longitude !== null;

  const feeds: Feed[] = [
    {
      id: 'dataset',
      label: 'Property dataset',
      value: dataset ? dataset.sourceLabel.split(' · ')[0] : 'No dataset loaded',
      state: dataset ? 'ready' : 'absent',
      icon: <FileSpreadsheet size={15} />,
    },
    {
      id: 'record',
      label: 'Selected property',
      value: property ? property.address : 'None selected',
      state: property ? 'ready' : 'pending',
      icon: <Layers size={15} />,
    },
    {
      id: 'coords',
      label: 'Coordinates',
      value: hasCoords
        ? `${assessment.latitude?.toFixed(5)}, ${assessment.longitude?.toFixed(5)}`
        : 'Not geocoded',
      state: hasCoords ? 'ready' : 'pending',
      icon: <Database size={15} />,
    },
    {
      id: 'registry',
      label: 'Well registry',
      value: registryChecked
        ? `Checked · ${registryLabel ?? 'registry'}`
        : registryLabel
          ? `Connected · ${registryLabel}`
          : 'No registry selected',
      state: registryLabel ? 'ready' : 'absent',
      icon: <Waves size={15} />,
    },
    {
      id: 'satellite',
      label: 'Satellite images',
      value: satellite > 0 ? `${satellite} attached` : 'Not attached',
      state: satellite > 0 ? 'ready' : 'pending',
      icon: <Satellite size={15} />,
    },
    {
      id: 'street',
      label: 'Street view',
      value: street > 0 ? `${street} attached` : 'Not attached',
      state: street > 0 ? 'ready' : 'pending',
      icon: <Car size={15} />,
    },
    {
      id: 'driveby',
      label: 'Drive-by photos',
      value: driveBy > 0 ? `${driveBy} attached` : 'Not attached',
      state: driveBy > 0 ? 'ready' : 'pending',
      icon: <Camera size={15} />,
    },
  ];

  const ready = feeds.filter((f) => f.state === 'ready').length;
  const percent = Math.round((ready / feeds.length) * 100);

  return (
    <SectionCard
      title="Data Source Summary"
      subtitle="What this assessment will draw on, and what is still missing"
      icon={<Database size={16} />}
    >
      <div className="dss-meter">
        <div className="dss-meter-top">
          <span>Inputs available</span>
          <b className="mono">
            {ready} / {feeds.length}
          </b>
        </div>
        <div className="dv-bar">
          <span className={clsx(percent === 100 && 'is-full', percent < 100 && 'is-part')} style={{ width: `${percent}%` }} />
        </div>
      </div>

      <ul className="dss-list">
        {feeds.map((f) => (
          <li key={f.id} className={clsx('dss-row', `is-${f.state}`)}>
            <span className="dss-icon">{f.icon}</span>
            <span className="dss-body">
              <strong>{f.label}</strong>
              <span>{f.value}</span>
            </span>
            <span className="dss-state">
              {f.state === 'ready' ? <Check size={11} strokeWidth={3} /> : <Minus size={11} />}
              {STATE_LABEL[f.state]}
            </span>
          </li>
        ))}
      </ul>

      <p className="scard-note">
        Imagery is attached on the Property Overview screen; the registry is queried during the AI
        assessment run. Nothing here is required to browse a dataset — only to start an assessment.
      </p>
    </SectionCard>
  );
};
