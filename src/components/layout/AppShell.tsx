import { useEffect, useState } from 'react';
import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { Header } from '../Header';
import { Sidebar } from './Sidebar';
import { WorkflowStepper } from './WorkflowStepper';
import type { WorkflowStage } from '../../types/platform';
import { WORKSPACE_STAGES } from '../../types/platform';

interface AppShellProps {
  stage: WorkflowStage;
  /** See `HeaderProps.stageLabel` — overrides the topbar text for this stage. */
  stageLabel?: string;
  reachable: WorkflowStage[];
  onNavigate: (stage: WorkflowStage) => void;
  onNavigateAlways: (stage: WorkflowStage) => void;
  /**
   * Whether a specific property is currently loaded. The assessment stepper
   * implies "step N of this property's workflow" — showing it above the
   * Active Assessment / Determinations status hub (nothing loaded) makes no
   * sense, so it's hidden whenever there's no property to be a step through.
   */
  hasActiveProperty: boolean;
  onOpenSearch: () => void;
  children: ReactNode;
}

export const AppShell = ({
  stage,
  stageLabel,
  reachable,
  onNavigate,
  onNavigateAlways,
  hasActiveProperty,
  onOpenSearch,
  children,
}: AppShellProps) => {
  const [navOpen, setNavOpen] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);

  // `/` opens the property lookup, the way every GIS console does it. Ignored
  // while the user is typing, so it never hijacks a real slash.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement;
      const typing =
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement ||
        (el instanceof HTMLElement && el.isContentEditable);
      if (typing) return;
      e.preventDefault();
      onOpenSearch();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onOpenSearch]);

  return (
    <div className="app-shell">
      <Header
        stage={stage}
        stageLabel={stageLabel}
        onMenuToggle={() => setNavOpen((v) => !v)}
        onQuickSearch={onOpenSearch}
      />

      <div className={clsx('shell-grid', navCollapsed && 'is-collapsed')}>
        <Sidebar
          stage={stage}
          enabled={(s) => reachable.includes(s)}
          onNavigate={onNavigate}
          onNavigateAlways={onNavigateAlways}
          open={navOpen}
          onClose={() => setNavOpen(false)}
          collapsed={navCollapsed}
          onToggleCollapse={() => setNavCollapsed((v) => !v)}
        />

        <div className="shell-main">
          {!WORKSPACE_STAGES.includes(stage) && hasActiveProperty && (
            <div className="stepper-rail">
              <WorkflowStepper current={stage} reachable={reachable} onNavigate={onNavigate} />
            </div>
          )}
          <main className="page-wrap">{children}</main>
        </div>
      </div>
    </div>
  );
};
