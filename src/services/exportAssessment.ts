import type { FindingCategory, PropertyAssessment } from '../types/assessment';
import { CATEGORY_LABELS, isReviewStale, reasonLabel } from '../types/assessment';
import type { PropertyRecord } from '../types/platform';
import { feesTotal, moneyCell } from '../utils/billing';

export function download(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  // Deferred: revoking synchronously after click() cancels the download in
  // Firefox and some Safari versions.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function exportAssessmentAsJson(assessment: PropertyAssessment, property?: PropertyRecord) {
  // `reviews` rides along in ...rest — the specialist decisions appear in the
  // export automatically, alongside the untouched aiFindings.
  const { images, ...rest } = assessment;
  const payload = {
    ...rest,
    imageCount: images.length,
    // Customer and billing are not part of PropertyAssessment — they belong to
    // the property record — so they are attached explicitly rather than being
    // silently absent from an export that claims to be the whole determination.
    ...(property ? { customer: property.customer, billing: property.billing } : {}),
  };
  download(
    `assessment-${assessment.id}.json`,
    JSON.stringify(payload, null, 2),
    'application/json'
  );
}

/** A plain decimal — including a negative one, and including exponent form. */
const NUMERIC = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

/**
 * Excel and Sheets treat a leading =, +, -, @, tab or CR as formula-initiating.
 * Notes are model-generated and specialist-typed free text, so guard them with
 * a leading apostrophe — the value stays readable, the formula never runs.
 *
 * Two things this has to get right that the first version did not:
 *
 * 1. A negative NUMBER is not a formula. Guarding on a bare /^[=+\-@]/ turned
 *    every western longitude (-118.2437) and southern latitude into the text
 *    literal '-118.2437 — visible as a stray apostrophe in Excel, and NaN when
 *    the export is imported back into this app. Numbers are exempted first.
 * 2. Excel strips leading whitespace before deciding, so " =1+1" is still a
 *    formula; and a leading tab or CR is itself an injection vector. Both are
 *    matched here, not just a bare character at index 0.
 */
export function neutralizeFormula(value: string): string {
  if (NUMERIC.test(value)) return value;
  return /^[\t\r]|^\s*[=+\-@]/.test(value) ? `'${value}` : value;
}

/**
 * Serialises a rectangle of cells to CSV text, guarding every one against
 * formula injection. Exported so the service-connection export shares this
 * exact guard — a second copy of the escaping rules is a second place for them
 * to be wrong.
 */
export function toCsv(rows: unknown[][]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const str = neutralizeFormula(String(cell ?? ''));
          // \r belongs in this set as well as \n: a bare CR pasted in from Word
          // ends the record for a strict CSV reader if it is left unquoted.
          return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
        })
        .join(',')
    )
    .join('\n');
}

export function exportAssessmentAsCsv(assessment: PropertyAssessment, property?: PropertyRecord) {
  const f = assessment.aiFindings;

  /*
   * Customer and billing are appended as trailing columns, repeated on every
   * row. Repetition is deliberate: this file is one row per finding category,
   * so an analyst filtering to a single category must still see which
   * connection it belongs to. New columns go on the END so anything already
   * parsing this export by position keeps working — see the note below.
   */
  const billingHeader = property
    ? [
        'customer_name',
        'account_number',
        'customer_class',
        'meter_size',
        'service_status',
        'connection_type',
        'monthly_service_charge',
        'additional_fees_total',
        'total_billed_monthly',
        'total_billed_annual',
        'billing_period',
      ]
    : [];

  const billingCells = property
    ? [
        property.customer.customerName,
        property.customer.accountNumber,
        property.customer.customerClass,
        property.customer.meterSize ?? '',
        property.customer.serviceStatus,
        property.customer.connectionType ?? '',
        moneyCell(property.billing.monthlyServiceCharge),
        property.billing.additionalFees.length > 0
          ? moneyCell(feesTotal(property.billing.additionalFees))
          : '',
        moneyCell(property.billing.totalMonthly),
        moneyCell(property.billing.totalAnnual),
        property.billing.billingPeriod ?? '',
      ]
    : [];

  const header = [
    // Original columns, unchanged and in the same order.
    'address',
    'latitude',
    'longitude',
    'category',
    'detected',
    'confidence',
    'count',
    'notes',
    // Appended: the specialist's determination.
    'specialist_decision',
    'decided_at',
    'decision_is_stale',
    'specialist_note',
    // Appended later: structured reason + audit trail. New columns go on the
    // end so anything already parsing this file by position keeps working.
    'decision_reason',
    'decided_by',
    ...billingHeader,
  ];

  // Iterating the label map rather than four hardcoded rows: a fifth category
  // would previously have been dropped from every export without a trace.
  const categories = Object.keys(CATEGORY_LABELS) as FindingCategory[];

  const findingRows = f
    ? categories.map((category) => {
        const detection = f[category];
        const review = assessment.reviews[category];
        return [
          assessment.address,
          assessment.latitude,
          assessment.longitude,
          category,
          detection.detected,
          detection.confidence,
          category === 'meters' ? f.meters.count : '',
          detection.notes,
          review.status,
          review.decidedAt ?? '',
          review.status === 'pending' ? '' : isReviewStale(review, detection),
          review.note,
          reasonLabel(review.reasonCode) ?? '',
          review.decidedBy ?? '',
          ...billingCells,
        ];
      })
    : [];

  const rows = [
    header,
    ...findingRows,
    [
      '',
      '',
      '',
      'wellDatasetMatch',
      assessment.wellMatch?.matched ?? '',
      '',
      assessment.wellMatch?.recordCount ?? '',
      assessment.wellMatch?.source ?? '',
      '',
      '',
      '',
      '',
      '',
      '',
      // Pad the registry row out to the full width so the file stays a
      // rectangle when the billing columns are present.
      ...billingHeader.map(() => ''),
    ],
  ];

  download(`assessment-${assessment.id}.csv`, toCsv(rows), 'text/csv');
}
