import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from './components/layout/AppShell';
import { GlobalSearch } from './components/GlobalSearch';
import { useToast } from './components/ToastContext';
import { WorkQueuePage } from './pages/WorkQueuePage';
import { DashboardPage } from './pages/DashboardPage';
import { PropertyOverviewPage } from './pages/PropertyOverviewPage';
import { AiProcessingPage } from './pages/AiProcessingPage';
import type { StepOutcome } from './pages/AiProcessingPage';
import { AssessmentPage } from './pages/AssessmentPage';
import { AssessmentIndexPage } from './pages/AssessmentIndexPage';
import { ReportPage } from './pages/ReportPage';
import { DataSourcesPage } from './pages/DataSourcesPage';
import type { DataSourceStep } from './pages/DataSourcesPage';
import { analyzePropertyImages } from './services/vision';
import {
  DEFAULT_RADIUS_LABEL,
  describeRecordCount,
  resolveWellProvider,
  wellDatasetProviders,
} from './services/wellDataset';
import { geocodeAddress } from './services/geocode';
import { exportAssessmentAsCsv, exportAssessmentAsJson } from './services/exportAssessment';
import { runAssessment } from './services/assessmentRun';
import type { WellContainmentSummary } from './services/wellFusion';
import { resolveWellContainment } from './services/wellFusion';
import { assessRisk } from './utils/risk';
import { buildSummary } from './utils/summary';
import { Cancelled, mapWithConcurrency } from './utils/concurrency';
import type { BatchJob } from './utils/batchRun';
import {
  finishBatchJob,
  markCancelled,
  markDone,
  markFailed,
  markRunning,
  requestCancel,
  startBatchJob,
} from './utils/batchRun';
import {
  CURRENT_INSPECTOR,
  DEMO_PROPERTIES,
  GENERIC_HISTORY,
  PROPERTY_HISTORY,
  RECENT_PROPERTY_IDS,
} from './data/demoData';
import { storedAssessmentFor } from './data/demoAssessments';
import type { IntegrationReceipt, IntegrationTargetKey } from './services/integrations';
import { sendDetermination } from './services/integrations';
import { IntegrationError } from './services/integrationError';
import type { StoredAssessment } from './data/demoAssessments';
import type {
  Decision,
  FindingCategory,
  IntegrationHandoff,
  PropertyAssessment,
  PropertyImage,
} from './types/assessment';
import { CATEGORY_LABELS, DECISION_LABELS, emptyReviews } from './types/assessment';
import type { AssessmentStatus, PropertyRecord, WorkflowStage } from './types/platform';
import type { Dataset, DatasetRow } from './types/dataSource';
import { toPropertyRecord } from './types/dataSource';

function newAssessment(): PropertyAssessment {
  return {
    id: `${Date.now()}`,
    address: '',
    latitude: null,
    longitude: null,
    images: [],
    aiFindings: null,
    reviews: emptyReviews(),
    wellMatch: null,
    containment: null,
    status: 'idle',
    error: null,
    handoffs: [],
  };
}

function assessmentForProperty(property: PropertyRecord): PropertyAssessment {
  return {
    ...newAssessment(),
    address: property.address,
    latitude: property.latitude,
    longitude: property.longitude,
  };
}

/**
 * Hash routing.
 *
 * There is no router dependency and no server-side persistence, so this syncs
 * the stage to `location.hash` and nothing more. That is deliberately modest:
 * it gives the browser Back/Forward buttons real meaning inside the app and
 * makes the address bar reflect where you are — the two things whose absence
 * reads as "this isn't a real product".
 *
 * It does NOT pretend to deep-link into an assessment. Assessment state lives
 * in memory, so a cold load of `#assessment` has no property or findings to
 * restore and falls back to the queue rather than showing a broken shell.
 */
const COLD_START_SAFE: WorkflowStage[] = ['queue', 'dashboard', 'datasources'];

