import type { PropertyRecord, RiskTier } from '../types/platform';

/**
 * The state of a territory run.
 *
 * Deliberately a plain immutable record with pure reducers rather than a set of
 * `useState` counters. Two reasons, and the second is the one that bites:
 *
 *   1. Progress numbers are DERIVED (`batchProgress`), never tracked. Hand-kept
 *      counters and a per-parcel status map are two sources of truth for the
 *      same fact, and they drift the first time a settle path is added.
 *   2. Updates arrive from several workers interleaved, so every reducer takes
 *      the previous job and returns a new one — safe to call from inside a
 *      `setState` updater, which is the only place they are called.
 *
 * Nothing here is persisted. A reload loses the run, exactly as it loses the
 * open assessment today; that is a property of having no backend, not of this
 * module.
 */

export type BatchRunStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface BatchRunState {
  propertyId: string;
  address: string;
  status: BatchRunStatus;
  /** Populated only on 'done' — the tier the run computed. */
  tier: RiskTier | null;
  /** Populated only on 'failed'. */
  error: string | null;
  /** Non-fatal degradations from a completed run. */
  warnings: string[];
}

export interface BatchJob {
  status: 'running' | 'finished';
  startedAt: string;
  finishedAt: string | null;
  /** Whether a stop was requested. Queued parcels then settle as 'cancelled'. */
  cancelRequested: boolean;
  /** Input order, so the progress list is stable while workers interleave. */
  order: string[];
  runs: Record<string, BatchRunState>;
}

export interface BatchProgress {
  total: number;
  queued: number;
  running: number;
  done: number;
  failed: number;
  cancelled: number;
  /** Settled either way — the numerator of the progress bar. */
  settled: number;
}

export function startBatchJob(properties: readonly PropertyRecord[], startedAt: string): BatchJob {
  const runs: Record<string, BatchRunState> = {};
  for (const property of properties) {
    runs[property.id] = {
      propertyId: property.id,
      address: property.address,
      status: 'queued',
      tier: null,
      error: null,
      warnings: [],
    };
  }
  return {
    status: 'running',
    startedAt,
    finishedAt: null,
    cancelRequested: false,
    order: properties.map((p) => p.id),
    runs,
  };
}

/** Applies a patch to one run. A run the job does not own is ignored, not created. */
function patchRun(job: BatchJob, propertyId: string, patch: Partial<BatchRunState>): BatchJob {
  const existing = job.runs[propertyId];
  if (!existing) return job;
  return { ...job, runs: { ...job.runs, [propertyId]: { ...existing, ...patch } } };
}

export function markRunning(job: BatchJob, propertyId: string): BatchJob {
  return patchRun(job, propertyId, { status: 'running' });
}

export function markDone(
  job: BatchJob,
  propertyId: string,
  tier: RiskTier,
  warnings: string[]
): BatchJob {
  return patchRun(job, propertyId, { status: 'done', tier, error: null, warnings });
}

export function markFailed(job: BatchJob, propertyId: string, error: string): BatchJob {
  return patchRun(job, propertyId, { status: 'failed', error, tier: null });
}

export function markCancelled(job: BatchJob, propertyId: string): BatchJob {
  return patchRun(job, propertyId, { status: 'cancelled', error: null, tier: null });
}

export function requestCancel(job: BatchJob): BatchJob {
  return { ...job, cancelRequested: true };
}

export function finishBatchJob(job: BatchJob, finishedAt: string): BatchJob {
  return { ...job, status: 'finished', finishedAt };
}

export function batchProgress(job: BatchJob): BatchProgress {
  const progress: BatchProgress = {
    total: job.order.length,
    queued: 0,
    running: 0,
    done: 0,
    failed: 0,
    cancelled: 0,
    settled: 0,
  };
  for (const id of job.order) {
    const run = job.runs[id];
    if (!run) continue;
    progress[run.status] += 1;
  }
  progress.settled = progress.done + progress.failed + progress.cancelled;
  return progress;
}

/** Runs in input order — the progress list must not reshuffle as workers settle. */
export function orderedRuns(job: BatchJob): BatchRunState[] {
  return job.order.map((id) => job.runs[id]).filter((run): run is BatchRunState => Boolean(run));
}
