import type { DatasetRow } from '../types/dataSource';
import { feesTotal, moneyCell } from '../utils/billing';
import { download, toCsv } from './exportAssessment';

/**
 * Bulk service-connection export.
 *
 * Separate from `exportAssessment.ts` because that one is deliberately shaped
 * around a single assessment's finding categories; this is one row per service
 * connection across a whole dataset. The CSV escaping and formula guard are
 * imported from there rather than reimplemented — there must be exactly one
 * copy of that logic.
 *
 * Conventions that matter when this lands in Excel:
 *  - money is a plain 2-dp decimal with no currency symbol, so the column stays
 *    numeric rather than being read as text;
 *  - a missing value is an empty cell, never 0;
 *  - the fee columns widen to the largest fee count in the exported set, so the
 *    sheet is a true rectangle and pivots cleanly.
 */

/** Fee pairs are capped so one malformed row cannot produce a 200-column sheet. */
const MAX_FEE_COLUMNS = 10;

export function exportServiceConnectionsAsCsv(rows: DatasetRow[], datasetName: string) {
  const feeColumns = Math.min(
    MAX_FEE_COLUMNS,
    rows.reduce((max, r) => Math.max(max, r.additionalFees.length), 0)
  );

  const header = [
    'account_number',
    'customer_name',
    'property_id',
    'address',
    'parcel_number',
    'water_district',
    'customer_class',
    'meter_size',
    'service_status',
    'connection_type',
    'service_start_date',
    'monthly_service_charge',
    'additional_fees_total',
    ...Array.from({ length: feeColumns }, (_, i) => [`fee_${i + 1}_type`, `fee_${i + 1}_amount`]).flat(),
    'total_billed_monthly',
    'total_billed_annual',
    'billing_period',
    'last_bill_date',
    'assessment_status',
    'risk_tier',
    'last_assessment',
  ];

  const body = rows.map((r) => {
    const fees = r.additionalFees.slice(0, feeColumns);
    return [
      r.customerId,
      r.customerName,
      r.propertyId,
      r.address,
      r.parcelNumber,
      r.waterDistrict,
      r.customerClass,
      r.meterSize ?? '',
      r.serviceStatus,
      r.connectionType ?? '',
      r.serviceStartDate ?? '',
      moneyCell(r.monthlyServiceCharge),
      // Blank rather than 0.00 when there are no fee lines at all, to match how
      // every other absent figure is exported.
      r.additionalFees.length > 0 ? moneyCell(feesTotal(r.additionalFees)) : '',
      ...Array.from({ length: feeColumns }, (_, i) => [
        fees[i]?.feeType ?? '',
        fees[i] ? moneyCell(fees[i].amount) : '',
      ]).flat(),
      moneyCell(r.totalMonthly),
      moneyCell(r.totalAnnual),
      r.billingPeriod ?? '',
      r.lastBillDate ?? '',
      r.assessmentStatus,
      r.riskTier ?? '',
      r.lastAssessment ?? '',
    ];
  });

  const slug = datasetName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  download(
    `service-connections-${slug || 'dataset'}.csv`,
    toCsv([header, ...body]),
    'text/csv'
  );
}
