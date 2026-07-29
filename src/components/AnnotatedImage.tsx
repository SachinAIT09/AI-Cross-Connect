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
 * NOTE ON A REMOVED FEATURE: this component previously drew labelled bounding
 * boxes over each photo. Those box positions were generated from a hash of the
 * image id — the vision model returns per-category assertions with no
 * coordinates whatsoever, so nothing about where a box sat was real.
 *
 * Even captioned as illustrative, drawing a rectangle around a patch of roof
 * and labelling it "Tank 82%" asserts a localisation capability that does not
 * exist, and it does so in the direction of overselling. It has been replaced
 * with an honest presentation: the imagery as supplied, and a detection panel
 * stating what the model reported across the set as a whole.
 *
 * If a detection model that emits real coordinates is introduced later, an
 * overlay can come back — earned rather than implied.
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
          evidence the model worked from.
        </p>
      </div>
    );
  }

  const categories = findings ? (Object.keys(CATEGORY_LABELS) as FindingCategory[]) : [];
  const detected = categories.filter((c) => findings![c].detected);

  return (
    <div className="detectview">
      <div className="detectview-bar">
        <span className="detectview-count">
          <ScanSearch size={14} />
          {images.length} image{images.length === 1 ? '' : 's'} analysed as one set
        </span>
        <span className="detectview-tally">
          {detected.length} of {categories.length || 4} categories flagged
        </span>
      </div>

      <div className="detectview-grid">
        {images.map((img) => {
          const meta = SOURCE_META[img.sourceType];
          const Icon = meta.icon;
          return (
            <figure key={img.id} className="detectframe">
              <div className="detectframe-canvas">
                <img src={img.dataUrl} alt={img.fileName} />
                <span className="detectframe-source">
                  <Icon size={12} />
                  {meta.label}
                </span>
              </div>
              <figcaption>
                <span className="detectframe-name" title={img.fileName}>
                  {img.fileName}
                </span>
              </figcaption>
            </figure>
          );
        })}
      </div>

      {findings && (
        <div className="detectpanel">
          <p className="riskpanel-label">Reported across this image set</p>
          <ul className="detectpanel-list">
            {categories.map((c) => {
              const d = findings[c];
              return (
                <li
                  key={c}
                  className={clsx(
                    'detectpanel-row',
                    d.detected && (d.confidence >= HIGH_CONFIDENCE ? 'is-strong' : 'is-weak')
                  )}
                >
                  <span className="detectpanel-key">{SHORT_LABEL[c]}</span>
                  <span className="detectpanel-body">
                    <strong>
                      {d.detected ? 'Reported present' : 'Not reported'}
                      {c === 'meters' && d.detected && ` · ${findings.meters.count} visible`}
                    </strong>
                    {d.notes.trim() && <p>{d.notes}</p>}
                  </span>
                  <StrengthMeter confidence={d.confidence} />
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <p className="detectview-note">
        Detections apply to the image set as a whole. The model returns per-category assertions
        without coordinates, so no bounding boxes are drawn — a box would imply a localisation this
        system does not perform.
      </p>
    </div>
  );
};
