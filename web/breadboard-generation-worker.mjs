import { measureAutoClean } from '../core/auto-clean.mjs';
import { generateBreadboard } from '../core/breadboard-generation.mjs';
import { prepareLogicalBreadboard, terminalStripIssue, validateLogicalBreadboard } from '../core/logical-breadboard.mjs';
import { boardIndex, defaultRails } from '../core/prototyping.mjs';
import { toCDL } from '../core/project.mjs';
import { electricalChecks } from '../core/simulate.mjs';
import { verifiedBreadboard } from './breadboard-generation.mjs';

function preflight(source, { boardType, rails } = {}) {
  const { logical, components, issues, name } = prepareLogicalBreadboard(source, { boardType, rails, rejectPCBLayout: true });
  if (!components.length) issues.push({ code: 'empty-source' });
  if (issues.length === 0 && boardType) {
    const [board] = boardIndex({ boards: [{ id: 'B', type: boardType, x: 0, y: 0,
      rotation: 0, rails: rails ?? defaultRails(boardType) }] }).layouts;
    const terminals = board.holes.filter(hole => !hole.rail);
    const stripIssue = terminalStripIssue(logical, boardType, new Set(terminals.map(hole => hole.strip)).size);
    if (stripIssue) issues.push(stripIssue);
    const gapSpan = board.holes.find(hole => hole.row === 'F').y - board.holes.find(hole => hole.row === 'E').y;
    for (const part of components) {
      if (!part.boards.includes(boardType) || (part.kind === 'dip' && (gapSpan !== 57 || board.columns < part.pins.length / 2))) {
        issues.push({ code: 'no-legal-footprint-seat', subject: part.id, type: part.type });
      }
    }
  }
  return { ok: issues.length === 0, issues, name, count: components.length };
}

function metrics(routing, physical) {
  const { crossings, overlaps, bodyHits, length } = routing;
  return { crossings, overlaps, bodyHits, length, jumperCount: physical.jumperCount, occupiedArea: physical.occupiedArea };
}

export async function runBreadboardOperation(request, report = () => {}) {
  const { operation, source, options, project, mappings } = request;
  if (operation === 'verify') return validateLogicalBreadboard(source, project, mappings);
  if (operation === 'preflight') {
    try { return preflight(source, options); }
    catch (error) { return { ok: false, issues: [{ code: 'invalid-source', subject: error.message }] }; }
  }
  if (operation !== 'generate') throw new Error('Unknown breadboard operation');

  let lastPhase;
  const phase = (next = 'generation') => {
    if (next !== lastPhase) report(next);
    lastPhase = next;
    return false;
  };
  phase('generation');
  const result = generateBreadboard(source, { ...options, shouldCancel: phase });
  if (!result.ok) return { ok: false, status: result.status, issues: result.issues };
  phase('final-validation');
  const { junctions, portHoles, project: generated, optimization } = result;
  // Generate Only's core response predates strict access validation. Optimized responses already include it.
  const validation = result.validation.accessValid === true ? result.validation :
    validateLogicalBreadboard(source, generated, { junctions, portHoles });
  if (!verifiedBreadboard(validation)) {
    return { ok: false, status: 'internal-validation-failure', issues: validation.issues };
  }

  const logicalSource = typeof source === 'string' ? source : toCDL(source);
  // The persisted representation must verify too, since reopen uses the logical CDL snapshot.
  if (typeof source !== 'string') {
    const portable = validateLogicalBreadboard(logicalSource, generated, { junctions, portHoles });
    if (!verifiedBreadboard(portable)) return { ok: false, status: 'internal-validation-failure', issues: portable.issues };
  }
  const accepted = optimization?.attempts.find(attempt => attempt.reason === 'accepted');
  const baseline = accepted?.before ?? optimization?.attempts.find(attempt => attempt.before)?.before;
  const finalRouting = accepted?.candidate ?? baseline ?? measureAutoClean(generated);
  const final = metrics(finalRouting, validation.metrics);
  const warnings = electricalChecks(generated);
  return { ok: true, project: generated, junctions, portHoles, logicalSource,
    validation: { valid: validation.valid, physicalValid: validation.physicalValid,
      equivalent: validation.equivalent, accessValid: validation.accessValid },
    final, before: baseline ? metrics(baseline, { jumperCount: baseline.jumperCount ?? final.jumperCount,
      occupiedArea: baseline.occupiedArea ?? final.occupiedArea }) : null,
    optimization: optimization && { status: optimization.status, reason: optimization.reason, selectedMode: optimization.selectedMode },
    warnings: warnings.slice(0, 12), warningCount: warnings.length, elapsedMs: result.elapsedMs };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data }) => {
    try {
      const result = await runBreadboardOperation(data, phase => self.postMessage({ phase }));
      self.postMessage({ result });
    } catch (error) { self.postMessage({ error: error.message }); }
  };
}
