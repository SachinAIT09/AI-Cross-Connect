import { clsx } from 'clsx';
import {
  ChevronsLeft,
  ChevronsRight,
  ClipboardCheck,
  Database,
  FileText,
  Inbox,
  LayoutDashboard,
  Lock,
  Settings,
  Users,
  Waves,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { WorkflowStage } from '../../types/platform';
import { CURRENT_INSPECTOR } from '../../data/demoData';

interface NavItem {
  id: string;
  label: string;
  icon: ReactNode;
  /** Stage this item routes to, or null when it is platform chrome only. */
  stage: WorkflowStage | null;
  /** Stages that should light this item up. */
  matches?: WorkflowStage[];
  /** Used when `stage` is not reachable yet but this one is. */
  fallback?: WorkflowStage;
  /**
   * Final destination when neither `stage` nor `fallback` is reachable yet.
   * An item carrying this is never locked — it always has somewhere to go.
   */
  alwaysAvailable?: WorkflowStage;
  /**
   * One-line descriptor under the label.
   *
   * "Assessment Queue" and "Dashboard" are adjacent ideas; nothing in either
   * word alone told a first-time user which held their work and which held
   * portfolio KPIs. Each therefore says what it contains.
   */
  hint?: string;
  /**
   * What the user must do before this item becomes available.
   *
   * A disabled item is one of two very different things, and conflating them
   * misleads: either the screen does not exist in this POC (`stage: null`), or
   * it exists but there is nothing to show yet. Items in the second group carry
   * this string so the tooltip can say what unlocks them instead of claiming
   * they were never built.
   */
  requires?: string;
}

const PRIMARY: NavItem[] = [
  // The queue leads the list and is the landing surface: the software tells the
  // inspector what to work on rather than asking them to guess an address.
  {
    id: 'queue',
    label: 'Assessment Queue',
    icon: <Inbox size={17} />,
    stage: 'queue',
    matches: ['queue'],
  },
  {
    id: 'dash',
    label: 'Dashboard',
    icon: <LayoutDashboard size={17} />,
    stage: 'dashboard',
    matches: ['dashboard'],
  },
  {
    id: 'datasources',
    label: 'Data Sources',
    icon: <Database size={17} />,
    stage: 'datasources',
    matches: ['datasources'],
  },
  {
    id: 'assess',
    label: 'Active Assessment',
    icon: <ClipboardCheck size={17} />,
    stage: 'assessment',
    // Once a property is open, this item points at the overview instead of
    // staying locked. Being on the overview *is* having an active assessment,
    // so showing the item greyed out while you stand on it was contradictory.
    fallback: 'overview',
    // With nothing open at all, this used to be locked — but it unlocked the
    // moment any property with findings was loaded, which read as arbitrary.
    // It's never locked now: with nothing open it shows every property
    // grouped by status instead (AssessmentIndexPage).
    alwaysAvailable: 'assessment',
    matches: ['overview', 'processing', 'assessment'],
  },
  {
    id: 'report',
    label: 'Determinations',
    icon: <FileText size={17} />,
    stage: 'report',
    alwaysAvailable: 'report',
    matches: ['report'],
  },
];

/**
 * Platform chrome carried over from the wider PowerConnect shell. Inert in this
 * POC — labelled rather than hidden, so the demo shows where the product grows
 * without implying these screens exist.
 */
const SECONDARY: NavItem[] = [
  { id: 'registry', label: 'Well Registries', icon: <Waves size={17} />, stage: null },
  { id: 'inspectors', label: 'Inspectors', icon: <Users size={17} />, stage: null },
  { id: 'settings', label: 'Settings', icon: <Settings size={17} />, stage: null },
];

interface SidebarProps {
  stage: WorkflowStage;
  enabled: (stage: WorkflowStage) => boolean;
  onNavigate: (stage: WorkflowStage) => void;
  /**
   * Bypasses `enabled`/`onNavigate`'s reachability gate entirely — used only
   * by items carrying `alwaysAvailable`, and only once neither their `stage`
   * nor `fallback` is reachable yet. Every other item's click still goes
   * through the normal gated `onNavigate`.
   */
  onNavigateAlways: (stage: WorkflowStage) => void;
  open: boolean;
  onClose: () => void;
  /** Desktop icon-rail mode. No effect on the mobile drawer — see index.css. */
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export const Sidebar = ({
  stage,
  enabled,
  onNavigate,
  onNavigateAlways,
  open,
  onClose,
  collapsed,
  onToggleCollapse,
}: SidebarProps) => {
  const renderItem = (item: NavItem) => {
    const active = item.matches?.includes(stage) ?? false;
    // Prefer the item's own stage; fall back to an earlier one that is already
    // reachable, so the item unlocks as soon as it means something.
    const gatedTarget =
      item.stage && enabled(item.stage)
        ? item.stage
        : item.fallback && enabled(item.fallback)
          ? item.fallback
          : null;
    // A final, ungated rung for items that should never be locked at all.
    const target = gatedTarget ?? item.alwaysAvailable ?? null;
    const usable = target !== null;
    // Two distinct kinds of unavailable: never built, versus built but nothing
    // to show yet. They must not look or read the same.
    const notBuilt = item.stage === null;
    const locked = !usable && !notBuilt;

    const title = notBuilt
      ? `${item.label} — available in the full platform`
      : locked
        ? `${item.label} — available once you ${item.requires ?? 'start an assessment'}`
        : item.label;

    return (
      <li key={item.id}>
        <button
          type="button"
          className={clsx(
            'navitem',
            active && 'is-active',
            notBuilt && 'is-inert',
            locked && 'is-locked'
          )}
          onClick={() => {
            if (!target) return;
            if (gatedTarget) onNavigate(gatedTarget);
            else onNavigateAlways(target);
            onClose();
          }}
          disabled={!usable}
          title={title}
        >
          <span className="navitem-icon">{item.icon}</span>
          <span className="navitem-text">
            <span className="navitem-label">{item.label}</span>
            {item.hint && <span className="navitem-hint">{item.hint}</span>}
          </span>
          {notBuilt && <span className="navitem-soon">Soon</span>}
          {locked && (
            <Lock size={12} className="navitem-lock" aria-label="Not available yet" />
          )}
        </button>
      </li>
    );
  };

  return (
    <>
      <div
        className={clsx('sidebar-scrim', open && 'is-open')}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className={clsx('sidebar', open && 'is-open', collapsed && 'is-collapsed')}>
        <button
          type="button"
          className="sidebar-collapse-btn"
          onClick={onToggleCollapse}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
        </button>

        <div className="sidebar-section">
          <p className="sidebar-heading">Workspace</p>
          <ul className="navlist">{PRIMARY.map(renderItem)}</ul>
        </div>

        <div className="sidebar-section">
          <p className="sidebar-heading">Administration</p>
          <ul className="navlist">{SECONDARY.map(renderItem)}</ul>
        </div>

        <div className="sidebar-foot">
          <div className="sidebar-user">
            <span className="sidebar-avatar" aria-hidden="true">
              {CURRENT_INSPECTOR.name.replace(/[^A-Z]/g, '').slice(0, 2)}
            </span>
            <div className="sidebar-userinfo">
              <strong>{CURRENT_INSPECTOR.name}</strong>
              <span>{CURRENT_INSPECTOR.badge}</span>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
};
