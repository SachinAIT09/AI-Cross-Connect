import { Bell, Building2, Menu, Search, Settings } from 'lucide-react';
import { STAGE_TITLES } from '../types/platform';
import type { WorkflowStage } from '../types/platform';

interface HeaderProps {
  stage: WorkflowStage;
  /**
   * Overrides `STAGE_TITLES[stage]` — needed because `'assessment'`/`'report'`
   * now render two different things: the real page once a property with
   * findings is loaded, or the always-available status hub before that. The
   * stage id can't tell those apart; the page itself knows which is showing.
   */
  stageLabel?: string;
  onMenuToggle: () => void;
  onQuickSearch: () => void;
}

export const Header = ({ stage, stageLabel, onMenuToggle, onQuickSearch }: HeaderProps) => (
  <header className="topbar">
    <div className="brand">
      <button
        type="button"
        className="topicon topicon-menu"
        onClick={onMenuToggle}
        aria-label="Toggle navigation"
      >
        <Menu size={17} />
      </button>

      {/* On-dark lockup: the wordmark is white, so it needs this gradient behind it. */}
      <img src="/powerconnect-logo.png" alt="PowerConnect.AI" width={2560} height={640} />

      <span className="topdivider hidden md:block" aria-hidden="true" />
      <span className="topmodule hidden md:flex">
        Cross-Connection Control
        <span className="topmodule-stage">{stageLabel ?? STAGE_TITLES[stage]}</span>
      </span>
    </div>

    <div className="topmeta">
      {/* Jumps to Property Search — the one piece of top-bar chrome that is wired. */}
      <button type="button" className="topsearch" onClick={onQuickSearch}>
        <Search size={14} />
        <span>Search properties</span>
        <kbd>/</kbd>
      </button>

      <span className="hidden lg:flex items-center gap-1.5">
        <Building2 size={15} />
        Powerconnect AI Admin
      </span>

      <span className="topdivider hidden sm:block" aria-hidden="true" />

      {/*
        Platform chrome, carried over so this module looks native inside the
        PowerConnect shell. Inert here — this POC has no notifications, settings
        or auth, so there is deliberately no unread badge and no named user.
      */}
      <button type="button" className="topicon" title="Notifications (not wired up in this POC)">
        <Bell size={15} />
        <span className="sr-only">Notifications</span>
      </button>
      <button type="button" className="topicon" title="Settings (not wired up in this POC)">
        <Settings size={15} />
        <span className="sr-only">Settings</span>
      </button>
      <span className="topavatar" title="PowerConnect.AI" aria-hidden="true">
        PC
      </span>
    </div>
  </header>
);
