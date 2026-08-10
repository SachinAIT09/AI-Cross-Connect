import { clsx } from 'clsx';
import { Check } from 'lucide-react';
import type { WorkflowStage } from '../../types/platform';

interface Step {
  stage: WorkflowStage;
  label: string;
  hint: string;
}

/**
 * The workflow spine.
 *
 * Workspace surfaces (queue, dashboard, data sources) are deliberately absent —
 * they are places you go, not steps you are in. "Search" was also removed: it
 * was never a phase of an assessment, only a way to reach one, and it now lives
 * in the global search overlay.
 */
const STEPS: Step[] = [
  { stage: 'overview', label: 'Property', hint: 'Record, billing & imagery' },
  { stage: 'processing', label: 'AI Assessment', hint: 'Image analysis & well registry' },
  { stage: 'assessment', label: 'Review', hint: 'Findings & determination' },
  { stage: 'report', label: 'Determination', hint: 'Risk & customer notice' },
];

interface WorkflowStepperProps {
  current: WorkflowStage;
  /** Stages the user may jump back to. */
  reachable: WorkflowStage[];
  onNavigate: (stage: WorkflowStage) => void;
}

export const WorkflowStepper = ({ current, reachable, onNavigate }: WorkflowStepperProps) => {
  const currentIndex = STEPS.findIndex((s) => s.stage === current);
  if (currentIndex === -1) return null;

  return (
    <nav className="stepper" aria-label="Assessment workflow">
      <ol>
        {STEPS.map((step, i) => {
          const done = i < currentIndex;
          const active = i === currentIndex;
          const canGo = reachable.includes(step.stage) && !active;

          return (
            <li
              key={step.stage}
              className={clsx('step', done && 'is-done', active && 'is-active', !canGo && !active && 'is-locked')}
            >
              <button
                type="button"
                onClick={() => canGo && onNavigate(step.stage)}
                disabled={!canGo}
                aria-current={active ? 'step' : undefined}
                // Only the active step renders its hint on screen, so the
                // tooltip carries it for the rest.
                title={canGo ? `Back to ${step.label} — ${step.hint}` : step.hint}
              >
                <span className="step-dot">{done ? <Check size={13} strokeWidth={3} /> : i + 1}</span>
                <span className="step-text">
                  <span className="step-label">{step.label}</span>
                  <span className="step-hint">{step.hint}</span>
                </span>
              </button>
              {i < STEPS.length - 1 && <span className="step-line" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
};
