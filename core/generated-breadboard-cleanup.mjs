import { autoClean } from './auto-clean.mjs';
import { autoCleanBreadboard } from './breadboard-auto-clean.mjs';
import { validateLogicalBreadboard } from './logical-breadboard.mjs';
import { validatePhysicalPlacement } from './physical-placement.mjs';

const effortTime = { quick: 550, balanced: 850, deep: 1200 };
const routeTime = 350;

export function readGenerationCleanup(value) {
  if (value === undefined) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid generation optimization settings');
  const { mode = 'none', preset = 'readable', effort = 'balanced', limits = {}, ...settings } = value;
  if (!['none', 'wires', 'full'].includes(mode)) throw new Error('Invalid generation optimization mode');
  if (mode === 'none') return null;
  if (!Object.hasOwn(effortTime, effort)) throw new Error('Invalid Auto Clean effort');
  if (!limits || typeof limits !== 'object' || Array.isArray(limits)) throw new Error('Invalid Auto Clean limits');
  const timeMs = limits.timeMs ?? (mode === 'wires' ? routeTime : effortTime[effort]);
  if (!Number.isInteger(timeMs) || timeMs < 1 || timeMs > 4500) throw new Error('Invalid Auto Clean time limit');
  return { mode, preset, effort, limits, settings, timeMs };
}

function regressionIssues(physical, before, after) {
  const issues = [];
  const { before: original, after: candidate } = physical;
  const jumperAllowance = Math.min(2, Math.ceil(original.jumperCount * .1));
  const removedOverlaps = before.overlaps - after.overlaps;
  const areaAllowance = removedOverlaps >= Math.max(2, before.overlaps / 2) ? .25 : .15;
  if (candidate.jumperCount > original.jumperCount + jumperAllowance) issues.push({ code: 'jumper-count-regression' });
  if (candidate.occupiedArea > original.occupiedArea + Math.max(400, original.occupiedArea * areaAllowance)) {
    issues.push({ code: 'occupied-area-regression' });
  }
  if (after.overlaps > before.overlaps) issues.push({ code: 'wire-overlap-regression' });
  if (after.bodyHits > before.bodyHits) issues.push({ code: 'component-body-regression' });
  if (after.length > before.length + Math.max(38, before.length * .4)) issues.push({ code: 'wire-length-regression' });
  return issues;
}

/** Check an Auto Clean proposal against the untouched baseline. The caller owns its fallback. */
export function verifyGeneratedCleanup(source, initial, proposal, { checkpoint = () => {}, stages = {} } = {}) {
  let started = performance.now();
  checkpoint('physical-validation');
  const physical = validatePhysicalPlacement(initial.project, proposal.project);
  stages.physicalValidationMs = (stages.physicalValidationMs ?? 0) + performance.now() - started;
  checkpoint('physical-validation');
  if (!physical.valid || !physical.equivalent) return { reason: 'physical-validation', issues: physical.issues };

  started = performance.now();
  checkpoint('final-validation');
  const { portHoles, reboundPorts, ...validation } = validateLogicalBreadboard(source, proposal.project, {
    junctions: initial.junctions, portHoles: initial.portHoles, rebuildAccess: true
  });
  stages.logicalValidationMs = (stages.logicalValidationMs ?? 0) + performance.now() - started;
  checkpoint('final-validation');
  if (!validation.valid) return { reason: validation.accessValid === false ? 'protected-access' : 'logical-validation',
    issues: validation.issues };

  started = performance.now();
  const issues = regressionIssues(physical, proposal.before, proposal.after);
  stages.selectionMs = (stages.selectionMs ?? 0) + performance.now() - started;
  if (issues.length) return { reason: 'regression-limit', issues };
  return { value: { project: proposal.project, junctions: initial.junctions, portHoles, validation },
    physical, reboundPorts };
}

class CleanupStopped extends Error {}

