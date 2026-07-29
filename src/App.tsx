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
import { analyzePropertyImages } from './services/openai';
import { wellDatasetProviders } from './services/wellDataset';
import { geocodeAddress } from './services/geocode';
import { exportAssessmentAsCsv, exportAssessmentAsJson } from './services/exportAssessment';
import { assessRisk } from './utils/risk';
import { buildSummary } from './utils/summary';
import {
  CURRENT_INSPECTOR,
  DEMO_PROPERTIES,
  GENERIC_HISTORY,
  PROPERTY_HISTORY,
  RECENT_PROPERTY_IDS,
} from './data/demoData';
import { storedAssessmentFor } from './data/demoAssessments';
import type {
  AssessmentFindings,
  Decision,
  FindingCategory,
  PropertyAssessment,
  PropertyImage,
} from './types/assessment';
import { CATEGORY_LABELS, DECISION_LABELS, emptyReviews } from './types/assessment';
import type { PropertyRecord, WorkflowStage } from './types/platform';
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
    status: 'idle',
    error: null,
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
   * Set while handling a popstate, so the effect below knows this stage change
   * came FROM the history rather than needing to be pushed TO it. Without the
   * guard, pressing Back fired a fresh pushState which wiped the forward
   * entries — Back worked, Forward silently did nothing.
   */
  const fromHistoryRef = useRef(false);

  useEffect(() => {
    if (fromHistoryRef.current) {
      fromHistoryRef.current = false;
      return;
    }
    const target = `#/${stage}`;
    if (window.location.hash !== target) {
      // replace, not push, for the transient processing screen — nobody should
      // be able to Back into a run that has already finished.
      if (stage === 'processing') window.history.replaceState(null, '', target);
      else window.history.pushState(null, '', target);
    }
  }, [stage]);

  useEffect(() => {
    const onPop = () => {
      const raw = window.location.hash.replace(/^#\/?/, '') as WorkflowStage;
      // Back into a stage that is no longer reachable (e.g. the assessment was
      // reset) lands on the queue rather than rendering an empty shell.
      const next =
        raw && raw !== 'processing' && reachableRef.current.includes(raw) ? raw : 'queue';
      fromHistoryRef.current = true;
      setStage(next);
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
    const stored = storedAssessmentFor(record.id);
    setProperty(record);
    setWellProviderKey(record.wellProviderKey);
    setRecentIds((prev) => [record.id, ...prev.filter((id) => id !== record.id)].slice(0, 5));

    if (stored) {
      setAssessment({
        ...assessmentForProperty(record),
        aiFindings: stored.findings,
        reviews: stored.reviews,
        wellMatch: stored.wellMatch,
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
    setAssessment((prev) => ({ ...prev, status: 'extracting', error: null }));
    try {
      const findings = await analyzePropertyImages(assessment.images);
      // `reviews` is intentionally left untouched — a re-run must not silently
      // discard determinations. Any whose model assertion flipped are surfaced
      // as stale by isReviewStale() instead.
      setAssessment((prev) => ({ ...prev, aiFindings: findings, status: 'ready' }));
      setAnalysedAt(new Date().toISOString());
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Analysis failed';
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
    setWellLookupBusy(true);
    try {
      const match = await wellDatasetProviders[wellProviderKey].lookup({
        latitude: assessment.latitude,
        longitude: assessment.longitude,
      });
      setAssessment((prev) => ({ ...prev, wellMatch: match, error: null }));
      setMatchProviderKey(wellProviderKey);
      return {
        ok: true,
        message: match.matched
          ? `${match.recordCount} record(s) found within ~1 mile.`
          : 'No records matched in the selected region.',
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Well dataset lookup failed';
      setAssessment((prev) => ({ ...prev, error: message }));
      return { ok: false, message };
    } finally {
      setWellLookupBusy(false);
    }
  };

  const handleLookupWellsInteractive = async () => {
    const result = await handleLookupWells();
    showToast(result.message ?? (result.ok ? 'Registry checked.' : 'Registry lookup failed.'));
  };

  const handleUpdateFindings = (findings: AssessmentFindings) => {
    setAssessment((prev) => ({ ...prev, aiFindings: findings }));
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
            // Snapshot what the model was claiming at the moment of decision.
            modelAsserted: detection?.detected ?? null,
            modelConfidence: detection?.confidence ?? null,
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
    setGeocodeBusy(true);
    try {
      const result = await geocodeAddress(assessment.address);
      setAssessment((prev) => ({
        ...prev,
        latitude: result.latitude,
        longitude: result.longitude,
        error: null,
      }));
      showToast(`Matched: ${result.displayName}`);
    } catch (err) {
      setAssessment((prev) => ({
        ...prev,
        error: err instanceof Error ? err.message : 'Geocoding failed',
      }));
    } finally {
      setGeocodeBusy(false);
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
        wellMatch: assessment.wellMatch,
        cis: property?.cis ?? DEMO_PROPERTIES[0].cis,
        consumption: property?.consumption ?? DEMO_PROPERTIES[0].consumption,
      }),
    [assessment.aiFindings, assessment.reviews, assessment.wellMatch, property]
  );

  const summary = useMemo(
    () =>
      buildSummary(assessment.aiFindings, assessment.wellMatch, risk, assessment.images.length, {
        recordedMeters: property?.cis.meterCount ?? 0,
        assemblyOnFile: property?.cis.backflowAssembly.present ?? false,
        consumptionSignal: property?.consumption.signal ?? 'insufficient-data',
      }),
    [assessment.aiFindings, assessment.wellMatch, risk, assessment.images.length, property]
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
  const selectedProvider = wellDatasetProviders[wellProviderKey];

  // ---------------------------------------------------------------------

  return (
    <>
      <AppShell
        stage={stage}
        stageLabel={
          stage === 'assessment' && !(property && assessment.aiFindings)
            ? 'Active Assessment'
            : stage === 'report' && !(property && assessment.aiFindings)
              ? 'Determinations'
              : undefined
        }
        reachable={reachable}
        onNavigate={navigate}
        onNavigateAlways={openAssessmentHub}
        hasActiveProperty={property !== null}
        onOpenSearch={() => setSearchOpen(true)}
      >
        {stage === 'queue' && (
          <WorkQueuePage
            properties={properties}
            recentIds={recentIds}
            onOpenProperty={openPropertyById}
            onToggleSave={toggleSave}
            onOpenSearch={() => setSearchOpen(true)}
          />
        )}

        {stage === 'dashboard' && (
          <DashboardPage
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
              onUpdateFindings={handleUpdateFindings}
              onDecideCategory={handleDecideCategory}
              onUndoCategory={handleUndoCategory}
              onReviewNoteChange={handleReviewNoteChange}
              onContinue={() => setStage('report')}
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
                exportAssessmentAsJson(assessment);
                showToast('Exported JSON.');
              }}
              onExportCsv={() => {
                exportAssessmentAsCsv(assessment);
                showToast('Exported CSV.');
              }}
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
