import { useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import {
  AlertTriangle,
  Building2,
  Check,
  Cpu,
  Database,
  FileText,
  Loader2,
  Satellite,
  ScanSearch,
  ShieldAlert,
  Car,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { PropertyRecord } from '../types/platform';
import type { PropertyAssessment } from '../types/assessment';
import { ANALYSIS_ENGINE_LABEL } from '../services/vision';

export interface StepOutcome {
  ok: boolean;
  message?: string;
}

type StepState = 'queued' | 'running' | 'done' | 'failed' | 'skipped';

interface StepDef {
  id: string;
  label: string;
  detail: string;
  icon: ReactNode;
  /** Minimum time the step stays on screen, so the sequence stays readable. */
  dwell: number;
  /** Real work, when the step has any. Absent steps are presentation only. */
  work?: 'registry' | 'vision';
  /** A failure here does not stop the run. */
  optional?: boolean;
}

/*
 * The pipeline, in source order.
 *
 * Presentation steps and working steps are interleaved so the sequence reads
 * as the assessment actually proceeds: registry first (it can settle Rule 1
 * without any imagery), then street view for meters, then satellite for tanks,
 * then the rule evaluation.
 *
 * IMPORTANT: only the steps carrying `work` do anything. The vision model runs
 * two passes — street-level and aerial (see services/visionMerge) — but they
 * are issued CONCURRENTLY inside the single awaited `vision` step, so both
 * results land at the same moment. "Running tank detection" is therefore a
 * presentation stage over the aerial pass's already-returned findings, and is
 * labelled as analysis of them rather than as a second inference. Pacing one
 * await across two progress rows that each claim to be live inference would
 * misrepresent what the product does.
 */
const STEPS: StepDef[] = [
  {
    id: 'property',
    label: 'Loading property',
    detail: 'Resolving parcel, service account and system-of-record linkage',
    icon: <Building2 size={16} />,
    dwell: 600,
  },
  {
    id: 'registry',
    label: 'Checking public well registry',
    detail: 'Querying government groundwater records within one mile',
    icon: <Database size={16} />,
    dwell: 900,
    work: 'registry',
    optional: true,
  },
  {
    id: 'street',
    label: 'Retrieving street-level imagery',
    detail: 'Aligning curbside perspective with the service address',
    icon: <Car size={16} />,
    dwell: 650,
  },
  {
    id: 'vision',
    label: 'Running AI meter detection',
    detail: `${ANALYSIS_ENGINE_LABEL} — street-level and aerial review of the attached imagery`,
    icon: <Cpu size={16} />,
    dwell: 1200,
    work: 'vision',
  },
  {
    id: 'satellite',
    label: 'Retrieving aerial imagery',
    detail: 'Resolving the aerial tile for the parcel envelope',
    icon: <Satellite size={16} />,
    dwell: 700,
  },
  {
    id: 'tanks',
    label: 'Running tank detection',
    detail: 'Reading storage-vessel findings from the vision result',
    icon: <ScanSearch size={16} />,
    dwell: 800,
  },
  {
    id: 'risk',
    label: 'Generating risk assessment',
    detail: 'Evaluating the well, multiple-meter and tank rules',
    icon: <ShieldAlert size={16} />,
    dwell: 850,
  },
  {
    id: 'report',
    label: 'Preparing report',
    detail: 'Drafting the determination narrative and recommendation',
    icon: <FileText size={16} />,
    dwell: 750,
  },
];

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface AiProcessingPageProps {
  property: PropertyRecord;
  assessment: PropertyAssessment;
  registryLabel: string;
  runRegistryLookup: () => Promise<StepOutcome>;
  runVisionAnalysis: () => Promise<StepOutcome>;
  onComplete: () => void;
  onCancel: () => void;
}

/**
 * The assessment run screen.
 *
 * The animation is real: `registry` awaits the live government registry query
 * and `vision` awaits the actual call to the configured provider (Bedrock by
 * default, OpenAI when selected). Each step also honours a minimum
 * dwell time so a fast response doesn't flash past unread — the sequence is
 * paced for a human watching it, but never fabricated.
 *
 * A registry failure is non-fatal (marked `skipped`, the run continues). A
 * vision failure halts the run and offers a retry, because there is no
 * assessment without it.
 */
export const AiProcessingPage = ({
  property,
  assessment,
  registryLabel,
  runRegistryLookup,
  runVisionAnalysis,
  onComplete,
  onCancel,
}: AiProcessingPageProps) => {
  const [states, setStates] = useState<Record<string, StepState>>(() =>
    Object.fromEntries(STEPS.map((s) => [s.id, 'queued' as StepState]))
  );
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [fatal, setFatal] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  /**
   * StrictMode double-invokes effects in development, which makes this subtle.
   *
   * The naive guard — "if already running, return" — deadlocks: mount 1 starts
   * the pipeline, its cleanup sets cancelled, mount 2 returns early without
   * clearing that flag, and the in-flight loop then bails on its first check.
   * The screen sits at 0% forever.
   *
   * So the cancel flag is re-armed on *every* mount, and the run guard is keyed
   * to the attempt number. A StrictMode remount un-cancels the existing run; a
   * genuine unmount leaves it cancelled because no remount follows.
   */
  const runningAttemptRef = useRef(-1);
  const cancelledRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = false;
    if (runningAttemptRef.current === attempt) return;
    runningAttemptRef.current = attempt;

    const setState = (id: string, state: StepState) =>
      setStates((prev) => ({ ...prev, [id]: state }));

    (async () => {
      for (const step of STEPS) {
        if (cancelledRef.current) return;
        setState(step.id, 'running');

        let outcome: StepOutcome = { ok: true };
        const work =
          step.work === 'registry'
            ? runRegistryLookup()
            : step.work === 'vision'
              ? runVisionAnalysis()
              : Promise.resolve<StepOutcome>({ ok: true });

        const [result] = await Promise.all([work, delay(step.dwell)]);
        outcome = result;

        if (cancelledRef.current) return;

        if (!outcome.ok) {
          if (step.optional) {
            setState(step.id, 'skipped');
            setNotes((prev) => ({ ...prev, [step.id]: outcome.message ?? 'Skipped' }));
            continue;
          }
          setState(step.id, 'failed');
          setNotes((prev) => ({ ...prev, [step.id]: outcome.message ?? 'Failed' }));
          setFatal(outcome.message ?? 'The image analysis could not complete this assessment.');
          return;
        }

        setState(step.id, 'done');
      }

      if (cancelledRef.current) return;
      await delay(420);
      if (!cancelledRef.current) onComplete();
    })();

    return () => {
      cancelledRef.current = true;
    };
    // `attempt` re-arms the pipeline on retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const completed = STEPS.filter(
    (s) => states[s.id] === 'done' || states[s.id] === 'skipped'
  ).length;
  const percent = Math.round((completed / STEPS.length) * 100);
  const activeStep = STEPS.find((s) => states[s.id] === 'running');

  const retry = () => {
    setStates(Object.fromEntries(STEPS.map((s) => [s.id, 'queued' as StepState])));
    setNotes({});
    setFatal(null);
    // Bumping the attempt is what re-arms the run guard.
    setAttempt((n) => n + 1);
  };

  return (
    <div className="processing">
      <div className="processing-head">
        <span className="processing-eyebrow">AI Property Assessment</span>
        <h1>{property.address}</h1>
        <p>
          {assessment.images.length} image{assessment.images.length === 1 ? '' : 's'} ·{' '}
          {property.parcelNumber} · {registryLabel}
        </p>
      </div>

      {/* The ring is now determinate — it sweeps with `percent` rather than
          looping decoratively, so it reports progress instead of implying it. */}
      <div
        className="processing-ring"
        aria-hidden="true"
        style={{ ['--p' as string]: fatal ? 0 : percent }}
      >
        <div className={clsx('pulse', fatal && 'is-stopped')}>
          <span />
        </div>
        <div className="processing-percent mono">{percent}%</div>
      </div>

      <div className="processing-progress">
        <div className="processing-bar">
          <span style={{ width: `${percent}%` }} className={clsx(fatal && 'is-failed')} />
        </div>
        <p className="processing-caption" aria-live="polite">
          {fatal
            ? 'Assessment halted'
            : activeStep
              ? activeStep.detail
              : 'Assessment complete — opening review'}
        </p>
      </div>

      <ol className="processing-steps">
        {STEPS.map((step) => {
          const state = states[step.id];
          return (
            <li key={step.id} className={clsx('pstep', `is-${state}`)}>
              <span className="pstep-icon">
                {state === 'running' ? (
                  <Loader2 size={16} className="spin" />
                ) : state === 'done' ? (
                  <Check size={16} strokeWidth={3} />
                ) : state === 'failed' ? (
                  <X size={16} strokeWidth={3} />
                ) : state === 'skipped' ? (
                  <AlertTriangle size={15} />
                ) : (
                  step.icon
                )}
              </span>
              <div className="pstep-body">
                <strong>{step.label}</strong>
                <span>{notes[step.id] ?? step.detail}</span>
              </div>
              <span className="pstep-state">
                {state === 'done'
                  ? 'Complete'
                  : state === 'running'
                    ? 'Running'
                    : state === 'failed'
                      ? 'Failed'
                      : state === 'skipped'
                        ? 'Skipped'
                        : 'Queued'}
              </span>
            </li>
          );
        })}
      </ol>

      {fatal ? (
        <div className="processing-error">
          <AlertTriangle size={17} />
          <div>
            <strong>Assessment could not complete</strong>
            <p>{fatal}</p>
          </div>
          <div className="btnrow">
            <button type="button" className="btn btn-ghost" onClick={onCancel}>
              Back to property
            </button>
            <button type="button" className="btn btn-primary" onClick={retry}>
              Retry assessment
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn btn-ghost processing-cancel" onClick={onCancel}>
          Cancel and return to property
        </button>
      )}
    </div>
  );
};
