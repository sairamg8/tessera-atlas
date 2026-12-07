import { useMemo } from "react";
import { Flame, Sun, Target } from "lucide-react";
import type { FocusSession, Workspace } from "@tessera/core";
import {
  computePeakFocusWindow,
  computePlanAccuracyPercent,
  computeWorkspaceBreakdown,
  detectFlowBlocks
} from "@tessera/core";
import { useLocalDayKey } from "../hooks/useLocalDayKey";

interface FocusIntelligenceGridProps {
  sessions: FocusSession[];
  workspaces: Workspace[];
  selectedDateIso?: string | null;
}

export function FocusIntelligenceGrid({ sessions, workspaces, selectedDateIso = null }: FocusIntelligenceGridProps) {
  const dayKey = useLocalDayKey();
  const peak = useMemo(() => computePeakFocusWindow(sessions, { minSessions: 3 }), [sessions]);
  const planAccuracy = useMemo(() => computePlanAccuracyPercent(sessions), [sessions]);
  const flow = useMemo(() => detectFlowBlocks(sessions), [sessions]);
  const breakdown = useMemo(
    () => computeWorkspaceBreakdown(sessions, workspaces, selectedDateIso ? undefined : { days: 7 }),
    [sessions, workspaces, selectedDateIso, dayKey]
  );

  return (
    <div className="river-intel-stack">
      <div className="river-intel-grid">
        <div className="river-intel-card">
          <div className="river-metric-label">
            <Sun size={14} />
            <span>Peak Focus Window</span>
          </div>
          {peak ? (
            <>
              <div className="river-metric-value">{peak.formattedRange}</div>
              <div className="river-metric-hint">
                {peak.totalMinutes}m logged in your sharpest 2h window ({peak.sessionCount} sessions)
              </div>
            </>
          ) : (
            <>
              <div className="river-metric-value muted">Calibrating…</div>
              <div className="river-metric-hint">
                Complete {Math.max(1, 3 - sessions.length)} more focus{" "}
                {Math.max(1, 3 - sessions.length) === 1 ? "session" : "sessions"} to unlock your circadian peak
              </div>
            </>
          )}
        </div>

        <div className="river-intel-card">
          <div className="river-metric-label">
            <Target size={14} />
            <span>Plan Accuracy</span>
          </div>
          {planAccuracy !== null ? (
            <>
              <div className="river-metric-value">{planAccuracy}%</div>
              <div className="river-progress-track" aria-hidden="true">
                <div
                  className="river-progress-fill"
                  style={{ transform: `scaleX(${Math.max(0.04, Math.min(1, planAccuracy / 100))})` }}
                />
              </div>
              <div className="river-metric-hint">Actual deep work vs. planned block target</div>
            </>
          ) : (
            <>
              <div className="river-metric-value muted">—</div>
              <div className="river-metric-hint">Start a focus block to track planned-vs-actual drift</div>
            </>
          )}
        </div>

        <div className="river-intel-card">
          <div className="river-metric-label">
            <Flame size={14} />
            <span>Deep Flow Blocks</span>
          </div>
          <div className="river-metric-value">
            {flow.blockCount > 0 ? `${flow.blockCount} ${flow.blockCount === 1 ? "block" : "blocks"}` : "0 blocks"}
          </div>
          <div className="river-metric-hint">
            {flow.totalFlowMinutes > 0
              ? `${flow.totalFlowMinutes}m chained (consecutive sessions ≤15m apart)`
              : "Chain 2+ sessions within 15m in the same workspace to spark a Flow Block"}
          </div>
        </div>
      </div>

      {breakdown.length > 0 && (
        <div className="river-intel-card river-ws-mix-card">
          <div className="river-card-header" style={{ marginBottom: 8 }}>
            <h3 className="river-card-title">
              {selectedDateIso ? `Focus Mix on ${selectedDateIso}` : "7-Day Focus Mix by Workspace"}
            </h3>
          </div>
          <div className="river-ws-mix-list">
            {breakdown.map((stat) => (
              <div key={stat.workspaceId} className="river-ws-mix-row">
                <div className="river-ws-mix-meta">
                  <span>
                    {stat.icon} {stat.name}
                  </span>
                  <span className="river-ws-mix-num">
                    {stat.minutes}m · {stat.sharePercent}%
                  </span>
                </div>
                <div className="river-progress-track">
                  <div
                    className="river-progress-fill"
                    style={{
                      transform: `scaleX(${Math.max(0.04, Math.min(1, stat.sharePercent / 100))})`,
                      background: stat.colorHex
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
