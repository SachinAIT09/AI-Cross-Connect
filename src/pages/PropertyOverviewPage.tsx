import {
  AlertTriangle,
  Building2,
  CalendarClock,
  Camera,
  Car,
  CheckCircle2,
  Crosshair,
  Droplets,
  Hash,
  History,
  Loader2,
  MapPin,
  Play,
  Receipt,
  Satellite,
  ShieldAlert,
  UserRound,
  Waves,
} from 'lucide-react';
import { useState } from 'react';
import { DEFAULT_RADIUS_LABEL, describeRecordCount } from '../services/wellDataset';
import { clsx } from 'clsx';
import { PageHeader } from '../components/layout/PageHeader';
import { SectionCard } from '../components/ui/SectionCard';
import { AssessmentStatusBadge, RiskBadge, StatusBadge } from '../components/ui/StatusBadge';
import { ImageUpload } from '../components/ImageUpload';
import { AssessmentHistoryPanel } from '../components/AssessmentHistoryPanel';
import { WellMatchPanel } from '../components/WellMatchPanel';
import { Notice } from '../components/Notice';
import { ConsumptionPanel } from '../components/ConsumptionPanel';
import { BillingSummary, CustomerDetailsList } from '../components/CustomerBillingPanel';
import { RiskIndicatorsPanel } from '../components/RiskIndicatorsPanel';
import type { RiskResult } from '../utils/risk';
import { DISPOSITION_LABEL } from '../utils/risk';
import { isTestOverdue } from '../utils/reconcile';
import { serviceStatusTone } from '../utils/billing';
import type { PropertyAssessment, PropertyImage } from '../types/assessment';
import type { HistoryEntry, PropertyRecord } from '../types/platform';
import type { WellDatasetProvider } from '../services/wellDataset';
import type { ImageryKind } from '../services/imagery';
import {
  AERIAL_ATTRIBUTION,
  AERIAL_PROVIDER_LABEL,
  fetchImagery,
  retrievalBlockedReason,
} from '../services/imagery';

interface PropertyOverviewPageProps {
  property: PropertyRecord;
  assessment: PropertyAssessment;
  /** Live risk result — the three deterministic rules render before any AI run. */
  risk: RiskResult;
  history: HistoryEntry[];
  wellProviders: WellDatasetProvider[];
  wellProviderKey: string;
  onWellProviderChange: (key: string) => void;
  onAddressChange: (address: string) => void;
  onCoordChange: (field: 'latitude' | 'longitude', value: number | null) => void;
  onGeocode: () => void;
  geocodeBusy: boolean;
  /** Standalone registry lookup — available here without running the AI. */
  onLookupWells: () => void;
  wellLookupBusy: boolean;
  /** True when the dropdown no longer matches the registry that returned the results. */
  registryStale: boolean;
  onAddImage: (image: PropertyImage) => void;
  onRemoveImage: (id: string) => void;
  onStart: () => void;
  /** Back to the review queue, for the breadcrumb trail. */
  onHome: () => void;
}

/**
 * `<input type="number">` reports intermediate values like "-", "1e" and "."
 * as its value, and `Number()` turns those into NaN. That NaN was written
 * straight into the assessment, passed the `!== null` guard before the
 * registry lookup, and went out as `geometry=NaN,NaN` — which the ArcGIS
 * endpoint answers with an error object that was then shown to the user as a
 * raw JSON blob. Treat anything unparseable as "not set yet".
 */
