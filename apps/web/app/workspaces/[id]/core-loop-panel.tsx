"use client";

import type { WorkspaceCard } from "@sandpilot/shared";
import {
  buildCoreLoopSteps,
  type CoreLoopTab
} from "./core-loop-model";

export type { CoreLoopTab };

type CoreLoopPanelProps = {
  activeTab: CoreLoopTab | "Agent" | "Activity";
  onSelectTab: (tab: CoreLoopTab) => void;
  workspace: WorkspaceCard;
};

export function CoreLoopPanel({
  activeTab,
  onSelectTab,
  workspace
}: CoreLoopPanelProps) {
  const hasContainer = Boolean(workspace.containerId);
  const isRunning = workspace.status === "RUNNING";
  const steps = buildCoreLoopSteps(workspace);

  return (
    <section className="core-loop-panel" aria-label="Core dogfood loop">
      <div className="core-loop-header">
        <div>
          <h2>Core loop</h2>
          <p>Run, edit, review, preview, and clean up this workspace.</p>
        </div>
        <span
          className={
            isRunning
              ? "status-pill status-running"
              : "status-pill status-creating"
          }
        >
          {isRunning ? "ready" : workspace.status.toLowerCase()}
        </span>
      </div>

      <div className="core-loop-steps">
        {steps.map((step, index) => {
          const action = step.action;

          return (
            <div
              className={`core-loop-step core-loop-step-${step.state}`}
              key={step.label}
            >
              <span className="core-loop-index">{index + 1}</span>
              <div>
                <strong>{step.label}</strong>
                <small>{step.detail}</small>
              </div>
              {action ? (
                <button
                  className={
                    activeTab === action ? "tiny-button active" : "tiny-button"
                  }
                  disabled={!hasContainer}
                  onClick={() => onSelectTab(action)}
                  type="button"
                >
                  Open
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
