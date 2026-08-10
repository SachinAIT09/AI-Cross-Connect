import type { WellContainmentSummary } from '../services/wellFusion';
import type {
  AssessmentFindings,
  Detection,
  ImageSourceType,
  WellDatasetMatch,
} from '../types/assessment';
import type { RiskResult } from './risk';
import { DISPOSITION_LABEL } from './risk';
import { HIGH_CONFIDENCE } from './confidence';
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
  containment: WellContainmentSummary | null,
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

  const push = (d: Detection, phrase: string) => {
    // `analysed` first: an unexamined category is not a negative finding, and
    // must not contribute to a headline that reads as one.
    if (!d.analysed || !d.detected) return;
    (d.confidence >= HIGH_CONFIDENCE ? confident : tentative).push(phrase);
  };

  push(findings.tanks, 'an above-ground storage tank');
  push(findings.wells, 'a private well');
  push(
    findings.meters,
    findings.meters.count >= 2
      ? `${pluralise(findings.meters.count, 'water meter', 'water meters')}`
      : 'a water meter'
  );
  push(findings.backflowAssemblies, 'a backflow prevention assembly');

  /** Categories no pass examined — the headline must not speak for these. */
  const analysedCategories = (Object.values(findings) as Detection[]).filter((d) => d.analysed);
  const nothingAnalysed = analysedCategories.length === 0;

  /*
   * ---- registry corroboration ---------------------------------------------
   *
   * Phrased from the CONTAINMENT determination, not from distance. The previous
   * wording chose between "a registered well 40m away" and "within 400m" on a
   * 50m threshold, so a neighbour's well was narrated as this property's.
   *
   * `undetermined` gets its own phrase rather than being dropped. Saying
   * nothing would leave the narrative reading as a clean result on a parcel
   * where the question was never answered.
   */
  const registryPhrase = (() => {
    if (!containment) return null;
    switch (containment.overall) {
      case 'on_parcel_by_apn':
        return 'a registered well recorded against this parcel';
      case 'on_parcel':
        return 'a registered well inside the parcel boundary';
      case 'ambiguous':
        return "a registered well on this parcel's boundary, unresolved";
      case 'undetermined':
        return containment.recordCount > 0
          ? 'registered wells nearby whose parcel could not be determined'
          : null;
      default:
        return null;
    }
  })();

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
  } else if (nothingAnalysed) {
    /*
     * The sentence this branch exists to prevent: "AI identified no visible
     * cross-connection hazards in the supplied imagery" was the opening line
     * even when no imagery had been analysed at all. It is the single most
     * quotable line in the assessment and it was asserting a clean result off
     * nothing.
     */
    headline = 'No imagery has been analysed for this property yet, so nothing has been ruled out.';
  } else {
    headline = `AI identified no visible cross-connection hazards in the imagery that was analysed${
      analysedCategories.length < 4 ? ', though not every source was supplied' : ''
    }.`;
  }

  /*
   * Per-source attribution, now that it is structurally true.
   *
   * Each viewpoint is a separate model call over only its own images, so
   * "detected from Street View imagery" is a statement about which request
   * returned the finding rather than a guess. This paragraph would have been
   * unsupportable before the split — one combined call could not say which
   * image any given detection came from.
   */
  const sourceSentences: string[] = [];
  if (findings.meters.analysed && findings.meters.detected) {
    sourceSentences.push(
      `${findings.meters.count === 1 ? 'One water meter was' : `${findings.meters.count} water meters were`} detected from ${sourcePhrase(findings.meters.source)}`
    );
  }
  if (findings.tanks.analysed && findings.tanks.detected) {
    sourceSentences.push(`a water storage tank was detected from ${sourcePhrase(findings.tanks.source)}`);
  }
  if (findings.wells.analysed && findings.wells.detected) {
    sourceSentences.push(`a private well was identified in ${sourcePhrase(findings.wells.source)}`);
  }

  // ---- detail sentences ----------------------------------------------------
  const detail: string[] = [];

  if (sourceSentences.length > 0) {
    detail.push(`${capitalise(joinNaturally(sourceSentences))}.`);
  }

  /*
   * State what was NOT examined, before anything else is concluded. A reader
   * who is told only what was found will assume the rest was checked and came
   * back clear — which is precisely the inference this product must not invite.
   */
  const unexamined: string[] = [];
  if (!findings.meters.analysed) unexamined.push('no street-level imagery was supplied');
  if (!findings.tanks.analysed) unexamined.push('no aerial imagery was supplied');
  if (unexamined.length > 0) {
    detail.push(
      `${capitalise(joinNaturally(unexamined))}, so ${
        unexamined.length > 1 ? 'those checks were' : 'that check was'
      } not performed — the categories it covers are reported as not analysed rather than as clear.`
    );
  }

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

  /*
   * Three states, not two.
   *
   * Keying this on `imageCount` alone made a restored determination contradict
   * itself in consecutive sentences: "a water storage tank was detected from
   * satellite imagery … No imagery was supplied, so these findings carry no
   * visual support." A filed assessment stores its findings, not the base64
   * originals, so `imageCount` is legitimately 0 on every property reopened
   * from the archive.
   *
   * `nothingAnalysed` is the honest test for "no visual support" — it means no
   * pass ever ran, which is a claim about the assessment rather than about
   * what happens to be in memory.
   */
  if (nothingAnalysed) {
    detail.push('No imagery was supplied, so these findings carry no visual support.');
  } else if (imageCount === 0) {
    detail.push(
      'The source imagery is archived rather than retained with this record; the findings above stand as filed.'
    );
  } else {
    // Both halves of the old sentence — "analysed together" and "cannot be
    // attributed to a single photograph" — became false with the two-pass
    // split and per-region imageIds.
    detail.push(
      `These findings were drawn from ${pluralise(imageCount, 'image', 'images')}, analysed in separate street-level and aerial passes so each finding is attributed to the viewpoint that produced it.`
    );
  }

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

  /*
   * The concluding determination.
   *
   * Everything above narrates what each source observed. This last paragraph
   * states what the rules make of it, and names the rules — an assessment that
   * ends on "a tank was detected" leaves the reader to infer the verdict, and
   * two readers will infer differently. Naming the count ("2 of 3 hazard
   * rules") also makes it obvious that the classification is deterministic
   * rather than a model's opinion.
   */
  if (risk.firedRules.length > 0) {
    const fired = joinNaturally(risk.firedRules.map((r) => r.label.toLowerCase()));
    detail.push(
      `Under the configured risk rules this property is classified as ${DISPOSITION_LABEL[risk.disposition]}, on ${risk.firedRules.length} of 3 hazard indicators — ${fired}. ${risk.recommendation}`
    );
  } else if (risk.disposition === 'REQUIRES_REVIEW') {
    detail.push(
      `No hazard rule was met, but the evidence is incomplete, so this property is classified as ${DISPOSITION_LABEL.REQUIRES_REVIEW} rather than low risk. ${risk.recommendation}`
    );
  } else {
    detail.push(
      `None of the three hazard rules were met and every source was checked, so this property is classified as ${DISPOSITION_LABEL.LOW_RISK}. ${risk.recommendation}`
    );
  }

  /*
   * ---- highlights --------------------------------------------------------
   *
   * Counted against what was ANALYSED, not against all four categories.
   * "Assets flagged: 0 of 4" implied four clean checks when as few as none had
   * run; the denominator now says how many were actually examined.
   */
  const detectedCount = analysedCategories.filter((f) => f.detected).length;
  const highConfidence = analysedCategories.filter((f) => f.confidence >= HIGH_CONFIDENCE).length;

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
    { label: 'Assets flagged', value: `${detectedCount} of ${analysedCategories.length} analysed` },
    { label: 'High confidence', value: String(highConfidence) },
    {
      label: 'Meters seen',
      // "0" would read as "none present" rather than "not looked at".
      value: findings.meters.analysed ? String(findings.meters.count) : 'Not analysed',
    },
    {
      label: 'Registry',
      value: wellMatch ? `${wellMatch.recordCount} record(s)` : 'Not checked',
    },
    { label: 'Overall risk', value: risk.tier },
  ];

  return { headline, detail, highlights };
}

/**
 * How a finding's imagery source reads in a sentence.
 *
 * Derived from `Detection.source` rather than hardcoded per category. A
 * drive-by photograph runs the street-level pass (see visionPrompt), and the
 * previous fixed string reported an inspector's own field photo as "Google
 * Street View imagery" — crediting Google for the inspector's work and
 * misdescribing the evidence in a filed determination.
 *
 * The viewpoint is named, not the vendor. Aerial tiles may come from Esri or
 * Google depending on configuration, and street-level imagery may be an
 * inspector's own upload; a determination cannot assert a supplier it does not
 * know. The audit exports carry the exact source per finding.
 */
function sourcePhrase(source: ImageSourceType | null): string {
  switch (source) {
    case 'satellite':
      return 'aerial imagery';
    case 'street_view':
      return 'street-level imagery';
    case 'drive_by':
      return 'drive-by field photography';
    default:
      return 'the supplied imagery';
  }
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