function stageFromHash(): WorkflowStage {
  const raw = window.location.hash.replace(/^#\/?/, '') as WorkflowStage;
  return COLD_START_SAFE.includes(raw) ? raw : 'queue';
}

/**
 * How many parcels a territory run assesses at once.
 *
 * This bounds MODEL calls, which is the one thing `services/http.ts` cannot do.
 * That module spaces requests per host, so registry queries and imagery tiles
 * pace themselves no matter how many parcels are in flight — but both vision
 * SDKs hold their own transport and never pass through it. Each parcel issues
 * two concurrent passes, so this ceiling means at most eight open multimodal
 * calls, which is where the providers stay comfortable.
 *
 * Raising it does not make a run proportionally faster: a parcel is dominated by
 * model latency, not by ours.
 */
const BATCH_CONCURRENCY = 4;

/**
 * What the registry lookup reports back to the inspector.
 *
 * The old wording was `"3 records found within ~1 mile"`, which answered a
 * question nobody asked and let a reader infer the one they did. This leads
 * with the on-parcel answer and keeps the radius count as supporting context,
 * because "records nearby" and "a well on this parcel" are different facts and
 * only the second one is a finding.
 *
 * `undetermined` is stated as its own outcome, never folded into the negative.
 */
function containmentMessage(
  match: { matched: boolean; recordCount: number; truncated: boolean },
  containment: WellContainmentSummary
): string {
  const nearby = match.matched
    ? `${describeRecordCount(match)} within ${DEFAULT_RADIUS_LABEL}`
    : `no records within ${DEFAULT_RADIUS_LABEL}`;

  switch (containment.overall) {
    case 'on_parcel_by_apn':
      return `Well registered to this parcel — ${nearby}.`;
    case 'on_parcel':
      return `Well found on this parcel — ${nearby}.`;
    case 'ambiguous':
      return `A well sits on this parcel's boundary and needs review — ${nearby}.`;
    case 'off_parcel':
      return `No well on this parcel — ${nearby}, all off-parcel.`;
    default:
      return `On-parcel status could not be determined — ${nearby}.`;
  }
}

function App() {
  // The work queue is the landing surface: the software tells the inspector
  // what to work on rather than asking them to guess an address.
  const [stage, setStage] = useState<WorkflowStage>(stageFromHash);
  const [properties, setProperties] = useState<PropertyRecord[]>(DEMO_PROPERTIES);
  const [recentIds, setRecentIds] = useState<string[]>(RECENT_PROPERTY_IDS);
  const [property, setProperty] = useState<PropertyRecord | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  const [assessment, setAssessment] = useState<PropertyAssessment>(newAssessment());
  const [wellLookupBusy, setWellLookupBusy] = useState(false);
  const [geocodeBusy, setGeocodeBusy] = useState(false);
  const [wellProviderKey, setWellProviderKey] = useState('ca_oswcr');
  const [analysedAt, setAnalysedAt] = useState<string | null>(null);
  /**
   * Which registry actually produced `assessment.wellMatch`. Without this,
   * changing the dropdown left California results on screen under a New York
   * label with nothing marking them stale — a contradiction that would be a
   * compliance defect if screenshotted into a file.
   */
  const [matchProviderKey, setMatchProviderKey] = useState<string | null>(null);
  /** Imagery is not retained for a previously filed assessment. */
  const [archivedImageCount, setArchivedImageCount] = useState<number | null>(null);

  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [activeDatasetId, setActiveDatasetId] = useState<string | null>(null);
  const [dataStep, setDataStep] = useState<DataSourceStep>('import');

  const { showToast } = useToast();

  // ---------------------------------------------------------------------
  // Navigation
  // ---------------------------------------------------------------------

  const reachable = useMemo<WorkflowStage[]>(() => {
    const stages: WorkflowStage[] = ['queue', 'dashboard', 'datasources'];
    if (property) stages.push('overview');
    if (assessment.aiFindings) stages.push('assessment', 'report');
    return stages;
  }, [property, assessment.aiFindings]);

  const navigate = useCallback(
    (next: WorkflowStage) => {
      // The processing screen is a transient run, never a destination.
      if (next === 'processing') return;
      if (!reachable.includes(next)) return;
      setStage(next);
    },
    [reachable]
  );

  /**
   * Opens "Active Assessment" / "Determinations" with nothing currently
   * loaded — the only caller is the Sidebar's `alwaysAvailable` rung, once
   * neither the gated stage nor its fallback is reachable. Deliberately
   * bypasses `reachable`: those two nav items are never locked, and the
   * render below shows a status hub instead of the real page when there is
   * no property/findings to show. `reachable`, `navigate()` and the
   * WorkflowStepper are untouched by this.
   */
  const openAssessmentHub = (target: WorkflowStage) => setStage(target);

  // --- keep the URL and the Back button in step with the stage -------------
  const reachableRef = useRef(reachable);
  reachableRef.current = reachable;
  // Read inside async callbacks that may resolve after a navigation.
  const stageRef = useRef(stage);
  stageRef.current = stage;

  /*
   * Which parcel the user is actually looking at, readable synchronously.
   *
   * Every async handler below (AI run, registry lookup, geocode) captures this
   * before its `await` and re-checks it after. Without that, a request issued
   * for parcel A and resolved after the user opened parcel B wrote A's result
   * onto B: A's GPT-4o findings, A's registry match, or A's coordinates would
   * appear under B's address, and `matchProviderKey` was stamped too, so the
   * `registryStale` caveat that exists to catch exactly this contradiction
   * stayed silent. Discarding the late result is the only safe outcome — this
   * is a regulatory record, and a finding attributed to the wrong property is
   * worse than no finding.
   *
   * Assigned synchronously in `openProperty` rather than from an effect, so it
   * is already correct by the time any in-flight promise resumes.
   */
  const activePropertyIdRef = useRef<string | null>(null);

  /*
   * Set while handling a popstate, so the effect below knows this stage change
   * came FROM the history rather than needing to be pushed TO it. Without the
   * guard, pressing Back fired a fresh pushState which wiped the forward
   * entries — Back worked, Forward silently did nothing.
   */
  const fromHistoryRef = useRef(false);

  /* First run of the sync effect corrects the URL in place instead of stacking
     a second entry on top of the one the browser already has. */
  const didMountRef = useRef(false);

  useEffect(() => {
    if (fromHistoryRef.current) {
      fromHistoryRef.current = false;
      return;
    }
    /*
     * The processing screen gets NO history entry of its own.
     *
     * It used to replaceState `#/processing`, which overwrote the `#/overview`
     * entry the user had just arrived from — so Back from the review popped to
     * `#/processing`, which onPop deliberately rejects, and dumped the user all
     * the way out to the queue. Leaving the URL on `#/overview` for the
     * duration of the run keeps that entry intact (Back from the review now
     * lands on the property, as it reads), still gives no way to Back *into* a
     * finished run, and means a mid-run refresh restores the overview, which is
     * the only restorable thing anyway.
     */
    if (stage === 'processing') return;

    const target = `#/${stage}`;
    if (window.location.hash !== target) {
      if (!didMountRef.current) window.history.replaceState(null, '', target);
      else window.history.pushState(null, '', target);
    }
    didMountRef.current = true;
  }, [stage]);

  useEffect(() => {
    const onPop = () => {
      const raw = window.location.hash.replace(/^#\/?/, '') as WorkflowStage;
      // Back into a stage that is no longer reachable (e.g. the assessment was
      // reset) lands on the queue rather than rendering an empty shell.
      const next =
        raw && raw !== 'processing' && reachableRef.current.includes(raw) ? raw : 'queue';
      // Rewrite the bar when the popped entry was rejected, otherwise the URL
      // keeps advertising a stage that is not on screen and never self-corrects
      // (navigating to the same stage is a no-op setState, so the sync effect
      // above never re-runs to fix it).
      if (next !== raw) window.history.replaceState(null, '', `#/${next}`);
      /*
       * Only arm the flag if the stage is actually changing. `setStage` to the
       * value already on screen is a no-op, so the sync effect never runs to
       * clear it — leaving it armed to swallow the NEXT genuine navigation and
       * skip its history entry.
       */
      if (next !== stageRef.current) {
        fromHistoryRef.current = true;
        setStage(next);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  /**
   * Opens a parcel. If a determination has already been filed against it, the
   * stored assessment is restored and the user lands on the review rather than
   * a blank overview — a completed row in "Recent Assessments" has to open the
   * assessment it advertises.
   */
  const openProperty = (record: PropertyRecord) => {
    // Session-filed determinations take precedence over the static demo
    // records: if the user filed this parcel a minute ago, that is the
    // determination they expect to see, not a seeded one.
    const stored = filedAssessments[record.id] ?? storedAssessmentFor(record.id);
    // Before any state change: anything still in flight for the previous
    // parcel is now stale and must not land on this one.
    activePropertyIdRef.current = record.id;
    // These belong to the parcel being left. Without the reset, opening a new
    // property while a lookup was running showed the new one with a spinner
    // that never resolved.
    setWellLookupBusy(false);
    setGeocodeBusy(false);
    setProperty(record);
    setWellProviderKey(record.wellProviderKey);
    setRecentIds((prev) => [record.id, ...prev.filter((id) => id !== record.id)].slice(0, 5));

    if (stored) {
      setAssessment({
        ...assessmentForProperty(record),
        aiFindings: stored.findings,
        reviews: stored.reviews,
        wellMatch: stored.wellMatch,
        containment: stored.containment ?? null,
        // A reopened determination still knows where it was sent.
        handoffs: stored.handoffs ?? [],
        status: 'ready',
      });
      setAnalysedAt(stored.analysedAt);
      setMatchProviderKey(stored.wellMatch ? record.wellProviderKey : null);
      setArchivedImageCount(stored.archivedImageCount);
      setStage('assessment');
      return;
    }

    setAssessment(assessmentForProperty(record));
    setAnalysedAt(null);
    setMatchProviderKey(null);
    setArchivedImageCount(null);
    setStage('overview');
  };

  const openPropertyById = (id: string) => {
    const record = properties.find((p) => p.id === id);
    if (record) openProperty(record);
  };

  const createAdHocProperty = (record: PropertyRecord) => {
    setProperties((prev) => (prev.some((p) => p.id === record.id) ? prev : [...prev, record]));
    openProperty(record);
  };

  const toggleSave = (id: string) => {
    setProperties((prev) => prev.map((p) => (p.id === id ? { ...p, saved: !p.saved } : p)));
  };

  /**
   * Files the determination against the property record.
   *
   * Without this the workflow had no terminal state: you could run the whole
   * spine end to end and the parcel still read "Not assessed" in the queue,
   * still sat under "Not Started" on the Active Assessment hub, and never
   * appeared in Determinations. The report even labelled itself "Preview —
   * not yet filed" with no control anywhere in the app that could file it, so
   * the closing beat of a demo — "and here it is in the record" — did not
   * exist. This writes the computed tier back, so every downstream view
   * reflects the work that was just done.
   */
  /**
   * Determinations filed during THIS session, keyed by property id.
   *
   * This has to store the whole assessment, not just a "filed" flag. Filing
   * flips the property to a completed status, which puts it in the
   * Determinations hub — and clicking a row there calls `openProperty`, which
   * restores from `storedAssessmentFor()`. That only knows the five
   * hardcoded demo parcels, so filing any *other* property produced a row
   * badged "Assessed / HIGH" that opened onto a blank Property Overview with
   * no findings and no report. demoAssessments.ts opens by saying "a list of
   * completed work whose rows cannot be opened is worse than no list at all";
   * a flag-only implementation reintroduced exactly that.
   *
   * Keeping the reviews here also keeps the documented invariant intact: the
   * tier on the badge is recomputed from these same reviews when the row is
   * reopened, so the queue can never contradict the risk model.
   */
  const [filedAssessments, setFiledAssessments] = useState<Record<string, StoredAssessment>>({});

  const handleFileDetermination = () => {
    // Captured locally: the guard above does not narrow inside the setState
    // callback below, and these are the exact values being filed.
    const findings = assessment.aiFindings;
    if (!property || !findings) return;
    const now = new Date().toISOString();
    // CRITICAL work is escalated, not routine — this is the convention the
    // demo records already follow (p-3120 is CRITICAL/Escalated).
    const nextStatus: AssessmentStatus = risk.tier === 'CRITICAL' ? 'Escalated' : 'Assessed';

    setProperties((prev) =>
      prev.map((p) =>
        p.id === property.id
          ? {
              ...p,
              assessmentStatus: nextStatus,
              riskTier: risk.tier,
              // The headline. Written alongside the tier so the queue and the
              // report can never disagree about what this property concluded.
              disposition: risk.disposition,
              lastInspection: now,
            }
          : p
      )
    );
    setFiledAssessments((prev) => ({
      ...prev,
      [property.id]: {
        propertyId: property.id,
        analysedAt: analysedAt ?? now,
        archivedImageCount: assessment.images.length,
        findings,
        reviews: assessment.reviews,
        wellMatch: assessment.wellMatch,
        handoffs: assessment.handoffs,
      },
    }));
    showToast(`Determination filed — ${property.address} recorded as ${risk.tier}.`);
  };

  // ---------------------------------------------------------------------
  // Territory run — many parcels at once
  // ---------------------------------------------------------------------

  /*
   * Batch state is deliberately SEPARATE from `assessment`/`property`/`stage`.
   *
   * The interactive path assesses exactly one parcel and defends that with
   * `activePropertyIdRef`, which discards any result that lands after a
   * different parcel was opened. That guard is correct and is left untouched —
   * so a batch cannot reuse those handlers, because opening a parcel mid-run
   * would throw its results away.
   *
   * Instead `runAssessment` takes the parcel as an argument and touches no
   * component state, and everything it produces lands here. Consequences worth
   * being explicit about: a batch never writes `assessment`, so the screen the
   * inspector is on is unaffected by a run happening behind it, and opening a
   * parcel mid-run neither cancels the run nor corrupts it.
   */
  const [batchJob, setBatchJob] = useState<BatchJob | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);

  const handleCancelBatch = () => {
    batchAbortRef.current?.abort();
    setBatchJob((prev) => (prev ? requestCancel(prev) : prev));
    // Honest wording: in-flight parcels finish. The vision SDKs do not accept
    // an abort signal, so those calls complete — and are billed — regardless.
    showToast('Stopping — parcels already running will finish.');
  };

  const handleRunBatch = async (ids: string[]) => {
    // A run already in progress owns the controller; refuse rather than stack.
    if (batchAbortRef.current) return;

    const targets = ids
      .map((id) => properties.find((p) => p.id === id))
      .filter((p): p is PropertyRecord => Boolean(p));
    if (targets.length === 0) return;

    const controller = new AbortController();
    batchAbortRef.current = controller;
    setBatchJob(startBatchJob(targets, new Date().toISOString()));

    await mapWithConcurrency(
      targets,
      BATCH_CONCURRENCY,
      (target) => runAssessment(target, { signal: controller.signal }),
      {
        signal: controller.signal,
        onStart: (target) => {
          setBatchJob((prev) => (prev ? markRunning(prev, target.id) : prev));
        },
        onSettled: (target, _index, result) => {
          if (result.status === 'rejected') {
            const cancelled = result.reason instanceof Cancelled;
            const message =
              result.reason instanceof Error ? result.reason.message : 'Assessment failed';
            setBatchJob((prev) =>
              prev
                ? cancelled
                  ? markCancelled(prev, target.id)
                  : markFailed(prev, target.id, message)
                : prev
            );
            return;
          }

          const run = result.value;
          setBatchJob((prev) =>
            prev ? markDone(prev, target.id, run.risk.tier, run.warnings) : prev
          );

          /*
           * A batch result is SCORED, not DETERMINED.
           *
           * `handleFileDetermination` writes 'Assessed'/'Escalated' because an
           * inspector has just confirmed every category. Nothing here has been
           * reviewed — `runAssessment` scores with empty reviews — so writing
           * those statuses would move parcels out of the Pending chip and into
           * the assessed count with nobody having looked at them, and
           * `summarisePortfolio` would report unreviewed work as reviewed.
           *
           * 'In review' is the accurate status and needs nothing new: the
           * Needs Review bucket in utils/priority.ts already matches it. The
           * tier IS written, because prioritising the queue is the entire point
           * of running a batch.
           */
          setProperties((prev) =>
            prev.map((p) =>
              p.id === target.id
                ? {
                    ...p,
                    assessmentStatus: 'In review' as AssessmentStatus,
                    riskTier: run.risk.tier,
                    disposition: run.risk.disposition,
                    lastInspection: run.analysedAt,
                  }
                : p
            )
          );
          setFiledAssessments((prev) => ({
            ...prev,
            [target.id]: {
              propertyId: target.id,
              analysedAt: run.analysedAt,
              archivedImageCount: run.imageCount,
              findings: run.findings,
              // Empty, and that is the point — reopening this parcel shows the
              // findings awaiting a determination, not a determination made.
              reviews: emptyReviews(),
              wellMatch: run.wellMatch,
              handoffs: [],
            },
          }));
        },
      }
    );

    batchAbortRef.current = null;
    setBatchJob((prev) => (prev ? finishBatchJob(prev, new Date().toISOString()) : prev));
  };

  const handleDismissBatch = () => {
    if (batchAbortRef.current) return;
    setBatchJob(null);
  };

  /**
   * Transmits the determination to a utility system of record.
   *
   * Throws on failure — the report page owns the failed/retry presentation,
   * because a rejected handoff is transient state about an attempt, not a fact
   * about the determination. Only successes are recorded.
   */
  const handleSendDetermination = async (
    target: IntegrationTargetKey
  ): Promise<IntegrationReceipt> => {
    // Same discipline as every other async handler here: a receipt that
    // resolved after the user opened a different parcel must not be written
    // onto that parcel's record.
    const issuedFor = activePropertyIdRef.current;
    const receipt = await sendDetermination(target, assessment, property ?? undefined);
    if (activePropertyIdRef.current !== issuedFor) {
      throw new IntegrationError('Handoff discarded — a different property was opened.');
    }

    const handoff: IntegrationHandoff = {
      target: receipt.target,
      targetLabel: receipt.targetLabel,
      sentAt: receipt.sentAt,
      httpStatus: receipt.httpStatus,
      referenceId: receipt.referenceId,
    };

    setAssessment((prev) => ({ ...prev, handoffs: [...prev.handoffs, handoff] }));
    // Mirror into the filed record so reopening the parcel still shows it.
    if (property) {
      setFiledAssessments((prev) => {
        const filed = prev[property.id];
        if (!filed) return prev;
        return {
          ...prev,
          [property.id]: { ...filed, handoffs: [...(filed.handoffs ?? []), handoff] },
        };
      });
    }
    showToast(`Determination sent to ${receipt.targetLabel}.`);
    return receipt;
  };

  // ---------------------------------------------------------------------
  // Data Sources
  // ---------------------------------------------------------------------

  const activeDataset = datasets.find((d) => d.id === activeDatasetId) ?? null;

  const handleDatasetImported = (dataset: Dataset) => {
    setDatasets((prev) => [dataset, ...prev]);
    setActiveDatasetId(dataset.id);
    setDataStep('validate');
    showToast(
      dataset.status === 'Validation Failed'
        ? `${dataset.name}: validation failed.`
        : `${dataset.name}: ${dataset.rows.toLocaleString()} rows imported.`
    );
  };

  const handleDiscardDataset = () => {
    if (!activeDataset) return;
    setDatasets((prev) => prev.filter((d) => d.id !== activeDataset.id));
    setActiveDatasetId(null);
    setDataStep('import');
    showToast('Dataset discarded.');
  };

  const handleRemoveDataset = (id: string) => {
    setDatasets((prev) => prev.filter((d) => d.id !== id));
    if (activeDatasetId === id) {
      setActiveDatasetId(null);
      setDataStep('import');
    }
    showToast('Dataset removed.');
  };

  const handleSelectDataset = (id: string) => {
    setActiveDatasetId(id);
    const target = datasets.find((d) => d.id === id);
    setDataStep(target?.status === 'Validation Failed' ? 'validate' : 'explore');
  };

  const handleSelectDatasetRow = (row: DatasetRow) => {
    if (!activeDataset) return;
    const record = toPropertyRecord(row, activeDataset);
    if (!record) {
      showToast('That record has no coordinates and cannot be assessed.');
      return;
    }
    setProperties((prev) => (prev.some((p) => p.id === record.id) ? prev : [...prev, record]));
    openProperty(record);
  };

  // ---------------------------------------------------------------------
  // Assessment handlers
  // ---------------------------------------------------------------------

  const handleAddImage = (image: PropertyImage) => {
    setAssessment((prev) => ({ ...prev, images: [...prev.images, image] }));
  };

  const handleRemoveImage = (id: string) => {
    setAssessment((prev) => ({ ...prev, images: prev.images.filter((img) => img.id !== id) }));
  };

  const handleRunAnalysis = async (): Promise<StepOutcome> => {
    const issuedFor = activePropertyIdRef.current;
    setAssessment((prev) => ({ ...prev, status: 'extracting', error: null }));
    try {
      const findings = await analyzePropertyImages(assessment.images);
      if (activePropertyIdRef.current !== issuedFor) {
        return { ok: false, message: 'Assessment cancelled — a different property was opened.' };
      }
      // `reviews` is intentionally left untouched — a re-run must not silently
      // discard determinations. Any whose model assertion flipped are surfaced
      // as stale by isReviewStale() instead.
      setAssessment((prev) => ({ ...prev, aiFindings: findings, status: 'ready' }));
      setAnalysedAt(new Date().toISOString());
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Analysis failed';
      if (activePropertyIdRef.current !== issuedFor) return { ok: false, message };
      setAssessment((prev) => ({ ...prev, status: 'error', error: message }));
      return { ok: false, message };
    }
  };

  const handleRerunAnalysis = async () => {
    const result = await handleRunAnalysis();
    showToast(result.ok ? 'Analysis complete.' : (result.message ?? 'Analysis failed.'));
  };

  const handleLookupWells = async (): Promise<StepOutcome> => {
    if (assessment.latitude === null || assessment.longitude === null) {
      return { ok: false, message: 'No coordinates set for this property.' };
    }
    const issuedFor = activePropertyIdRef.current;
    setWellLookupBusy(true);
    try {
      const provider = resolveWellProvider(wellProviderKey);
      const match = await provider.lookup({
        latitude: assessment.latitude,
        longitude: assessment.longitude,
      });
      /*
       * The lookup answers "what is near this coordinate". The client's question
       * is "is a well ON this parcel", and only fusion answers that — by parcel
       * identifier where the registry publishes one, otherwise by testing the
       * coordinate against a fetched assessor boundary.
       */
      const containment = await resolveWellContainment({
        property: {
          latitude: assessment.latitude,
          longitude: assessment.longitude,
          parcelNumber: property?.parcelNumber || null,
        },
        provider,
        match,
      });
      if (activePropertyIdRef.current !== issuedFor) {
        return { ok: false, message: 'Registry lookup cancelled — a different property was opened.' };
      }
      setAssessment((prev) => ({ ...prev, wellMatch: match, containment, error: null }));
      setMatchProviderKey(wellProviderKey);
      return {
        ok: true,
        message: containmentMessage(match, containment),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Well dataset lookup failed';
      if (activePropertyIdRef.current !== issuedFor) return { ok: false, message };
      setAssessment((prev) => ({ ...prev, error: message }));
      return { ok: false, message };
    } finally {
      // Only clear the flag if this request still owns it; openProperty has
      // already reset it for the new parcel, and clearing again would be a
      // no-op at best and a flicker at worst.
      if (activePropertyIdRef.current === issuedFor) setWellLookupBusy(false);
    }
  };

  const handleLookupWellsInteractive = async () => {
    const result = await handleLookupWells();
    showToast(result.message ?? (result.ok ? 'Registry checked.' : 'Registry lookup failed.'));
  };

  /**
   * Records a determination. `reasonCode` is required for rejections and field
   * referrals — free text cannot be aggregated, so a programme could never
   * answer "why does the model fail here?" without it.
   */
  const handleDecideCategory = (
    category: FindingCategory,
    status: Decision,
    reasonCode: string | null
  ) => {
    setAssessment((prev) => {
      const detection = prev.aiFindings?.[category];
      const already = prev.reviews[category];
      return {
        ...prev,
        reviews: {
          ...prev.reviews,
          [category]: {
            ...already,
            status,
            // Changing only the reason on an existing decision keeps the
            // original timestamp — the determination did not change, its
            // annotation did.
            decidedAt:
              already.status === status && already.decidedAt
                ? already.decidedAt
                : new Date().toISOString(),
            decidedBy: CURRENT_INSPECTOR.name,
            reasonCode,
            /*
             * Snapshot what the model was claiming at the moment of decision.
             *
             * `null` when the category was never analysed — recording
             * `asserted: false, confidence: 0` would put "the model said there
             * is nothing here" in the audit trail for a question it was never
             * asked. It also defeats `isReviewStale`, which compares the stored
             * assertion against the current one: adding the missing imagery
             * later and getting a genuine `false` would look like no change at
             * all, so the determination would never be flagged for re-review.
             */
            modelAsserted: detection?.analysed ? detection.detected : null,
            modelConfidence: detection?.analysed ? detection.confidence : null,
          },
        },
      };
    });
    showToast(`${CATEGORY_LABELS[category]} — ${DECISION_LABELS[status].toLowerCase()}.`);
  };

  const handleUndoCategory = (category: FindingCategory) => {
    setAssessment((prev) => ({
      ...prev,
      reviews: {
        ...prev.reviews,
        [category]: {
          ...prev.reviews[category],
          status: 'pending',
          decidedAt: null,
          decidedBy: null,
          reasonCode: null,
          modelAsserted: null,
          modelConfidence: null,
        },
      },
    }));
  };

  const handleReviewNoteChange = (category: FindingCategory, note: string) => {
    setAssessment((prev) => ({
      ...prev,
      reviews: { ...prev.reviews, [category]: { ...prev.reviews[category], note } },
    }));
  };

  const handleGeocode = async () => {
    const issuedFor = activePropertyIdRef.current;
    setGeocodeBusy(true);
    try {
      const result = await geocodeAddress(assessment.address);
      if (activePropertyIdRef.current !== issuedFor) return;
      setAssessment((prev) => ({
        ...prev,
        latitude: result.latitude,
        longitude: result.longitude,
        error: null,
      }));
      showToast(`Matched: ${result.displayName}`);
    } catch (err) {
      if (activePropertyIdRef.current !== issuedFor) return;
      setAssessment((prev) => ({
        ...prev,
        error: err instanceof Error ? err.message : 'Geocoding failed',
      }));
    } finally {
      if (activePropertyIdRef.current === issuedFor) setGeocodeBusy(false);
    }
  };

  // ---------------------------------------------------------------------
  // Derived layers
  // ---------------------------------------------------------------------

  const risk = useMemo(
    () =>
      assessRisk({
        findings: assessment.aiFindings,
        reviews: assessment.reviews,
        containment: assessment.containment,
        cis: property?.cis ?? DEMO_PROPERTIES[0].cis,
        consumption: property?.consumption ?? DEMO_PROPERTIES[0].consumption,
      }),
    [assessment.aiFindings, assessment.reviews, assessment.containment, property]
  );

  const summary = useMemo(
    () =>
      buildSummary(
        assessment.aiFindings,
        assessment.wellMatch,
        assessment.containment,
        risk,
        assessment.images.length,
        {
        recordedMeters: property?.cis.meterCount ?? 0,
        assemblyOnFile: property?.cis.backflowAssembly.present ?? false,
        consumptionSignal: property?.consumption.signal ?? 'insufficient-data',
        // Business context for the narrative only — `assessRisk` above is not
        // given any of this, by design.
        customerClass: property?.customer.customerClass,
        meterSize: property?.customer.meterSize ?? null,
        monthlyBill: property?.billing.totalMonthly ?? null,
        serviceStatus: property?.customer.serviceStatus,
      }),
    [
      assessment.aiFindings,
      assessment.wellMatch,
      assessment.containment,
      risk,
      assessment.images.length,
      property,
    ]
  );

  const history = property
    ? (PROPERTY_HISTORY[property.id] ?? (property.lastInspection ? GENERIC_HISTORY : []))
    : [];

  /**
   * True when the registry dropdown no longer matches the registry that
   * produced the results on screen. The UI must say so rather than showing one
   * region's data under another region's label.
   */
  const registryStale =
    assessment.wellMatch !== null &&
    matchProviderKey !== null &&
    matchProviderKey !== wellProviderKey;

  const wellProviders = Object.values(wellDatasetProviders);
  const selectedProvider = resolveWellProvider(wellProviderKey);

  /*
   * `assessment` and `report` each render two different things: the real
   * staged page when a property with findings is loaded, or the portfolio hub
   * (AssessmentIndexPage) otherwise. The stage id alone cannot tell them apart.
   *
   * This matters beyond the label. The workflow stepper was gated on
   * `property !== null` alone, so opening a parcel and then clicking
   * "Determinations" in the sidebar rendered the hub — a list of other
   * people's properties — underneath a stepper ticking Property / AI Analysis
   * / Review as complete. The chrome asserted a finished assessment over a
   * page that was nothing of the kind.
   */
  const showingHub =
    (stage === 'assessment' || stage === 'report') && !(property && assessment.aiFindings);

  // ---------------------------------------------------------------------

  return (
    <>
      <AppShell
        stage={stage}
        stageLabel={
          showingHub ? (stage === 'assessment' ? 'Active Assessment' : 'Determinations') : undefined
        }
        reachable={reachable}
        onNavigate={navigate}
        onNavigateAlways={openAssessmentHub}
        // "Is a real staged page showing?", not merely "is a property loaded?".
        hasActiveProperty={property !== null && !showingHub}
        onOpenSearch={() => setSearchOpen(true)}
      >
        {stage === 'queue' && (
          <WorkQueuePage
            properties={properties}
            recentIds={recentIds}
            onOpenProperty={openPropertyById}
            onToggleSave={toggleSave}
            onOpenSearch={() => setSearchOpen(true)}
            batchJob={batchJob}
            onRunBatch={handleRunBatch}
            onCancelBatch={handleCancelBatch}
            onDismissBatch={handleDismissBatch}
          />
        )}

        {stage === 'dashboard' && (
          <DashboardPage
            properties={properties}
            filedAssessments={filedAssessments}
            // "New Assessment" opens the property lookup — an assessment starts
            // by choosing a parcel, which then lands on Property Overview (step
            // 1 of the spine). Previously this just navigated to the queue,
            // which reads as "nothing happened" now that the queue is labelled
            // "Dashboard" and carries a similar KPI row.
            onNewAssessment={() => setSearchOpen(true)}
            onViewAll={() => setStage('queue')}
            onOpenProperty={openPropertyById}
          />
        )}

        {stage === 'datasources' && (
          <DataSourcesPage
            datasets={datasets}
            activeDataset={activeDataset}
            step={dataStep}
            property={property}
            assessment={assessment}
            registryLabel={selectedProvider?.region ?? null}
            registryChecked={assessment.wellMatch !== null}
            onImported={handleDatasetImported}
            onStepChange={setDataStep}
            onDiscard={handleDiscardDataset}
            onSelectDataset={handleSelectDataset}
            onRemoveDataset={handleRemoveDataset}
            onSelectRow={handleSelectDatasetRow}
            onHome={() => setStage('queue')}
          />
        )}

        {stage === 'overview' && property && (
          <PropertyOverviewPage
            property={property}
            assessment={assessment}
            risk={risk}
            history={history}
            wellProviders={wellProviders}
            wellProviderKey={wellProviderKey}
            onWellProviderChange={setWellProviderKey}
            onAddressChange={(address) => setAssessment((prev) => ({ ...prev, address }))}
            onCoordChange={(field, value) => setAssessment((prev) => ({ ...prev, [field]: value }))}
            onGeocode={handleGeocode}
            geocodeBusy={geocodeBusy}
            onLookupWells={handleLookupWellsInteractive}
            wellLookupBusy={wellLookupBusy}
            registryStale={registryStale}
            onAddImage={handleAddImage}
            onRemoveImage={handleRemoveImage}
            onStart={() => setStage('processing')}
            onHome={() => setStage('queue')}
          />
        )}

        {stage === 'processing' && property && (
          <AiProcessingPage
            property={property}
            assessment={assessment}
            registryLabel={selectedProvider?.region ?? 'No registry selected'}
            runRegistryLookup={handleLookupWells}
            runVisionAnalysis={handleRunAnalysis}
            onComplete={() => {
              // Guard against a run that finishes after the user has already
              // navigated away (browser Back mid-run). Without this the app
              // yanked them out of whatever page they had moved on to.
              if (stageRef.current !== 'processing') return;
              setStage('assessment');
              showToast('Assessment complete.');
            }}
            onCancel={() => setStage('overview')}
          />
        )}

        {stage === 'assessment' && (
          property && assessment.aiFindings ? (
            <AssessmentPage
              property={property}
              assessment={assessment}
              risk={risk}
              summary={summary}
              history={history}
              analysedAt={analysedAt}
              wellProviders={wellProviders}
              wellProviderKey={wellProviderKey}
              wellLookupBusy={wellLookupBusy}
              registryStale={registryStale}
              archivedImageCount={archivedImageCount}
              onWellProviderChange={setWellProviderKey}
              onLookupWells={handleLookupWellsInteractive}
              onRunAnalysis={handleRerunAnalysis}
              onDecideCategory={handleDecideCategory}
              onUndoCategory={handleUndoCategory}
              onReviewNoteChange={handleReviewNoteChange}
              onContinue={() => setStage('report')}
              onHome={() => setStage('queue')}
            />
          ) : (
            // Reached only via the sidebar's always-available rung — the
            // gated path above requires a property, and the "assess" nav
            // item's `fallback: 'overview'` already covers "property open,
            // AI not run yet" before this branch is reached.
            <AssessmentIndexPage
              properties={properties}
              onOpenProperty={openPropertyById}
              title="Active Assessment"
              subtitle="Everything currently in progress or awaiting review"
              mode="active"
            />
          )
        )}

        {stage === 'report' && (
          property && assessment.aiFindings ? (
            <ReportPage
              property={property}
              assessment={assessment}
              risk={risk}
              summary={summary}
              history={history}
              analysedAt={analysedAt}
              onExportJson={() => {
                exportAssessmentAsJson(assessment, property ?? undefined);
                showToast('Exported JSON.');
              }}
              onExportCsv={() => {
                exportAssessmentAsCsv(assessment, property ?? undefined);
                showToast('Exported CSV.');
              }}
              /*
                Compare the FILED findings against what is on screen, rather
                than tracking a bare "this property was filed once" flag.
                With a flag, re-running the analysis on an already-filed
                parcel produced a brand-new determination whose header
                already claimed "Filed" and whose File button was disabled —
                asserting a filing that had not happened for these results,
                and leaving no way to file them.
              */
              filed={filedAssessments[property.id]?.findings === assessment.aiFindings}
              onFile={handleFileDetermination}
              onSendTo={handleSendDetermination}
              onHome={() => setStage('queue')}
            />
          ) : (
            <AssessmentIndexPage
              properties={properties}
              onOpenProperty={openPropertyById}
              title="Determinations"
              subtitle="Filed determinations"
              mode="determinations"
            />
          )
        )}
      </AppShell>

      <GlobalSearch
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        properties={properties}
        onSelect={openProperty}
        onCreateAdHoc={createAdHocProperty}
      />
    </>
  );
}

export default App;
