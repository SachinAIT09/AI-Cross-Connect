import { useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { Building2, Crosshair, Hash, Loader2, MapPin, Search, X } from 'lucide-react';
import { AssessmentStatusBadge, RiskBadge } from './ui/StatusBadge';
import { useToast } from './ToastContext';
import { geocodeAddress } from '../services/geocode';
import type { PropertyRecord } from '../types/platform';
import { emptyBilling, emptyCisRecord, emptyConsumption, emptyCustomerAccount } from '../types/platform';

type SearchMode = 'address' | 'parcel' | 'coords';

const MODES: { id: SearchMode; label: string; icon: typeof MapPin; placeholder: string }[] = [
  { id: 'address', label: 'Address', icon: MapPin, placeholder: '1420 Riverside Drive, Fresno, CA' },
  { id: 'parcel', label: 'Parcel', icon: Hash, placeholder: 'APN 478-221-014' },
  { id: 'coords', label: 'Coordinates', icon: Crosshair, placeholder: '36.7378, -119.7871' },
];

function parseCoords(input: string): { lat: number; lng: number } | null {
  const parts = input.split(/[,\s]+/).filter(Boolean);
  if (parts.length !== 2) return null;
  const lat = Number(parts[0]);
  const lng = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function providerForCoords(lat: number, lng: number): string {
  if (lat > 48 && lng < -114) return 'bc_gwells';
  if (lat > 41.5 && lng > -80.5 && lng < -74) return 'on_wwis';
  if (lat < 28 && lng > -82.5) return 'fl_sfwmd';
  if (lat > 40 && lat < 45.2 && lng > -80 && lng < -71.5) return 'ny_dec';
  return 'ca_oswcr';
}

function adHocRecord(label: string, lat: number, lng: number): PropertyRecord {
  return {
    id: `adhoc-${lat.toFixed(5)}-${lng.toFixed(5)}`,
    address: label,
    parcelNumber: 'Not in parcel index',
    latitude: lat,
    longitude: lng,
    waterDistrict: 'Unassigned — confirm service area',
    serviceAccount: 'Not linked',
    propertyType: 'Unclassified',
    yearBuilt: null,
    lotSizeAcres: null,
    assessmentStatus: 'Not assessed',
    lastInspection: null,
    riskTier: null,
    wellProviderKey: providerForCoords(lat, lng),
    saved: false,
    imagery: { satellite: false, streetView: false, driveBy: 0 },
    cis: emptyCisRecord(),
    consumption: emptyConsumption(),
    // An ad-hoc coordinate lookup has no account behind it, so there is no
    // customer or billing record to show — only empty ones.
    customer: emptyCustomerAccount(),
    billing: emptyBilling(),
  };
}

interface GlobalSearchProps {
  open: boolean;
  onClose: () => void;
  properties: PropertyRecord[];
  onSelect: (property: PropertyRecord) => void;
  onCreateAdHoc: (property: PropertyRecord) => void;
}

/**
 * Global property lookup.
 *
 * Replaces the former Property Search *stage*. Finding one parcel is a lookup a
 * user performs occasionally — usually because a customer rang in — not a phase
 * of the assessment workflow. Making it a step implied the inspector's job
 * starts by guessing which property to open, when the work queue should be
 * telling them.
 */
export const GlobalSearch = ({
  open,
  onClose,
  properties,
  onSelect,
  onCreateAdHoc,
}: GlobalSearchProps) => {
  const [mode, setMode] = useState<SearchMode>('address');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<PropertyRecord[] | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { showToast } = useToast();

  useEffect(() => {
    if (open) {
      setQuery('');
      setResults(null);
      setError(null);
      // Focus after paint, or the overlay animation eats it.
      const t = setTimeout(() => inputRef.current?.focus(), 40);
      return () => clearTimeout(t);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // Live local matching as you type — the index is in memory, so there is no
  // reason to make the user press Enter for it.
  // Every term must appear somewhere, in any order — so "Riverside Fresno"
  // finds "1420 Riverside Drive, Fresno" rather than returning nothing.
  const localMatches = (() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return [];
    return properties
      .filter((p) => {
        const haystack = `${p.address} ${p.parcelNumber} ${p.serviceAccount} ${p.waterDistrict}`.toLowerCase();
        const squashed = haystack.replace(/\s+/g, '');
        return terms.every((t) => haystack.includes(t) || squashed.includes(t.replace(/\s+/g, '')));
      })
      .slice(0, 6);
  })();

  const runSearch = async () => {
    const trimmed = query.trim();
    setError(null);
    if (!trimmed) return;

    if (mode === 'coords') {
      const parsed = parseCoords(trimmed);
      if (!parsed) {
        setError('Use decimal degrees, e.g. 36.7378, -119.7871');
        return;
      }
      setResults([
        adHocRecord(`${parsed.lat.toFixed(5)}, ${parsed.lng.toFixed(5)}`, parsed.lat, parsed.lng),
      ]);
      return;
    }

    if (mode === 'parcel') {
      if (localMatches.length === 0) setError(`No parcel matching “${trimmed}” in the index.`);
      setResults(localMatches);
      return;
    }

    if (localMatches.length > 0) {
      setResults(localMatches);
      return;
    }

    setBusy(true);
    try {
      const hit = await geocodeAddress(trimmed);
      setResults([adHocRecord(hit.displayName, hit.latitude, hit.longitude)]);
      showToast(`Matched: ${hit.displayName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
      setResults([]);
    } finally {
      setBusy(false);
    }
  };

  const open_ = (p: PropertyRecord) => {
    if (p.id.startsWith('adhoc-')) onCreateAdHoc(p);
    else onSelect(p);
    onClose();
  };

  if (!open) return null;
  const shown = results ?? localMatches;

  return (
    <div className="gsearch-scrim" onClick={onClose} role="presentation">
      <div
        className="gsearch"
        role="dialog"
        aria-modal="true"
        aria-label="Find a property"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="gsearch-bar">
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setResults(null);
              setError(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && runSearch()}
            placeholder={MODES.find((m) => m.id === mode)!.placeholder}
            aria-label="Search properties"
          />
          {busy && <Loader2 size={16} className="spin" />}
          <button type="button" onClick={onClose} className="gsearch-close" aria-label="Close search">
            <X size={16} />
          </button>
        </div>

        <div className="gsearch-modes">
          {MODES.map((m) => {
            const Icon = m.icon;
            return (
              <button
                key={m.id}
                type="button"
                className={clsx('gsearch-mode', mode === m.id && 'is-active')}
                onClick={() => {
                  setMode(m.id);
                  setResults(null);
                  setError(null);
                  inputRef.current?.focus();
                }}
              >
                <Icon size={13} />
                {m.label}
              </button>
            );
          })}
          <span className="gsearch-hint">
            {mode === 'address'
              ? 'Falls back to a live geocode if the parcel is not indexed'
              : mode === 'coords'
                ? 'Decimal degrees, latitude first'
                : 'Matches the parcel index'}
          </span>
        </div>

        {error && <p className="gsearch-error">{error}</p>}

        <div className="gsearch-results">
          {shown.length === 0 ? (
            <p className="gsearch-empty">
              {query.trim()
                ? 'No local match — press Enter to search.'
                : 'Search by address, parcel number or coordinates.'}
            </p>
          ) : (
            shown.map((p) => (
              <button key={p.id} type="button" className="gsearch-row" onClick={() => open_(p)}>
                <span className="prow-icon">
                  <Building2 size={16} />
                </span>
                <span className="prow-body">
                  <span className="prow-address">{p.address}</span>
                  <span className="prow-meta">
                    <span className="mono">{p.parcelNumber}</span>
                    <span>{p.waterDistrict}</span>
                  </span>
                </span>
                <span className="prow-badges">
                  {p.riskTier && <RiskBadge tier={p.riskTier} />}
                  <AssessmentStatusBadge status={p.assessmentStatus} />
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
