import { useRef, useState } from 'react';
import { clsx } from 'clsx';
import {
  Check,
  Database,
  FileSpreadsheet,
  Globe,
  Link2,
  Loader2,
  Upload,
} from 'lucide-react';
import { SectionCard } from '../ui/SectionCard';
import { SAMPLE_DATASETS, URL_EXAMPLES, simulatedRecordsFor } from '../../data/demoDatasets';
import { buildDataset, formatBytes, parseDelimited, parseJsonRows } from '../../utils/datasetImport';
import type { Dataset } from '../../types/dataSource';
import { CURRENT_INSPECTOR } from '../../data/demoData';

const STAGES = ['Reading source', 'Parsing rows', 'Mapping columns', 'Validating'] as const;

interface ImportDatasetPanelProps {
  onImported: (dataset: Dataset) => void;
}

export const ImportDatasetPanel = ({ onImported }: ImportDatasetPanelProps) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [stage, setStage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [sampleKey, setSampleKey] = useState(SAMPLE_DATASETS[0].key);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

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

  // ---- file upload: CSV/JSON parsed for real, XLSX simulated --------------
  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';

    void withStages(`Importing ${file.name}`, async () => {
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
        const sample = simulatedRecordsFor(file.name);
        return buildDataset({
          name: file.name.replace(/\.[^.]+$/, ''),
          method: 'file',
          sourceLabel: `${file.name} · ${formatBytes(file.size)}`,
          records,
          region: sample.region,
          wellProviderKey: sample.wellProviderKey,
          importedBy: CURRENT_INSPECTOR.name,
          parsed: true,
        });
      }

      if (ext === 'xlsx' || ext === 'xls') {
        // No XLSX parser is bundled, so the rows come from a stand-in. Flagged
        // via `parsed: false` and labelled in the validation panel.
        const sample = simulatedRecordsFor(file.name);
        return buildDataset({
          name: file.name.replace(/\.[^.]+$/, ''),
          method: 'file',
          sourceLabel: `${file.name} · ${formatBytes(file.size)}`,
          records: sample.records,
          region: sample.region,
          wellProviderKey: sample.wellProviderKey,
          importedBy: CURRENT_INSPECTOR.name,
          parsed: false,
        });
      }

      throw new Error(`Unsupported file type “.${ext}”. Use CSV, XLSX or JSON.`);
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

  const handleUrl = () => {
    const trimmed = url.trim();
    const invalid = validateUrl(trimmed);
    if (invalid) {
      setError(invalid);
      return;
    }
    void withStages(`Fetching ${trimmed}`, async () => {
      const sample = simulatedRecordsFor(trimmed);
      const fileName = trimmed.split('/').pop()?.split('?')[0] || 'remote-dataset';
      return buildDataset({
        // The name carries the simulation forward, so it stays visible in the
        // dataset library and on the validation panel, not just at import time.
        name: `${fileName.replace(/\.[^.]+$/, '') || 'Remote dataset'} (simulated)`,
        method: 'url',
        sourceLabel: trimmed,
        records: sample.records,
        region: sample.region,
        wellProviderKey: sample.wellProviderKey,
        importedBy: CURRENT_INSPECTOR.name,
        parsed: false,
      });
    });
  };

  // ---- public sample -----------------------------------------------------
  const handleSample = () => {
    const sample = SAMPLE_DATASETS.find((s) => s.key === sampleKey);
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
      })
    );
  };

  return (
    <SectionCard
      title="Import Dataset"
      subtitle="Bring property records into the platform before any assessment runs"
      icon={<Database size={16} />}
    >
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
              <FileSpreadsheet size={13} /> CSV <b>parsed</b>
            </li>
            <li>
              <FileSpreadsheet size={13} /> Excel (.xlsx) <b className="is-sim">simulated</b>
            </li>
            <li>
              <FileSpreadsheet size={13} /> JSON <b>parsed</b>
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
              placeholder="https://city.gov/properties.csv"
              className="input-focus"
            />
          </label>

          <ul className="urlexamples">
            {URL_EXAMPLES.map((example) => (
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
              <h3>Public Datasets</h3>
              <p>Curated samples covering the connected registries</p>
            </div>
          </div>

          <ul className="samplelist">
            {SAMPLE_DATASETS.map((s) => (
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
            Load Sample Dataset
          </button>
        </div>
      </div>
    </SectionCard>
  );
};
