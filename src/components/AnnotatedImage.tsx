import { Archive, Car, Satellite, ScanSearch } from 'lucide-react';
import { clsx } from 'clsx';
import type { AssessmentFindings, FindingCategory, ImageSourceType, PropertyImage } from '../types/assessment';
import { CATEGORY_LABELS } from '../types/assessment';
import { HIGH_CONFIDENCE } from '../utils/confidence';
import { StrengthMeter } from './StrengthMeter';

const SOURCE_META: Record<ImageSourceType, { label: string; icon: typeof Satellite }> = {
  satellite: { label: 'Satellite', icon: Satellite },
  street_view: { label: 'Street view', icon: Car },
  drive_by: { label: 'Drive-by', icon: Car },
};

const SHORT_LABEL: Record<FindingCategory, string> = {
  tanks: 'Tank',
  wells: 'Well',
  meters: 'Meter',
  backflowAssemblies: 'Backflow',
};

interface AnnotatedImageGridProps {
  images: PropertyImage[];
  findings: AssessmentFindings | null;
  /**
   * Set when viewing a previously filed assessment. A real system stores
   * findings, not the source photographs, so this reports the imagery as
   * archived rather than pretending there was none.
   */
  archivedImageCount?: number | null;
}

/**
 * The image evidence view.
 *
 * ON THE OVERLAY, AND WHY IT IS BACK.
 *
 * An early revision drew labelled boxes whose positions came from a hash of the
 * image id — pure decoration asserting a localisation the system did not
 * perform. They were removed, and the note left here said an overlay could
 * return "if a detection model that emits real coordinates is introduced —
 * earned rather than implied".
 *
 * That condition is now met. The vision prompt asks for normalised
 * `[x0,y0,x1,y1]` boxes per detected asset, `visionPrompt.normalizeRegions`
 * discards anything malformed or zero-area rather than clamping it into
 * existence, and each region carries the id of the image it belongs to. What is
 * drawn is model output.
 *
 * Two constraints stay, because the coordinates are real but not precise —
 * localisation is markedly weaker than classification on this model:
 *   1. A box renders ONLY where the model returned one. No region, no
 *      rectangle; the detection panel below still reports the finding.
 *   2. Every box is captioned as an ESTIMATE, in the UI and in the report. A
 *      tight rectangle otherwise implies a precision these numbers do not have.
 */
