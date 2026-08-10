import { useRef, useState } from 'react';
import { clsx } from 'clsx';
import {
  Building2,
  Check,
  Database,
  FileSpreadsheet,
  Globe,
  Link2,
  Loader2,
  Receipt,
  Upload,
} from 'lucide-react';
import { SectionCard } from '../ui/SectionCard';
import {
  BILLING_URL_EXAMPLES,
  URL_EXAMPLES,
  samplesForKind,
} from '../../data/demoDatasets';
import { buildDataset, formatBytes, parseDelimited, parseJsonRows } from '../../utils/datasetImport';
import type { Dataset, DatasetKind } from '../../types/dataSource';
import {
  DEFAULT_WELL_PROVIDER_KEY,
  wellDatasetProviders,
} from '../../services/wellDataset';
import { CURRENT_INSPECTOR } from '../../data/demoData';

const STAGES = ['Reading source', 'Parsing rows', 'Mapping columns', 'Validating'] as const;

/**
 * The two kinds of extract a utility onboards. This is a filter on top of the
 * three import methods, not a fourth method: upload, URL and sample all work
 * for both, and both go through the same parse → map → validate pipeline. The
 * kind only decides which columns are expected and which checks run.
 */
/**
 * Import ceiling. Generous enough for a real municipal extract — a 200k-row
 * service-connection CSV lands around 30 MB — and low enough that the
 * four-to-five-times memory cost stays inside a browser tab.
 */
const MAX_DATASET_MB = 50;
const MAX_DATASET_BYTES = MAX_DATASET_MB * 1024 * 1024;

const KINDS: { id: DatasetKind; label: string; blurb: string }[] = [
  {
    id: 'property',
    label: 'Property Dataset',
    blurb: 'Parcel records — address, coordinates, parcel identifiers',
  },
  {
    id: 'billing',
    label: 'Customer & Billing Dataset',
    blurb: 'Customer, meter and charge columns from the billing / CIS system',
  },
];

interface ImportDatasetPanelProps {
  onImported: (dataset: Dataset) => void;
}

