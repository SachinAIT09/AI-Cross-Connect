import type { PropertyRecord } from '../types/platform';

/**
 * Buckets every property by where it stands, for the "nothing currently open"
 * view behind the Active Assessment / Determinations nav items. `Assessed` and
 * `Escalated` both mean a determination was filed — the difference is what
 * happens next, not whether the work is done.
 */
export function groupPropertiesByStatus(properties: PropertyRecord[]) {
  return {
    notStarted: properties.filter((p) => p.assessmentStatus === 'Not assessed'),
    inProgress: properties.filter((p) => p.assessmentStatus === 'In review'),
    completed: properties.filter(
      (p) => p.assessmentStatus === 'Assessed' || p.assessmentStatus === 'Escalated'
    ),
  };
}
