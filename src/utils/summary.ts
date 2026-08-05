import type { AssessmentFindings, WellDatasetMatch } from '../types/assessment';
import type { RiskResult } from './risk';
import { HIGH_CONFIDENCE } from './confidence';
import { classifyRelevance, formatDistance } from './distance';
import { formatMoney } from './billing';

/**
 * Builds the plain-English assessment narrative shown above the findings.
 *
 * Composed from the findings the model actually returned — it is a rendering of
 * the data, not a second AI call, so it can never drift from what is on screen
 * and costs nothing to regenerate as the inspector works.
 */

export interface AssessmentSummary {
  /** Lead paragraph: what was found. */
  headline: string;
  /** Follow-up sentences: caveats, corroboration, what to do next. */
  detail: string[];
  /** Compact chips shown beside the narrative. */
  highlights: { label: string; value: string }[];
}

function pluralise(n: number, one: string, many: string): string {
  return n === 1 ? `one ${one}` : `${numberWord(n)} ${many}`;
}

function numberWord(n: number): string {
  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
  return words[n] ?? String(n);
}

function joinNaturally(parts: string[]): string {
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;
}

export function buildSummary(
  findings: AssessmentFindings | null,
  wellMatch: WellDatasetMatch | null,
  risk: RiskResult,
  imageCount: number,
  context?: {
    recordedMeters: number;
    assemblyOnFile: boolean;
    consumptionSignal: string;
    /**
     * Customer and billing context. These enrich what the summary *says* and
     * appear in the highlights, but nothing here is allowed to change a
     * conclusion — the risk model does not read them, and the sentence they
     * produce says so explicitly.
     */
    customerClass?: string;
    meterSize?: string | null;
    monthlyBill?: number | null;
    serviceStatus?: string;
  }
): AssessmentSummary {
  if (!findings) {
    return {
      headline: 'No AI assessment has been run for this property yet.',
      detail: ['Upload property imagery and start the assessment to generate findings.'],
      highlights: [],
    };
  }

  // ---- what was confidently seen -------------------------------------------
  const confident: string[] = [];
  const tentative: string[] = [];

  const push = (detected: boolean, confidence: number, phrase: string) => {
    if (!detected) return;
    (confidence >= HIGH_CONFIDENCE ? confident : tentative).push(phrase);
  };

  push(findings.tanks.detected, findings.tanks.confidence, 'an above-ground storage tank');
  push(findings.wells.detected, findings.wells.confidence, 'a private well');
  push(
    findings.meters.detected,
    findings.meters.confidence,
    findings.meters.count >= 2
      ? `${pluralise(findings.meters.count, 'water meter', 'water meters')}`
      : 'a water meter'
  );
  push(
    findings.backflowAssemblies.detected,
    findings.backflowAssemblies.confidence,
    'a backflow prevention assembly'
  );

  // ---- registry corroboration ----------------------------------------------
  const placed = (wellMatch?.records ?? [])
    .map((r) => r.distanceMeters)
    .filter((d): d is number => d !== undefined);
  const nearest = placed.length > 0 ? Math.min(...placed) : null;
  const registryPhrase =
    wellMatch?.matched && nearest !== null
      ? classifyRelevance(nearest) === 'on_parcel'
        ? `a registered well ${formatDistance(nearest)} away`
        : `a registered well within ${formatDistance(nearest)}`
      : null;

  // ---- headline ------------------------------------------------------------
  /*
   * The vision model and the registry are separate sources and the narrative
   * must keep them separate. An earlier revision folded the registry phrase
   * into the "AI detected …" clause, which meant a run where the model saw
   * nothing still opened with "AI detected a registered well" — crediting the
   * model for a database lookup. That single sentence undermined every other
   * honesty caveat in the product.
   */
  let headline: string;
  if (confident.length > 0) {
    headline = `AI detected ${joinNaturally(confident)} in the supplied imagery.`;
  } else if (tentative.length > 0) {
    headline = `AI found only weak evidence of ${joinNaturally(tentative)} in the supplied imagery.`;
  } else {
    headline = 'AI identified no visible cross-connection hazards in the supplied imagery.';
  }

  // ---- detail sentences ----------------------------------------------------
  const detail: string[] = [];

  // The registry is its own sentence, attributed to the registry by name.
  if (registryPhrase && wellMatch) {
    detail.push(
      confident.length > 0 || tentative.length > 0
        ? `Separately, ${wellMatch.source} records ${registryPhrase}.`
        : `The imagery is not the whole picture: ${wellMatch.source} records ${registryPhrase}.`
    );
  }

  // Only worth saying "X may ALSO be present" when something firmer was
  // already asserted in the headline.
  if (confident.length > 0 && tentative.length > 0) {
    detail.push(
      `${capitalise(joinNaturally(tentative))} may also be present, but the imagery does not support that clearly.`
    );
  }

  // Reconciliation against the system of record is the more useful statement
  // than "the model saw a meter" — the utility already owns that fact.
  if (context) {
    const observedMeters = findings.meters.detected ? findings.meters.count : 0;
    if (observedMeters > context.recordedMeters && context.recordedMeters > 0) {
      detail.push(
        `Imagery indicates ${observedMeters} metered services against ${context.recordedMeters} on file — an unrecorded connection that should be surveyed.`
      );
    }
    if (context.consumptionSignal === 'possible-auxiliary') {
      detail.push(
        'Summer consumption sits well below comparable lots in the same district, which is consistent with outdoor demand being met by a supply other than the metered service.'
      );
    }
  }

  const unprotected = risk.activeFactors.some((f) => f.id === 'unprotected-hazard');
  const testOverdue = risk.activeFactors.some((f) => f.id === 'test-overdue');
  if (unprotected) {
    detail.push(
      'No containment assembly is on file for this service and none was visible, despite a hazard being indicated.'
    );
  } else if (testOverdue) {
    detail.push(
      'A containment assembly is on file, but its annual test is overdue — it cannot currently be relied on.'
    );
  } else if (context?.assemblyOnFile) {
    detail.push('A containment assembly is on file for this service with a current test record.');
  }

  if (wellMatch && !wellMatch.matched) {
    detail.push(
      `${wellMatch.source} returned no records within roughly one mile — note that a nil result reflects registry coverage, not proof that no well exists.`
    );
  }

  detail.push(
    imageCount === 0
      ? 'No imagery was supplied, so these findings carry no visual support.'
      : `These findings were drawn from ${pluralise(imageCount, 'image', 'images')} analysed together; individual detections cannot be attributed to a single photograph.`
  );

  /*
   * When the imagery is clean but the score is not, say why explicitly.
   * Otherwise the screen reads as the AI contradicting itself, when in fact
   * the risk is being driven by records the model never saw.
   */
  const nothingSeen = confident.length === 0 && tentative.length === 0;
  if (nothingSeen && risk.tier !== 'LOW') {
    const sources = [
      ...new Set(risk.activeFactors.map((f) => f.source).filter((s) => s !== 'Imagery')),
    ];
    detail.push(
      `Note that the risk score is not driven by the imagery here — it comes from ${joinNaturally(
        sources.map((s) => s.toLowerCase())
      )}. A clean photograph does not clear a property.`
    );
  }

  /*
   * Account context, stated as background and nothing more.
   *
   * The wording is deliberate: it names the class, meter and charge, then says
   * outright that none of it moved the score. An inspector reading a billing
   * figure inside an AI summary would otherwise reasonably assume the model
   * weighed it — and a bill is not evidence of a cross-connection.
   */
  if (context?.customerClass && context.customerClass !== 'Unclassified') {
    const account = [
      `billed as ${context.customerClass.toLowerCase()}`,
      context.meterSize ? `on a ${context.meterSize} meter` : null,
      context.monthlyBill !== null && context.monthlyBill !== undefined
        ? `at ${formatMoney(context.monthlyBill)} per month`
        : null,
    ].filter(Boolean);
    if (account.length > 1) {
      detail.push(
        `For business context, this service connection is ${joinNaturally(account as string[])}. Billing is recorded alongside the assessment and is not an input to the risk score.`
      );
    }
  }

  detail.push(
    risk.tier === 'LOW'
      ? 'This property does not currently require inspector escalation.'
      : 'This property should be reviewed by a certified cross-connection specialist before a determination is filed.'
  );

  // ---- highlights ----------------------------------------------------------
  const detectedCount = Object.values(findings).filter((f) => f.detected).length;
  const highConfidence = Object.values(findings).filter(
    (f) => f.confidence >= HIGH_CONFIDENCE
  ).length;

  /*
   * Account facts lead the highlights because they frame everything after
   * them — an inspector wants to know what kind of connection this is before
   * reading what the model saw on it. They are omitted rather than shown empty
   * when the billing extract had nothing for this account.
   */
  const highlights = [
    ...(context?.customerClass && context.customerClass !== 'Unclassified'
      ? [{ label: 'Customer class', value: context.customerClass }]
      : []),
    ...(context?.meterSize ? [{ label: 'Meter size', value: context.meterSize }] : []),
    ...(context?.monthlyBill !== null && context?.monthlyBill !== undefined
      ? [{ label: 'Monthly bill', value: formatMoney(context.monthlyBill) }]
      : []),
    { label: 'Assets flagged', value: `${detectedCount} of 4` },
    { label: 'High confidence', value: String(highConfidence) },
    { label: 'Meters seen', value: String(findings.meters.count) },
    {
      label: 'Registry',
      value: wellMatch ? `${wellMatch.recordCount} record(s)` : 'Not checked',
    },
    { label: 'Overall risk', value: risk.tier },
  ];

  return { headline, detail, highlights };
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