/** Run the existing optimizers within the time left after generation. */
export function optimizeGeneratedBreadboard(source, initial, config, { deadline, signal, shouldCancel, stages }) {
  const end = Math.min(deadline, performance.now() + config.timeMs);
  const reserve = Math.min(80, Math.ceil((end - performance.now()) * .16));
  const attempts = [];
  const fallbackReason = () => attempts.find(attempt => attempt.reason !== 'no-improvement')?.reason ?? 'no-improvement';
  const requested = { mode: config.mode, preset: config.preset, effort: config.effort };
  const result = (reason, extra = {}, value = initial) => ({ value, optimization: {
    ...requested, status: extra.selectedMode ? 'accepted' : 'fallback', reason, attempts, stages, ...extra
  } });
  const isCancelled = stage => signal?.aborted || shouldCancel?.(stage);
  const checkpoint = stage => {
    if (isCancelled(stage)) throw new CleanupStopped('cancelled');
    if (performance.now() >= end) throw new CleanupStopped('time-budget');
  };
  let phase = 'optimization';
  const modes = config.mode === 'full' ? ['full', 'wires'] : ['wires'];
  try {
    for (const mode of modes) {
      phase = 'optimization';
      checkpoint(phase);
      const remaining = Math.floor(end - performance.now() - reserve);
      if (remaining < 1) return result('time-budget');
      const limits = mode === config.mode ? config.limits : {};
      const timeMs = Math.max(1, Math.floor(remaining * (mode === 'full' ? .82 : 1)));
      const started = performance.now();
      const engine = mode === 'full' ? autoCleanBreadboard : autoClean;
      const report = { mode };
      attempts.push(report);
      let proposal;
      try {
        proposal = engine(initial.project, { ...config.settings, mode, view: 'breadboard', preset: config.preset,
          effort: config.effort, limits: { ...limits, timeMs }, signal, shouldCancel: () => isCancelled(phase) });
      } catch (error) {
        if (isCancelled(phase)) throw new CleanupStopped('cancelled');
        report.reason = 'optimizer-error';
        report.issues = [{ code: 'optimizer-error', subject: error.message }];
        return result(report.reason);
      } finally {
        report.elapsedMs = performance.now() - started;
        stages.optimizationMs = (stages.optimizationMs ?? 0) + report.elapsedMs;
      }
      Object.assign(report, { engineStatus: proposal.status, engineReason: proposal.reason, search: proposal.search,
        before: proposal.before, candidate: proposal.changed ? proposal.after : null, moved: proposal.moved ?? 0 });
      checkpoint(phase);
      if (proposal.status === 'cancelled') throw new CleanupStopped('cancelled');
      if (proposal.status === 'limited' || report.elapsedMs >= timeMs) {
        report.reason = report.elapsedMs >= timeMs ? 'time-budget' : 'search-limit';
        return result(report.reason);
      }
      if (proposal.status !== 'improved' || !proposal.changed) {
        report.reason = proposal.status === 'rejected' ? 'engine-rejected' : 'no-improvement';
        continue;
      }
      const verified = verifyGeneratedCleanup(source, initial, proposal, { stages, checkpoint: stage => {
        phase = stage;
        checkpoint(stage);
      } });
      checkpoint(phase);
      if (verified.value) {
        report.reason = 'accepted';
        return result(null, { selectedMode: mode, reboundPorts: verified.reboundPorts,
          physicalVerified: true, logicalVerified: true }, verified.value);
      }
      report.reason = verified.reason;
      report.issues = verified.issues;
    }
    return result(fallbackReason());
  } catch (error) {
    const reason = error instanceof CleanupStopped ? error.message : 'optimizer-error';
    const attempt = attempts.at(-1);
    if (attempt) {
      attempt.reason = reason;
      if (!(error instanceof CleanupStopped)) attempt.issues = [{ code: reason, subject: error.message }];
    }
    if (reason === 'cancelled') return { cancelled: true, optimization: {
      ...requested, status: 'cancelled', reason, phase, attempts, stages } };
    return result(reason);
  }
}
