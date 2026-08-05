import type { BilledFee, BillingRecord, CustomerClass, ServiceStatus } from '../types/platform';

/**
 * Display and normalisation helpers for the customer/billing data the utility
 * supplies. Nothing here calculates a charge — `feesTotal` sums line items that
 * were already billed, and every formatter is presentation only.
 */

export const CUSTOMER_CLASS_VALUES: CustomerClass[] = [
  'Residential',
  'Commercial',
  'Industrial',
  'Institutional',
  'Agricultural',
  'Irrigation',
  'Unclassified',
];

export const SERVICE_STATUS_VALUES: ServiceStatus[] = ['Active', 'Inactive', 'Seasonal', 'Final billed'];

/** The em dash the rest of the UI uses for "not supplied". */
export const NOT_SUPPLIED = '—';

/**
 * Money for display. A null is genuinely absent data and must not read as
 * $0.00 — an inspector seeing $0.00 would conclude the customer is billed
 * nothing, which is a different and much more alarming claim.
 */
export function formatMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NOT_SUPPLIED;
  // Pinned to en-US rather than the browser locale: with `undefined` a non-US
  // locale renders USD as "US$61.38", which reads as a currency conversion on a
  // utility bill that is simply in dollars.
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Plain 2-dp decimal for CSV cells — a currency symbol makes the column text in Excel. */
export function moneyCell(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  return value.toFixed(2);
}

export function feesTotal(fees: BilledFee[]): number {
  return fees.reduce((sum, fee) => sum + (Number.isFinite(fee.amount) ? fee.amount : 0), 0);
}

/** True when the utility supplied nothing at all for this connection. */
export function hasBillingData(billing: BillingRecord): boolean {
  return (
    billing.monthlyServiceCharge !== null ||
    billing.totalMonthly !== null ||
    billing.totalAnnual !== null ||
    billing.additionalFees.length > 0
  );
}

/**
 * Canonicalises the many ways a meter size is written so grouping and filtering
 * work across sources. The *raw* string is what gets displayed; this output is
 * for the filter dropdown and any bucketing.
 *
 * Handles decimal inches (0.625), fractions with or without a unit (5/8 in),
 * whole/mixed inches (1, 1 1/2") and the common metric equivalents.
 */
const MM_TO_INCH: Record<string, string> = {
  '15': '5/8"',
  '16': '5/8"',
  '19': '3/4"',
  '20': '3/4"',
  '25': '1"',
  '40': '1 1/2"',
  '50': '2"',
  '75': '3"',
  '80': '3"',
  '100': '4"',
  '150': '6"',
};

const DECIMAL_TO_INCH: Record<string, string> = {
  '0.625': '5/8"',
  '0.75': '3/4"',
  '1': '1"',
  '1.5': '1 1/2"',
  '2': '2"',
  '3': '3"',
  '4': '4"',
  '6': '6"',
  '8': '8"',
};

export function normalizeMeterSize(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = raw.trim();
  if (!text) return null;

  const lower = text.toLowerCase();

  const mm = lower.match(/^(\d+)\s*mm$/);
  if (mm) return MM_TO_INCH[mm[1]] ?? `${mm[1]}mm`;

  // Strip any inch marker so 5/8", 5/8 in and 5/8 inch all land on one form.
  const bare = lower.replace(/(inches|inch|in\b|")/g, '').trim();

  const mixed = bare.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) return `${mixed[1]} ${mixed[2]}/${mixed[3]}"`;

  const fraction = bare.match(/^(\d+)\/(\d+)$/);
  if (fraction) return `${fraction[1]}/${fraction[2]}"`;

  const decimal = bare.match(/^\d+(\.\d+)?$/);
  if (decimal) {
    const key = String(Number(bare));
    return DECIMAL_TO_INCH[key] ?? `${key}"`;
  }

  return text;
}

const CLASS_HINTS: [RegExp, CustomerClass][] = [
  [/industr/i, 'Industrial'],
  [/commerc|retail|office|business/i, 'Commercial'],
  [/institut|school|church|municipal|government/i, 'Institutional'],
  [/agricultur|farm|ranch|orchard/i, 'Agricultural'],
  [/irrigat/i, 'Irrigation'],
  [/residen|single-family|duplex|dwelling|home/i, 'Residential'],
];

/**
 * Best-effort class from a free-text label. Used only as a fallback when the
 * source supplied no class column — an explicit value from the utility always
 * wins, because this is a guess and their rate code is not.
 */
export function classifyCustomer(raw: string | null | undefined): CustomerClass {
  if (!raw) return 'Unclassified';
  const exact = CUSTOMER_CLASS_VALUES.find((c) => c.toLowerCase() === raw.trim().toLowerCase());
  if (exact) return exact;
  // Irrigation before residential: 'Single-family with irrigation' is a
  // residential parcel, so the more specific hint must not win on that string.
  const residential = /residen|single-family|duplex|dwelling|home/i.test(raw);
  for (const [pattern, value] of CLASS_HINTS) {
    if (pattern.test(raw)) {
      if (value === 'Irrigation' && residential) return 'Residential';
      return value;
    }
  }
  return 'Unclassified';
}

/** Tone for the service-status badge — only Active reads as good. */
export function serviceStatusTone(status: ServiceStatus): 'ok' | 'neutral' | 'warn' {
  if (status === 'Active') return 'ok';
  if (status === 'Seasonal') return 'warn';
  return 'neutral';
}

/** Buckets for the Property Explorer's billing-range filter. */
export const BILLING_RANGES: { key: string; label: string; match: (bill: number | null) => boolean }[] = [
  { key: 'under50', label: 'Under $50', match: (b) => b !== null && b < 50 },
  { key: '50to100', label: '$50 – $100', match: (b) => b !== null && b >= 50 && b < 100 },
  { key: '100to250', label: '$100 – $250', match: (b) => b !== null && b >= 100 && b < 250 },
  { key: 'over250', label: '$250 and above', match: (b) => b !== null && b >= 250 },
  { key: 'none', label: 'No billing data', match: (b) => b === null },
];
