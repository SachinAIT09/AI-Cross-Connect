import type { BillingRecord, CustomerAccount } from '../types/platform';
import { NOT_SUPPLIED, feesTotal, formatMoney, hasBillingData } from '../utils/billing';
import { Pill } from './Pill';
import { StatCard } from './ui/StatCard';

/**
 * Customer, service-connection and billing readouts.
 *
 * These live in one module because the same three blocks appear on the Property
 * Overview, inside the inspector's review context and in the report — building
 * them three times would guarantee the three drifting apart. Each block is a
 * bare fragment with no card chrome, so the caller decides whether it sits in a
 * SectionCard, a <details>, or a printed report section.
 *
 * Absent values render as an em dash everywhere. Money in particular is never
 * shown as $0.00 when it is simply missing — see BillingRecord.
 */

const dash = (value: string | null | undefined) => (value && value.trim() ? value : NOT_SUPPLIED);

export const CustomerDetailsList = ({ customer }: { customer: CustomerAccount }) => (
  <dl className="datalist">
    <div>
      <dt>Customer name</dt>
      <dd>{dash(customer.customerName)}</dd>
    </div>
    <div>
      <dt>Account number</dt>
      <dd className="mono">{dash(customer.accountNumber)}</dd>
    </div>
    <div>
      <dt>Customer class</dt>
      <dd>
        <Pill variant={customer.customerClass === 'Unclassified' ? 'neutral' : 'low'}>
          {customer.customerClass}
        </Pill>
      </dd>
    </div>
    <div>
      <dt>Meter size</dt>
      <dd className="mono">{dash(customer.meterSize)}</dd>
    </div>
    <div>
      <dt>Service status</dt>
      <dd>{customer.serviceStatus}</dd>
    </div>
    <div>
      <dt>Connection type</dt>
      <dd>{dash(customer.connectionType)}</dd>
    </div>
    <div>
      <dt>Service start date</dt>
      <dd className="mono">{dash(customer.serviceStartDate)}</dd>
    </div>
  </dl>
);

/** The fee lines on their own — reused by the report, which has no stat tiles. */
export const BillingFeeTable = ({ billing }: { billing: BillingRecord }) => {
  if (billing.additionalFees.length === 0) {
    return <p className="scard-note">No additional fees billed on this connection.</p>;
  }
  return (
    <div className="tablewrap">
      <table className="dt">
        <thead>
          <tr>
            <th>Fee Type</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {billing.additionalFees.map((fee, i) => (
            <tr key={`${fee.feeType}-${i}`}>
              <td className="text-soft">{fee.feeType}</td>
              <td className="mono">{formatMoney(fee.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

/**
 * The four headline figures plus the fee breakdown. `StatCard` and `.stat-grid`
 * are the dashboard's KPI primitives — reused rather than reinvented, so the
 * tiles read identically wherever they appear.
 */
export const BillingSummary = ({ billing }: { billing: BillingRecord }) => {
  if (!hasBillingData(billing)) {
    return (
      <div className="emptystate">
        <p className="emptystate-title">No billing record linked</p>
        <p className="emptystate-text">
          This connection was not present in the utility billing extract. Charges are shown as “
          {NOT_SUPPLIED}” rather than as zero, because nothing has been read for this account.
        </p>
      </div>
    );
  }

  const fees = feesTotal(billing.additionalFees);

  return (
    <>
      <div className="stat-grid">
        <StatCard label="Monthly Service Charge" value={formatMoney(billing.monthlyServiceCharge)} />
        <StatCard
          label="Additional Fees"
          value={billing.additionalFees.length > 0 ? formatMoney(fees) : NOT_SUPPLIED}
          delta={
            billing.additionalFees.length > 0
              ? `${billing.additionalFees.length} fee line(s)`
              : undefined
          }
          deltaTone="flat"
        />
        <StatCard label="Total Monthly Bill" value={formatMoney(billing.totalMonthly)} tone="ai" />
        {/*
          The period goes in `delta`, not `suffix`: StatCard renders a suffix
          immediately after the number with no separator, so "$1,081.80" and
          "2025" ran together into "$1,081.802025".
        */}
        <StatCard
          label="Annual Billing"
          value={formatMoney(billing.totalAnnual)}
          delta={billing.billingPeriod ? `Billing period ${billing.billingPeriod}` : undefined}
          deltaTone="flat"
        />
      </div>

      <BillingFeeTable billing={billing} />

      <p className="scard-note">
        Billed figures as supplied by the utility billing system
        {billing.lastBillDate ? ` · last bill ${billing.lastBillDate}` : ''}
        {billing.billingPeriod ? ` · annual total covers ${billing.billingPeriod}` : ''}. Nothing here
        is calculated by this platform.
      </p>
    </>
  );
};

/** Compact key/value billing readout for contexts with no room for stat tiles. */
export const BillingDetailsList = ({ billing }: { billing: BillingRecord }) => (
  <dl className="datalist">
    <div>
      <dt>Monthly service charge</dt>
      <dd className="mono">{formatMoney(billing.monthlyServiceCharge)}</dd>
    </div>
    <div>
      <dt>Additional fees</dt>
      <dd className="mono">
        {billing.additionalFees.length > 0 ? formatMoney(feesTotal(billing.additionalFees)) : NOT_SUPPLIED}
      </dd>
    </div>
    <div>
      <dt>Total monthly bill</dt>
      <dd className="mono">{formatMoney(billing.totalMonthly)}</dd>
    </div>
    <div>
      <dt>Annual billing</dt>
      <dd className="mono">{formatMoney(billing.totalAnnual)}</dd>
    </div>
    <div>
      <dt>Last bill date</dt>
      <dd className="mono">{dash(billing.lastBillDate)}</dd>
    </div>
    <div>
      <dt>Billing period</dt>
      <dd className="mono">{dash(billing.billingPeriod)}</dd>
    </div>
  </dl>
);
