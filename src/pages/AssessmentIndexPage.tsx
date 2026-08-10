import type { ReactNode } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Inbox,
} from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { SectionCard } from '../components/ui/SectionCard';
import { AssessmentStatusBadge, RiskBadge } from '../components/ui/StatusBadge';
import { groupPropertiesByStatus } from '../utils/assessmentStatus';
import type { PropertyRecord } from '../types/platform';

interface AssessmentIndexPageProps {
  properties: PropertyRecord[];
  onOpenProperty: (propertyId: string) => void;
  title: string;
  subtitle: string;
  /**
   * Which status groups this hub shows. The two nav items that render this
   * page mean different things — "Active Assessment" is open work,
   * "Determinations" is the filed record — so they show disjoint groups
   * rather than the same three sections under different headers.
   */
  mode: 'active' | 'determinations';
}

/**
 * The landing view for the "Active Assessment" and "Determinations" nav
 * items when nothing is currently open. Both items used to be locked until a
 * property with findings was loaded — but they always unlocked together, so
 * the lock read as friction rather than a real gate. This is what they open
 * to instead: every property, grouped by where it actually stands.
 */
export const AssessmentIndexPage = ({
  properties,
  onOpenProperty,
  title,
  subtitle,
  mode,
}: AssessmentIndexPageProps) => {
  const { notStarted, inProgress, completed } = groupPropertiesByStatus(properties);

  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />

      {mode === 'active' ? (
        <>
          <StatusGroup
            title="In Progress"
            subtitle="Review underway — open one to pick up where it left off"
            icon={<ClipboardCheck size={16} />}
            properties={inProgress}
            emptyText="Nothing currently in review."
            onOpenProperty={onOpenProperty}
          />

          <StatusGroup
            title="Not Started"
            subtitle="No assessment run yet"
            icon={<Inbox size={16} />}
            properties={notStarted}
            emptyText="Every property has at least started review."
            onOpenProperty={onOpenProperty}
          />
        </>
      ) : (
        <StatusGroup
          title="Filed"
          subtitle="Determination complete"
          icon={<CheckCircle2 size={16} />}
          properties={completed}
          emptyText="No determinations filed yet."
          onOpenProperty={onOpenProperty}
        />
      )}
    </>
  );
};

interface StatusGroupProps {
  title: string;
  subtitle: string;
  icon: ReactNode;
  properties: PropertyRecord[];
  emptyText: string;
  onOpenProperty: (propertyId: string) => void;
}

const StatusGroup = ({
  title,
  subtitle,
  icon,
  properties,
  emptyText,
  onOpenProperty,
}: StatusGroupProps) => (
  <SectionCard
    title={title}
    subtitle={`${subtitle} · ${properties.length} ${properties.length === 1 ? 'property' : 'properties'}`}
    icon={icon}
    flush={properties.length > 0}
  >
    {properties.length === 0 ? (
      <div className="emptystate">
        <ClipboardList size={24} />
        <p className="emptystate-title">Nothing here</p>
        <p className="emptystate-text">{emptyText}</p>
      </div>
    ) : (
      <div className="tablewrap">
        <table className="dt dt-rows">
          <thead>
            <tr>
              <th>Property</th>
              <th>Water District</th>
              <th>Status</th>
              <th>Risk</th>
              <th aria-label="Open" />
            </tr>
          </thead>
          <tbody>
            {properties.map((p) => (
              <tr
                key={p.id}
                className="is-clickable"
                onClick={() => onOpenProperty(p.id)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenProperty(p.id);
                  }
                }}
              >
                <td>
                  <span className="cell-strong">{p.address}</span>
                  <span className="cell-sub mono">{p.parcelNumber}</span>
                </td>
                <td className="text-soft">{p.waterDistrict}</td>
                <td>
                  <AssessmentStatusBadge status={p.assessmentStatus} />
                </td>
                <td>{p.riskTier ? <RiskBadge tier={p.riskTier} disposition={p.disposition} /> : <span className="text-muted-dim">—</span>}</td>
                <td className="cell-go">
                  <ArrowRight size={14} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </SectionCard>
);