const parseCoord = (raw: string): number | null => {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

export const PropertyOverviewPage = ({
  property,
  assessment,
  risk,
  history,
  wellProviders,
  wellProviderKey,
  onWellProviderChange,
  onAddressChange,
  onCoordChange,
  onGeocode,
  geocodeBusy,
  onLookupWells,
  wellLookupBusy,
  registryStale,
  onAddImage,
  onRemoveImage,
  onStart,
  onHome,
}: PropertyOverviewPageProps) => {
  const hasCoords = assessment.latitude !== null && assessment.longitude !== null;
  const imageCount = assessment.images.length;
  const canStart = imageCount > 0 && hasCoords;
  const wellMatch = assessment.wellMatch;
  const cis = property.cis;
  const testOverdue = isTestOverdue(cis);
  const consumptionFlagged = property.consumption.signal === 'possible-auxiliary';

  const bySource = (source: PropertyImage['sourceType']) =>
    assessment.images.filter((i) => i.sourceType === source).length;

  /*
   * Automatic retrieval state.
   *
   * `busy` is the kind currently in flight rather than a boolean, so the two
   * buttons spin independently and neither is disabled by the other's request.
   */
  const [imageryBusy, setImageryBusy] = useState<ImageryKind | null>(null);
  const [imageryError, setImageryError] = useState<string | null>(null);
  const [imageryNote, setImageryNote] = useState<string | null>(null);

  const retrieve = async (kind: ImageryKind) => {
    if (assessment.latitude === null || assessment.longitude === null) return;
    setImageryBusy(kind);
    setImageryError(null);
    setImageryNote(null);
    try {
      const image = await fetchImagery(kind, assessment.latitude, assessment.longitude);
      onAddImage(image);
      setImageryNote(`${image.fileName} retrieved and attached.`);
    } catch (err) {
      // Surfaced in the card, not the console. A retrieval that fails silently
      // leaves the inspector believing imagery was captured when none was.
      setImageryError(err instanceof Error ? err.message : 'Imagery retrieval failed.');
    } finally {
      setImageryBusy(null);
    }
  };

  /*
   * Blocked per KIND, not globally. Aerial retrieval works with no credentials
   * at all through Esri, so disabling it because Street View has no key would
   * withhold the half of the product that is ready.
   */
  const streetBlocked = retrievalBlockedReason('street_view', hasCoords);
  const aerialBlocked = retrievalBlockedReason('satellite', hasCoords);
  const bothBlocked = streetBlocked !== null && aerialBlocked !== null;

  const selectedProvider = wellProviders.find((p) => p.key === wellProviderKey);

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Assessment Queue', onClick: onHome }, { label: property.address }]}
        title={property.address}
        subtitle={`${property.propertyType} · ${property.waterDistrict}`}
        meta={
          <>
            <AssessmentStatusBadge status={property.assessmentStatus} />
            {property.riskTier && <RiskBadge tier={property.riskTier} disposition={property.disposition} />}
            <StatusBadge tone="neutral">
              <Hash size={12} />
              {property.parcelNumber}
            </StatusBadge>
          </>
        }
      />

      {/* Registry state is visible from the moment coordinates exist — it does
          not wait on the AI run. */}
      {/*
        REMOVED: a four-tile KPI strip.
        On a freshly opened parcel three of the four read "0", "Idle" and "—" —
        a headline row announcing that nothing has happened yet. Each figure was
        also already on screen: coordinates in the Location card, image count in
        the Imagery card's badge, registry state in the Well Registry Results
        badge. A summary that only repeats what sits directly beneath it costs a
        screenful of attention and returns nothing.
      */}

      {/*
        A failed registry lookup used to surface only as a toast, which
        disappears after 2.6s — look away and the failure is invisible while the
        KPI still reads "Idle". Network failures need a banner that persists
        until the user acts on it.
      */}
      {assessment.error && (
        <div className="notice notice-danger">
          <ShieldAlert size={16} />
          <div>
            <strong>Lookup failed</strong>
            <div>{assessment.error}</div>
          </div>
          <div className="btnrow" style={{ marginLeft: 'auto' }}>
            <button
              type="button"
              className="btn btn-sm btn-soft"
              onClick={onLookupWells}
              disabled={wellLookupBusy || !hasCoords}
            >
              {wellLookupBusy ? <Loader2 size={13} className="spin" /> : <Waves size={13} />}
              Retry
            </button>
          </div>
        </div>
      )}

      {wellMatch && (
        <Notice
          icon={<CheckCircle2 size={16} />}
          title={wellMatch.source}
          detail={
            wellMatch.matched
              ? `${describeRecordCount(wellMatch)} found nearby — see the on-parcel determination below.`
              : 'No records matched in the selected region.'
          }
        />
      )}

      {/*
        The "assessment not ready" notice used to sit here, and a duplicate
        Start button sat in the page header. Both are gone: the launch strip at
        the foot of the Property Imagery card states readiness and carries the
        action, in the one place where the missing prerequisite is fixed. Three
        copies of the same message competed for attention and none of them was
        next to the upload zone.
      */}
      <div className="overview-grid">
        {/* -------------------------- Record -------------------------- */}
        <SectionCard
          title="Property Record"
          subtitle="Parcel details from the utility system of record"
          icon={<Building2 size={16} />}
        >
          <dl className="datalist">
            <div>
              <dt>Property address</dt>
              <dd>{property.address}</dd>
            </div>
            <div>
              <dt>Parcel number</dt>
              <dd className="mono">{property.parcelNumber}</dd>
            </div>
            <div>
              <dt>Water district</dt>
              <dd>{property.waterDistrict}</dd>
            </div>
            <div>
              <dt>Service account</dt>
              <dd className="mono">{property.serviceAccount}</dd>
            </div>
            <div>
              <dt>Property type</dt>
              <dd>{property.propertyType}</dd>
            </div>
            <div>
              <dt>Year built</dt>
              <dd className="mono">{property.yearBuilt ?? '—'}</dd>
            </div>
            <div>
              <dt>Lot size</dt>
              <dd className="mono">
                {property.lotSizeAcres !== null ? `${property.lotSizeAcres} acre` : '—'}
              </dd>
            </div>
            <div>
              <dt>Assessment status</dt>
              <dd>
                <AssessmentStatusBadge status={property.assessmentStatus} />
              </dd>
            </div>
            <div>
              <dt>Last inspection</dt>
              <dd className="mono">
                {property.lastInspection ?? 'No prior inspection on file'}
              </dd>
            </div>
          </dl>

          {/*
            The utility already owns these facts. Showing them here — before any
            model runs — is what stops the AI being asked to guess at data the
            client can look up.
          */}
          <div className="cisblock">
            <p className="riskpanel-label">System of record</p>
            <dl className="datalist">
              <div>
                <dt>Metered services</dt>
                <dd>
                  {cis.meterCount === 0
                    ? 'None on file'
                    : `${cis.meterCount} · ${cis.meterSerials.join(', ')}`}
                </dd>
              </div>
              <div>
                <dt>Backflow assembly</dt>
                <dd>
                  {cis.backflowAssembly.present ? (
                    <>
                      {cis.backflowAssembly.type} · installed {cis.backflowAssembly.installedOn}
                      <span className={clsx('cis-test', testOverdue && 'is-overdue')}>
                        {testOverdue
                          ? `Test overdue since ${cis.backflowAssembly.testDueOn}`
                          : `Tested ${cis.backflowAssembly.lastTested} · next due ${cis.backflowAssembly.testDueOn}`}
                      </span>
                    </>
                  ) : (
                    'None on file'
                  )}
                </dd>
              </div>
              <div>
                <dt>Permits on file</dt>
                <dd>
                  {[
                    cis.wellPermitOnFile && 'Well',
                    cis.irrigationPermitOnFile && 'Irrigation',
                    cis.poolPermitOnFile && 'Pool',
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'None'}
                </dd>
              </div>
              <div>
                <dt>Customer survey</dt>
                <dd className="mono">{cis.lastSurveyReturned ?? 'Never returned'}</dd>
              </div>
            </dl>
          </div>
        </SectionCard>

        {/* ---------------------- Risk indicators ---------------------- */}
        {/*
          First card after the property record, and above the AI sections on
          purpose: the three rules are what the determination turns on, and two
          of them (registry, permit) resolve before any model has run.
        */}
        <SectionCard
          title="Risk Indicators"
          subtitle="The three rules that determine a cross-connection classification"
          icon={<ShieldAlert size={16} />}
          className="overview-riskind"
          actions={
            <StatusBadge
              tone={
                risk.disposition === 'HIGH_RISK'
                  ? 'danger'
                  : risk.disposition === 'REQUIRES_REVIEW'
                    ? 'warn'
                    : 'ok'
              }
            >
              {DISPOSITION_LABEL[risk.disposition]}
            </StatusBadge>
          }
        >
          <RiskIndicatorsPanel risk={risk} />
        </SectionCard>

        {/* -------------------- Customer & service -------------------- */}
        <SectionCard
          title="Customer & Service Information"
          subtitle="Account and service connection details from the utility billing system"
          icon={<UserRound size={16} />}
          actions={
            <StatusBadge tone={serviceStatusTone(property.customer.serviceStatus)}>
              {property.customer.serviceStatus}
            </StatusBadge>
          }
        >
          <CustomerDetailsList customer={property.customer} />
        </SectionCard>

        {/* ------------------------- Billing ------------------------- */}
        <SectionCard
          title="Billing Summary"
          subtitle="Charges as billed by the utility — business context for the assessment, not an input to it"
          icon={<Receipt size={16} />}
          className="overview-billing"
        >
          <BillingSummary billing={property.billing} />
        </SectionCard>

        {/* ------------------------ Location ------------------------ */}
        <SectionCard
          title="Location & Registry"
          subtitle="Coordinates drive both the parcel lookup and the well registry query"
          icon={<Crosshair size={16} />}
        >
          <label className="field">
            <span className="field-label">
              <MapPin size={13} />
              Address
            </span>
            <div className="field-row">
              <input
                type="text"
                value={assessment.address}
                onChange={(e) => onAddressChange(e.target.value)}
                placeholder="123 Main St, Anytown"
                className="input-focus"
              />
              <button
                type="button"
                onClick={onGeocode}
                disabled={geocodeBusy || !assessment.address.trim()}
                title="Look up latitude/longitude for this address"
                className="btn btn-soft"
              >
                {geocodeBusy ? <Loader2 size={15} className="spin" /> : <MapPin size={15} />}
                Geocode
              </button>
            </div>
          </label>

          <div className="field-pair">
            <label className="field">
              <span className="field-label">Latitude</span>
              <input
                type="number"
                step="any"
                value={assessment.latitude ?? ''}
                onChange={(e) =>
                  onCoordChange('latitude', parseCoord(e.target.value))
                }
                placeholder="auto-filled, or paste your own"
                className="input-focus"
              />
            </label>
            <label className="field">
              <span className="field-label">Longitude</span>
              <input
                type="number"
                step="any"
                value={assessment.longitude ?? ''}
                onChange={(e) =>
                  onCoordChange('longitude', parseCoord(e.target.value))
                }
                placeholder="auto-filled, or paste your own"
                className="input-focus"
              />
            </label>
          </div>

          <label className="field">
            <span className="field-label">
              <Waves size={13} />
              Well registry
            </span>
            <div className="field-row">
              <select
                value={wellProviderKey}
                onChange={(e) => onWellProviderChange(e.target.value)}
                className="input-focus"
              >
                {wellProviders.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.region} — {p.name}
                  </option>
                ))}
              </select>
              {/*
                Standalone lookup. The AI run queries the registry too, but a
                specialist must be able to check groundwater records straight
                after geocoding — without attaching imagery or spending a
                model call on it.
              */}
              <button
                type="button"
                onClick={onLookupWells}
                disabled={wellLookupBusy || !hasCoords}
                title={
                  hasCoords
                    ? `Query this registry for wells within ${DEFAULT_RADIUS_LABEL}`
                    : 'Set coordinates first'
                }
                className="btn btn-soft"
              >
                {wellLookupBusy ? <Loader2 size={15} className="spin" /> : <Waves size={15} />}
                {wellLookupBusy ? 'Checking…' : 'Check well dataset'}
              </button>
            </div>
          </label>

          {selectedProvider && (
            <p className="scard-note">
              <Droplets size={12} /> Queries {selectedProvider.name} within roughly one mile of the
              coordinates above.
            </p>
          )}

          {geocodeBusy && <p className="scard-note">Looking up coordinates…</p>}
        </SectionCard>

        {/* ------------------- Consumption history ------------------- */}
        <SectionCard
          title="Consumption History"
          subtitle="24 months of metered usage against comparable lots in the same district"
          icon={<Droplets size={16} />}
          className="overview-consumption"
          actions={
            <StatusBadge tone={consumptionFlagged ? 'warn' : 'ok'}>
              {consumptionFlagged ? 'Auxiliary supply suspected' : 'Pattern normal'}
            </StatusBadge>
          }
        >
          <ConsumptionPanel
            consumption={property.consumption}
            lotSizeAcres={property.lotSizeAcres}
          />
        </SectionCard>

        {/* --------------------- Registry results --------------------- */}
        {wellMatch && (
          <SectionCard
            title="Well Registry Results"
            subtitle={`${selectedProvider?.name ?? 'Registry'} · within roughly one mile of these coordinates`}
            icon={<Waves size={16} />}
            className="overview-wells"
            actions={
              <StatusBadge tone={registryStale ? 'warn' : wellMatch.matched ? 'warn' : 'ok'}>
                {registryStale
                  ? 'Out of date'
                  : wellMatch.matched
                    ? describeRecordCount(wellMatch)
                    : 'No records'}
              </StatusBadge>
            }
          >
            {/*
              The results below came from whichever registry was selected when
              the lookup ran. If the selection has changed since, say so — an
              earlier revision left one region's data on screen under another
              region's label with nothing marking the mismatch.
            */}
            {registryStale && (
              <div className="notice notice-info">
                <AlertTriangle size={16} />
                <div>
                  <strong>These results are from a different registry</strong>
                  <div>
                    Shown below: <b>{wellMatch.source}</b>. The selector now reads{' '}
                    <b>{selectedProvider?.name ?? 'another registry'}</b>. Re-run the lookup to
                    refresh.
                  </div>
                </div>
                <div className="btnrow" style={{ marginLeft: 'auto' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-soft"
                    onClick={onLookupWells}
                    disabled={wellLookupBusy || !hasCoords}
                  >
                    {wellLookupBusy ? <Loader2 size={13} className="spin" /> : <Waves size={13} />}
                    Re-run lookup
                  </button>
                </div>
              </div>
            )}
            <WellMatchPanel match={wellMatch} containment={assessment.containment} />
          </SectionCard>
        )}

        {/* ------------------------ Imagery ------------------------ */}
        <SectionCard
          title="Property Imagery"
          subtitle="Street-level and aerial imagery are analysed in separate passes"
          icon={<Camera size={16} />}
          className="overview-imagery"
          actions={
            <StatusBadge tone={imageCount > 0 ? 'ok' : 'warn'}>
              {imageCount} attached
            </StatusBadge>
          }
        >
          <div className="imagery-strip">
            <ImageryStat
              icon={<Satellite size={15} />}
              label="Satellite image"
              count={bySource('satellite')}
              unavailableReason={retrievalBlockedReason('satellite', hasCoords)}
            />
            <ImageryStat
              icon={<Car size={15} />}
              label="Street view"
              count={bySource('street_view')}
              unavailableReason={retrievalBlockedReason('street_view', hasCoords)}
            />
            <ImageryStat
              icon={<Camera size={15} />}
              label="Drive-by images"
              count={bySource('drive_by')}
              /* Drive-by photographs are uploaded by an inspector, never
                 retrieved, so there is nothing to be unavailable. */
              unavailableReason={null}
            />
          </div>

          {/*
            The production path, live.

            The client asked whether Google imagery could be pulled from the
            coordinates already on this screen instead of an inspector
            screenshotting it. It can, and this does — Street View Static and
            Maps Static both answer a browser fetch directly.

            The copy tracks what is actually true of the current deployment
            rather than describing a capability in the abstract: without a key
            the buttons say so and stay disabled, because a control that looks
            live and quietly does nothing is the worse failure here.
          */}
          <div className="notice notice-info imagery-auto">
            <Satellite size={16} />
            <div>
              <strong>Automatic retrieval{bothBlocked ? ' — not available' : ''}</strong>
              <div>
                {bothBlocked
                  ? `Imagery can be pulled straight from the parcel coordinates, removing the upload step. ${streetBlocked}.`
                  : `Imagery is pulled straight from ${hasCoords ? 'these coordinates' : 'the parcel coordinates'} — aerial from ${AERIAL_PROVIDER_LABEL}, street-level from Google with the camera aimed at the parcel. Retrieved imagery is attached below for review before it is analysed.`}
              </div>
              <div className="btnrow">
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={() => retrieve('street_view')}
                  disabled={streetBlocked !== null || imageryBusy !== null}
                  title={streetBlocked ?? 'Retrieve the Street View panorama for this parcel'}
                >
                  {imageryBusy === 'street_view' ? (
                    <Loader2 size={15} className="spin" />
                  ) : (
                    <Car size={15} />
                  )}
                  {imageryBusy === 'street_view' ? 'Fetching…' : 'Fetch Street View'}
                </button>
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={() => retrieve('satellite')}
                  disabled={aerialBlocked !== null || imageryBusy !== null}
                  title={aerialBlocked ?? `Retrieve the aerial tile for this parcel from ${AERIAL_PROVIDER_LABEL}`}
                >
                  {imageryBusy === 'satellite' ? (
                    <Loader2 size={15} className="spin" />
                  ) : (
                    <Satellite size={15} />
                  )}
                  {imageryBusy === 'satellite' ? 'Fetching…' : 'Fetch Satellite'}
                </button>
              </div>
              {streetBlocked && !bothBlocked && (
                <div className="imagery-retrieval-msg is-muted">
                  <AlertTriangle size={14} />
                  <span>{streetBlocked}. Aerial imagery is available now.</span>
                </div>
              )}
              {imageryError && (
                <div className="imagery-retrieval-msg is-error" role="alert">
                  <AlertTriangle size={14} />
                  <span>{imageryError}</span>
                </div>
              )}
              {imageryNote && !imageryError && (
                <div className="imagery-retrieval-msg is-ok" role="status">
                  <CheckCircle2 size={14} />
                  <span>{imageryNote}</span>
                </div>
              )}
              {/*
                Attribution is a condition of the imagery licence, not a credit
                line — it stays on screen wherever retrieved tiles are shown.
              */}
              {!bothBlocked && <div className="imagery-attribution">{AERIAL_ATTRIBUTION}</div>}
            </div>
          </div>

          <ImageUpload
            images={assessment.images}
            onAdd={onAddImage}
            onRemove={onRemoveImage}
          />

          {/*
            The action lives here rather than in a banner at the foot of the
            page, because imagery is the prerequisite it depends on. Attaching
            the last photo and having "Start" appear directly beneath it is the
            whole interaction; a stranded CTA below the history panel made the
            user scroll away from what they had just done to act on it.
          */}
          <div className="imagery-launch">
            <div className="imagery-launch-copy">
              <strong>{canStart ? 'Ready to assess' : 'Not ready yet'}</strong>
              <p>
                {canStart
                  ? `${imageCount} image${imageCount === 1 ? '' : 's'} attached. Image analysis and the ${selectedProvider?.region ?? 'selected'} well registry run together.`
                  : imageCount === 0
                    ? 'Attach at least one image above to enable the assessment.'
                    : 'Set a latitude and longitude — the registry lookup needs coordinates.'}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={onStart}
              disabled={!canStart}
              title={
                canStart
                  ? 'Run the image analysis and well registry lookup'
                  : imageCount === 0
                    ? 'Attach at least one image to start'
                    : 'Set coordinates to start'
              }
            >
              <Play size={17} />
              Start AI Assessment
            </button>
          </div>
        </SectionCard>

        {/* ------------------------ History ------------------------ */}
        <SectionCard
          title="Assessment History"
          subtitle="Previous inspections recorded against this parcel"
          icon={<History size={16} />}
          className="overview-history"
          actions={
            <StatusBadge tone="neutral">
              <CalendarClock size={12} />
              {history.length} record{history.length === 1 ? '' : 's'}
            </StatusBadge>
          }
        >
          <AssessmentHistoryPanel entries={history} />
        </SectionCard>
      </div>
    </>
  );
};

interface ImageryStatProps {
  icon: React.ReactNode;
  label: string;
  count: number;
  /**
   * Why this source cannot be retrieved, or null when it can.
   *
   * Replaces an `expected` boolean that came from a seeded flag on the property
   * record and rendered as "Available — not yet attached". Nothing stored
   * imagery, and nothing had checked whether any existed for that parcel, so
   * the sentence asserted a fact the app did not have. This reports what is
   * actually knowable: what is attached, and whether retrieval is configured.
   */
  unavailableReason: string | null;
}

const ImageryStat = ({ icon, label, count, unavailableReason }: ImageryStatProps) => (
  <div
    className={`imagery-stat ${
      count > 0 ? 'is-present' : unavailableReason ? 'is-absent' : 'is-expected'
    }`}
  >
    <span className="imagery-icon">{icon}</span>
    <div>
      <strong>{label}</strong>
      <span>
        {count > 0
          ? `${count} attached`
          : (unavailableReason ?? 'Not attached — can be retrieved')}
      </span>
    </div>
  </div>
);