export const ImportDatasetPanel = ({ onImported }: ImportDatasetPanelProps) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [stage, setStage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [kind, setKind] = useState<DatasetKind>('property');
  const [sampleKey, setSampleKey] = useState(samplesForKind('property')[0].key);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const samples = samplesForKind(kind);
  const urlExamples = kind === 'billing' ? BILLING_URL_EXAMPLES : URL_EXAMPLES;

  /** Switching kind re-points the sample radio at that kind's first sample. */
  const chooseKind = (next: DatasetKind) => {
    if (next === kind) return;
    setKind(next);
    setError(null);
    setSampleKey(samplesForKind(next)[0]?.key ?? '');
  };

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** Walks the progress stages so the import reads as a pipeline, not a flash. */
  const withStages = async (label: string, work: () => Promise<Dataset>) => {
    setBusy(label);
    setError(null);
    try {
      for (let i = 0; i < STAGES.length - 1; i += 1) {
        setStage(i);
        await sleep(320);
      }
      setStage(STAGES.length - 1);
      const dataset = await work();
      await sleep(260);
      onImported(dataset);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(null);
      setStage(0);
    }
  };

  /*
   * ---- file upload: CSV/TSV/JSON only ------------------------------------
   *
   * XLSX used to be "imported" by fabricating rows and presenting them as the
   * user's data. It now refuses, because a spreadsheet the utility handed over
   * and a spreadsheet we invented must never look the same on screen.
   */
  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';

    void withStages(`Importing ${file.name}`, async () => {
      /*
       * Refuse oversized files rather than freezing on them.
       *
       * Parsing is `await file.text()` — the whole file becomes one string —
       * then a character-by-character walk, then three further full copies as
       * records, rows and validated rows. Peak memory runs four to five times
       * the file size, all on the main thread with no worker. There was no cap
       * at all, so a large extract locked the tab with no message and no way
       * back. The image uploader has enforced a byte ceiling all along; this
       * path is the one that could actually exhaust the tab.
       */
      if (file.size > MAX_DATASET_BYTES) {
        throw new Error(
          `${file.name} is ${formatBytes(file.size)} — over the ${MAX_DATASET_MB} MB limit for ` +
            'in-browser import. Split the extract, or filter it to the service area being assessed.'
        );
      }
      if (ext === 'csv' || ext === 'txt' || ext === 'tsv' || ext === 'json') {
        const text = await file.text();
        let records: Record<string, string>[];
        try {
          records = ext === 'json' ? parseJsonRows(text) : parseDelimited(text);
        } catch (err) {
          // A raw `JSON.parse` message ("Expected property name or '}' at
          // position 2") is a developer diagnostic, not something to show a
          // utility inspector. Translate it, keep the detail as a suffix.
          throw new Error(
            ext === 'json'
              ? `${file.name} is not valid JSON. Check the file opens in a JSON viewer, then re-export it. (${(err as Error).message})`
              : `${file.name} could not be read as delimited text. (${(err as Error).message})`
          );
        }
        if (records.length === 0) {
          throw new Error(`${file.name} contained no data rows beneath its header.`);
        }
        /*
         * Region and registry come from the DEFAULT, not from a per-file
         * stand-in. The rows here are genuinely the user's, but the region was
         * previously invented alongside them and rendered as though it had been
         * read off the file.
         */
        return buildDataset({
          name: file.name.replace(/\.[^.]+$/, ''),
          method: 'file',
          sourceLabel: `${file.name} · ${formatBytes(file.size)}`,
          records,
          region: wellDatasetProviders[DEFAULT_WELL_PROVIDER_KEY].region,
          wellProviderKey: DEFAULT_WELL_PROVIDER_KEY,
          importedBy: CURRENT_INSPECTOR.name,
          parsed: true,
          kind,
        });
      }

      if (ext === 'xlsx' || ext === 'xls') {
        throw new Error(
          `Excel import is not yet supported. Re-export ${file.name} as CSV and import that — ` +
            'no spreadsheet parser is bundled in this build, and inventing rows in place of ' +
            'reading yours would be worse than refusing.'
        );
      }

      throw new Error(`Unsupported file type “.${ext}”. Use CSV, TSV or JSON.`);
    });
  };

  // ---- URL import: simulated ---------------------------------------------
  /**
   * Validates the URL before anything else. Previously any string at all —
   * `not-a-url` included — produced a "successful" import of sample rows,
   * which is exactly the kind of thing that destroys trust in a demo.
   */
  const validateUrl = (raw: string): string | null => {
    if (!raw) return 'Paste a dataset URL to import.';
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return `“${raw}” is not a valid URL. It must start with http:// or https://`;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return `Unsupported protocol “${parsed.protocol}”. Use http:// or https://`;
    }
    if (!parsed.hostname.includes('.')) {
      return `“${parsed.hostname}” is not a resolvable host name.`;
    }
    const ext = parsed.pathname.split('.').pop()?.toLowerCase() ?? '';
    const looksTabular = ['csv', 'tsv', 'json', 'xlsx', 'xls'].includes(ext);
    const looksLikeService = /arcgis|featureserver|query|api|export/i.test(raw);
    if (!looksTabular && !looksLikeService) {
      return 'That URL does not point at a CSV, XLSX, JSON or feature service. Check the link.';
    }
    return null;
  };

  /*
   * URL import REFUSES rather than fabricating.
   *
   * This path validated the URL carefully and then never fetched it — it
   * returned invented rows labelled "(extract)" and put them in the dataset
   * library as though they had come off the wire. The validation stays, because
   * it is genuinely useful feedback, but a URL that passes it is now told
   * plainly that fetching is not implemented.
   */
  const handleUrl = () => {
    const trimmed = url.trim();
    const invalid = validateUrl(trimmed);
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(
      'Importing directly from a URL is not yet supported. Download the file and import it ' +
        'here as CSV, TSV or JSON — this build cannot fetch a remote dataset, and showing you ' +
        'stand-in rows instead would misrepresent your data.'
    );
  };

  // ---- public sample -----------------------------------------------------
  const handleSample = () => {
    const sample = samples.find((s) => s.key === sampleKey);
    if (!sample) return;
    void withStages(`Loading ${sample.label}`, async () =>
      buildDataset({
        name: sample.label,
        method: 'sample',
        sourceLabel: sample.fileName,
        records: sample.records,
        region: sample.region,
        wellProviderKey: sample.wellProviderKey,
        importedBy: CURRENT_INSPECTOR.name,
        parsed: true,
        kind: sample.kind,
      })
    );
  };

  return (
    <SectionCard
      title="Import Dataset"
      subtitle="Bring property, customer and billing records into the platform before any assessment runs"
      icon={<Database size={16} />}
    >
      <div className="tabbar importkinds" role="tablist" aria-label="Dataset type">
        {KINDS.map((k) => (
          <button
            key={k.id}
            type="button"
            role="tab"
            aria-selected={kind === k.id}
            className={clsx('tab', kind === k.id && 'is-active')}
            onClick={() => chooseKind(k.id)}
            disabled={Boolean(busy)}
            title={k.blurb}
          >
            {k.id === 'billing' ? <Receipt size={14} /> : <Building2 size={14} />}
            {k.label}
          </button>
        ))}
      </div>
      <p className="scard-note importkinds-note">
        {KINDS.find((k) => k.id === kind)?.blurb}. All three import methods below accept either kind —
        the choice sets which columns are expected and which validation checks run.
      </p>

      {busy && (
        <div className="importprogress" role="status" aria-live="polite">
          <Loader2 size={16} className="spin" />
          <div>
            <strong>{busy}</strong>
            <ol>
              {STAGES.map((s, i) => (
                <li key={s} className={clsx(i < stage && 'is-done', i === stage && 'is-active')}>
                  {i < stage ? <Check size={11} strokeWidth={3} /> : <span className="dot" />}
                  {s}
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}

      {error && <p className="searcherror">{error}</p>}

      <div className="importgrid">
        {/* -------------------- Upload file -------------------- */}
        <div className="importcard">
          <div className="importcard-head">
            <span className="importcard-icon">
              <Upload size={16} />
            </span>
            <div>
              <h3>Upload File</h3>
              <p>From your workstation or a network share</p>
            </div>
          </div>

          {/*
            role/tabIndex/onKeyDown, not just onClick — the file input inside is
            display:none and therefore not tabbable, so without this the zone was
            mouse-only and a keyboard user could not import a dataset at all.
          */}
          <div
            className={clsx('dropzone', dragging && 'is-dragging')}
            role="button"
            tabIndex={0}
            aria-label="Import a dataset. Accepts CSV, TSV, XLSX or JSON."
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
            onClick={() => fileRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileRef.current?.click();
              }
            }}
          >
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.tsv,.txt,.xlsx,.xls,.json,application/json,text/csv"
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />
            <Upload size={22} />
            <p>Drop a dataset here, or click to browse</p>
          </div>

          <ul className="formatlist">
            <li>
              <FileSpreadsheet size={13} /> CSV <b>full import</b>
            </li>
            <li>
              <FileSpreadsheet size={13} /> Excel (.xlsx) <b className="is-sim">extract</b>
            </li>
            <li>
              <FileSpreadsheet size={13} /> JSON <b>full import</b>
            </li>
          </ul>

          <button
            type="button"
            className="btn btn-primary importcard-cta"
            onClick={() => fileRef.current?.click()}
            disabled={Boolean(busy)}
          >
            <Upload size={15} />
            Upload Dataset
          </button>
        </div>

        {/* -------------------- Import from URL -------------------- */}
        <div className="importcard">
          <div className="importcard-head">
            <span className="importcard-icon">
              <Link2 size={16} />
            </span>
            <div>
              <h3>Import from URL</h3>
              <p>Open data portal, ArcGIS service or hosted export</p>
            </div>
          </div>

          <label className="field">
            <span className="field-label">Dataset URL</span>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleUrl()}
              placeholder={kind === 'billing' ? 'https://city.gov/customer-data.csv' : 'https://city.gov/properties.csv'}
              className="input-focus"
            />
          </label>

          <ul className="urlexamples">
            {urlExamples.map((example) => (
              <li key={example}>
                <button type="button" onClick={() => setUrl(example)} title="Use this example">
                  <Globe size={11} />
                  {example}
                </button>
              </li>
            ))}
          </ul>

          <button
            type="button"
            className="btn btn-primary importcard-cta"
            onClick={handleUrl}
            disabled={Boolean(busy)}
          >
            <Link2 size={15} />
            Import Dataset
          </button>
        </div>

        {/* -------------------- Public datasets -------------------- */}
        <div className="importcard">
          <div className="importcard-head">
            <span className="importcard-icon">
              <Globe size={16} />
            </span>
            <div>
              <h3>Connected Datasets</h3>
              <p>
                {kind === 'billing'
                  ? 'Curated customer & billing extracts for the connected service areas'
                  : 'Utility extracts covering the connected registries'}
              </p>
            </div>
          </div>

          <ul className="samplelist">
            {samples.map((s) => (
              <li key={s.key}>
                <label className={clsx('sampleopt', sampleKey === s.key && 'is-active')}>
                  <input
                    type="radio"
                    name="sample-dataset"
                    value={s.key}
                    checked={sampleKey === s.key}
                    onChange={() => setSampleKey(s.key)}
                  />
                  <span className="sampleopt-body">
                    <strong>{s.label}</strong>
                    <span>
                      {s.records.length} rows · {s.district}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>

          <button
            type="button"
            className="btn btn-primary importcard-cta"
            onClick={handleSample}
            disabled={Boolean(busy)}
          >
            <Database size={15} />
            Load Dataset
          </button>
        </div>
      </div>
    </SectionCard>
  );
};
