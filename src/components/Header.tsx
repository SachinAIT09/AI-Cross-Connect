import { Bell, Building2, ChevronDown, Globe, Menu, Moon, Search, Settings, Sun } from 'lucide-react';
import { STAGE_TITLES } from '../types/platform';
import type { WorkflowStage } from '../types/platform';
import { useTheme } from './ThemeContext';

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

export const Header = ({ stage, stageLabel, onMenuToggle, onQuickSearch }: HeaderProps) => {
  const { theme, toggleTheme } = useTheme();

  return (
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

      {/*
        Platform chrome, carried over so this module looks native inside the
        PowerConnect shell. Inert here — this POC has no multi-company
        switching, i18n, notifications, settings, or auth, so each of these
        is a real dropdown-styled control (so it reads as a functioning
        header, not a placeholder) but does nothing beyond its tooltip.
      */}
      <button
        type="button"
        className="topselect hidden lg:flex"
        title="Company switcher (not wired up in this POC)"
      >
        <Building2 size={14} />
        <span>Powerconnect AI Admin</span>
        <ChevronDown size={13} />
      </button>

      <span className="topdivider hidden sm:block" aria-hidden="true" />

      <button
        type="button"
        className="topselect"
        title="Language (not wired up in this POC)"
      >
        <Globe size={14} />
        <span>EN</span>
        <ChevronDown size={13} />
      </button>

      {/*
        The one control in this cluster that actually does something. It
        therefore carries a real tooltip rather than the "(not wired up in
        this POC)" suffix the inert chrome around it uses.
      */}
      <button
        type="button"
        className="topicon"
        onClick={toggleTheme}
        title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        aria-pressed={theme === 'light'}
      >
        {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        <span className="sr-only">
          {theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        </span>
      </button>

      <button type="button" className="topicon" title="Notifications (not wired up in this POC)">
        <Bell size={15} />
        <span className="sr-only">Notifications</span>
      </button>
      <button type="button" className="topicon" title="Settings (not wired up in this POC)">
        <Settings size={15} />
        <span className="sr-only">Settings</span>
      </button>
      <button
        type="button"
        className="topavatar-btn"
        title="PowerConnect.AI account (not wired up in this POC)"
      >
        <span className="topavatar" aria-hidden="true">
          PC
        </span>
        <ChevronDown size={13} className="hidden sm:block" />
      </button>
    </div>
  </header>
  );
};
