import type { AssessmentFindings, FindingCategory } from '../types/assessment';
import type { CisRecord } from '../types/platform';

/**
 * Reconciliation between the utility's system of record and what the model saw.
 *
 * Meters and backflow assemblies are utility assets: permitted, inventoried,
 * and — for assemblies — tested annually under the ordinance. The utility
 * already knows how many meters are on an account. Asking a vision model to
 * *establish* that is pointless; asking it to *disagree* with the record is
 * valuable, because a disagreement usually means an unrecorded connection.
 *
 * So the model is a second observer here, not the source of truth. Where the
 * two disagree, the discrepancy is the finding.
 */

export type ReconcileState = 'agree' | 'discrepancy' | 'no-record' | 'not-applicable';

export interface Reconciliation {
  category: FindingCategory;
  label: string;
  /** What the CIS says. */
  ofRecord: string;
  /** What the model reported. */
  observed: string;
  state: ReconcileState;
  /** Plain-English consequence, shown to the inspector. */
  implication: string;
}

/** Is a backflow assembly's annual test overdue as of `today`? */
export function isTestOverdue(cis: CisRecord, today = new Date()): boolean {
  const due = cis.backflowAssembly.testDueOn;
  if (!cis.backflowAssembly.present || !due) return false;
  const dueDate = new Date(due);
  return Number.isFinite(dueDate.getTime()) && dueDate < today;
}

export function reconcileMeters(
  findings: AssessmentFindings | null,
  cis: CisRecord
): Reconciliation {
  const recorded = cis.meterCount;
  const analysed = findings?.meters.analysed ?? false;
  const observed = analysed && findings?.meters.detected ? findings.meters.count : 0;

  let state: ReconcileState = 'agree';
  let implication = 'Imagery is consistent with the metered services on this account.';

  if (recorded === 0) {
    state = 'no-record';
    implication = 'No metered service on file for this parcel — confirm the account is linked.';
  } else if (!findings) {
    state = 'not-applicable';
    implication = 'No assessment has been run against this parcel yet.';
  } else if (!analysed) {
    /*
     * The case this function used to get wrong.
     *
     * With no street-level imagery, `meters.detected` is false and every
     * comparison below falls through to the initialised default — so the panel
     * reported "Imagery is consistent with the metered services on this
     * account" and FindingCard painted it "Agrees", for a property where no
     * imagery of the meters existed at all. There is nothing to agree with.
     */
    state = 'not-applicable';
    implication =
      'No street-level imagery was analysed, so the record has nothing to be checked against. Attach a street view or drive-by photograph to reconcile the meter count.';
  } else if (observed > recorded) {
    state = 'discrepancy';
    implication = `Imagery suggests ${observed} services against ${recorded} on file. An unrecorded connection is a cross-connection risk in its own right and should be surveyed.`;
  } else if (observed < recorded && findings.meters.detected) {
    state = 'discrepancy';
    implication = `Fewer services visible than recorded. Likely obstructed rather than absent — no action unless the field visit disagrees.`;
  }

  return {
    category: 'meters',
    label: 'Metered services',
    ofRecord: recorded === 0 ? 'None on file' : `${recorded} on file`,
    // "None visible" claims someone looked. Only say it when someone did.
    observed: !analysed ? 'Not analysed' : findings?.meters.detected ? `${observed} visible` : 'None visible',
    state,
    implication,
  };
}

export function reconcileBackflow(
  findings: AssessmentFindings | null,
  cis: CisRecord
): Reconciliation {
  const assembly = cis.backflowAssembly;
  const analysed = findings?.backflowAssemblies.analysed ?? false;
  const observed = (analysed && findings?.backflowAssemblies.detected) ?? false;
  const overdue = isTestOverdue(cis);

  let state: ReconcileState = 'agree';
  let implication = 'No assembly on file and none visible — consistent.';

  if (assembly.present && overdue) {
    // An overdue test is a compliance fact from the record alone, so it stands
    // whether or not any imagery was analysed.
    state = 'discrepancy';
    implication = `${assembly.type ?? 'Assembly'} on file but its annual test was due ${assembly.testDueOn}. This is a compliance exception regardless of the imagery.`;
  } else if (findings && !analysed) {
    /*
     * Without street-level imagery this used to report a DISCREPANCY against an
     * assembly on file — "was not visible" — when nothing had looked for it.
     */
    state = 'not-applicable';
    implication = assembly.present
      ? `${assembly.type ?? 'Assembly'} is on file. No street-level imagery was analysed, so it has not been checked against the service.`
      : 'No assembly on file, and no street-level imagery was analysed to check the service for one.';
  } else if (assembly.present && observed) {
    state = 'agree';
    implication = `${assembly.type ?? 'Assembly'} on file and visible in the imagery. Protection confirmed by both sources.`;
  } else if (assembly.present && !observed) {
    state = 'discrepancy';
    implication = `${assembly.type ?? 'Assembly'} is on file but was not visible. Assemblies are frequently enclosed — verify on the next visit rather than assuming removal.`;
  } else if (!assembly.present && observed) {
    state = 'discrepancy';
    implication =
      'An assembly appears to be installed but none is on file. It is unpermitted and untested — add it to the inventory and schedule a test.';
  } else if (!assembly.present && !findings) {
    state = 'not-applicable';
    implication = 'No assessment has been run against this parcel yet.';
  }

  return {
    category: 'backflowAssemblies',
    label: 'Backflow assembly',
    ofRecord: assembly.present
      ? `${assembly.type ?? 'Assembly'} · tested ${assembly.lastTested ?? 'unknown'}`
      : 'None on file',
    // As with meters: "Not visible" is a claim that someone looked.
    observed: !findings ? '—' : !analysed ? 'Not analysed' : observed ? 'Visible' : 'Not visible',
    state,
    implication,
  };
}

/** Only meters and assemblies have a system of record to reconcile against. */
export function reconcileAll(
  findings: AssessmentFindings | null,
  cis: CisRecord
): Reconciliation[] {
  return [reconcileMeters(findings, cis), reconcileBackflow(findings, cis)];
}
