import type { PropertyAssessment } from '../types/assessment';
import type { PropertyRecord } from '../types/platform';
import { VISION_MODEL_LABEL } from './vision';

/**
 * The determination record, as it leaves this application.
 *
 * One definition, deliberately. The JSON export writes it to a file and the
 * outbound connector POSTs it to a utility system of record — if each built its
 * own object there would be two places for the wire format to be wrong, and the
 * one that drifts is always the one nobody is looking at. This is the same
 * argument `exportAssessment.ts` makes for having exactly one `toCsv`.
 *
 * It lives apart from the export module so the connector does not have to
 * import the file-download machinery, which touches `Blob`, `URL` and
 * `document` and has no business in a network path.
 */

export interface DeterminationRecord {
  id: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  aiFindings: PropertyAssessment['aiFindings'];
  reviews: PropertyAssessment['reviews'];
  wellMatch: PropertyAssessment['wellMatch'];
  handoffs: PropertyAssessment['handoffs'];
  status: PropertyAssessment['status'];
  error: string | null;
  imageCount: number;
  analysisEngine: string;
  customer?: PropertyRecord['customer'];
  billing?: PropertyRecord['billing'];
}

export function buildDeterminationRecord(
  assessment: PropertyAssessment,
  property?: PropertyRecord
): DeterminationRecord {
  // `reviews` rides along in ...rest — the specialist decisions travel with the
  // findings automatically, which is the whole point of the record.
  const { images, ...rest } = assessment;
  return {
    ...rest,
    imageCount: images.length,
    /*
     * The engine identity lives HERE rather than on screen.
     *
     * A determination that cannot say what produced its findings is a defect
     * in the regulatory record — but the person who needs that answer is a
     * compliance analyst reading the record, not the customer reading a
     * notice. The screens say "Automated Image Analysis"; this says exactly
     * which engine ran.
     */
    analysisEngine: VISION_MODEL_LABEL,
    // Customer and billing belong to the property record rather than the
    // assessment, so they are attached explicitly instead of being silently
    // absent from a record that claims to be the whole determination.
    ...(property ? { customer: property.customer, billing: property.billing } : {}),
  };
}