export const AnnotatedImageGrid = ({
  images,
  findings,
  archivedImageCount,
}: AnnotatedImageGridProps) => {
  if (images.length === 0 && archivedImageCount) {
    return (
      <div className="emptystate">
        <Archive size={26} />
        <p className="emptystate-title">Imagery archived</p>
        <p className="emptystate-text">
          This determination was filed against {archivedImageCount} image
          {archivedImageCount === 1 ? '' : 's'}. The source photography is retained in the document
          store rather than in this workspace — the findings below are what was recorded from it.
        </p>
      </div>
    );
  }

  if (images.length === 0) {
    return (
      <div className="emptystate">
        <ScanSearch size={26} />
        <p className="emptystate-title">No imagery attached</p>
        <p className="emptystate-text">
          Add satellite, street-view or drive-by photography on the property overview to see the
          evidence the assessment worked from.
        </p>
      </div>
    );
  }

  const categories = findings ? (Object.keys(CATEGORY_LABELS) as FindingCategory[]) : [];
  const detected = categories.filter((c) => findings![c].detected);

  /*
   * Regions, keyed by the image they belong to. Built once rather than filtered
   * per frame, and tagged with the category so the box can be coloured and
   * labelled by what it claims to be.
   */
  const regionsByImage = new Map<string, { label: string; category: FindingCategory; box: number[] }[]>();
  if (findings) {
    for (const category of categories) {
      for (const region of findings[category].regions) {
        const list = regionsByImage.get(region.imageId) ?? [];
        list.push({ label: region.label, category, box: region.box });
        regionsByImage.set(region.imageId, list);
      }
    }
  }
  const totalRegions = [...regionsByImage.values()].reduce((n, r) => n + r.length, 0);

  return (
    <div className="detectview">
      <div className="detectview-bar">
        <span className="detectview-count">
          <ScanSearch size={14} />
          {images.length} image{images.length === 1 ? '' : 's'} analysed
        </span>
        <span className="detectview-tally">
          {detected.length} of {categories.length || 4} categories flagged
        </span>
      </div>

      <div className="detectview-grid">
        {images.map((img) => {
          const meta = SOURCE_META[img.sourceType];
          const Icon = meta.icon;
          const regions = regionsByImage.get(img.id) ?? [];
          return (
            <figure key={img.id} className="detectframe">
              <div className="detectframe-canvas">
                <img src={img.dataUrl} alt={img.fileName} />
                {/*
                  Percentages, not pixels — boxes are normalised 0–1, so they
                  track the rendered size without measuring the image.
                */}
                {regions.map((r, i) => (
                  <span
                    key={`${r.category}-${i}`}
                    className={clsx('detectbox', `is-${r.category}`)}
                    style={{
                      left: `${r.box[0] * 100}%`,
                      top: `${r.box[1] * 100}%`,
                      width: `${(r.box[2] - r.box[0]) * 100}%`,
                      height: `${(r.box[3] - r.box[1]) * 100}%`,
                    }}
                  >
                    <span className="detectbox-label">{r.label}</span>
                  </span>
                ))}
                <span className="detectframe-source">
                  <Icon size={12} />
                  {meta.label}
                </span>
              </div>
              <figcaption>
                <span className="detectframe-name" title={img.fileName}>
                  {img.fileName}
                </span>
                {regions.length > 0 && (
                  <span className="detectframe-regions">
                    {regions.length} estimated region{regions.length === 1 ? '' : 's'}
                  </span>
                )}
              </figcaption>
            </figure>
          );
        })}
      </div>

      {totalRegions > 0 && (
        <p className="detectview-note">
          Boxes are <strong>estimated regions</strong>, returned by the image analysis alongside
          each detection. They indicate roughly where an asset is believed to sit and are not a
          survey-grade location — treat the detection as the finding and the box as a pointer.
        </p>
      )}

      {findings && (
        <div className="detectpanel">
          <p className="riskpanel-label">Reported by source</p>
          <ul className="detectpanel-list">
            {categories.map((c) => {
              const d = findings[c];
              return (
                <li
                  key={c}
                  className={clsx(
                    'detectpanel-row',
                    !d.analysed && 'is-unanalysed',
                    d.detected && (d.confidence >= HIGH_CONFIDENCE ? 'is-strong' : 'is-weak')
                  )}
                >
                  <span className="detectpanel-key">{SHORT_LABEL[c]}</span>
                  <span className="detectpanel-body">
                    <strong>
                      {/*
                        A category whose imagery was never supplied says so.
                        "Not reported" would claim the model looked and found
                        nothing, which is a different and much stronger claim.
                      */}
                      {!d.analysed
                        ? 'Not analysed — no imagery of this kind supplied'
                        : d.detected
                          ? 'Reported present'
                          : 'Not reported'}
                      {c === 'meters' && d.detected && ` · ${findings.meters.count} visible`}
                      {d.analysed && d.source && (
                        <span className="detectpanel-src">{SOURCE_META[d.source].label}</span>
                      )}
                    </strong>
                    {d.notes.trim() && <p>{d.notes}</p>}
                  </span>
                  {d.analysed && <StrengthMeter confidence={d.confidence} />}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <p className="detectview-note">
        Street-level and aerial imagery are analysed in separate passes, so each finding above is
        attributed to the viewpoint that produced it. A category with no imagery of its kind is
        reported as not analysed rather than as clear.
      </p>
    </div>
  );
};
