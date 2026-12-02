import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { measureAutoClean } from '../../core/auto-clean.mjs';
import { generateBreadboard } from '../../core/breadboard-generation.mjs';
import { validateLogicalBreadboard } from '../../core/logical-breadboard.mjs';
import { readProjectFile } from '../../core/project-file.mjs';
import { parseCDL, toCDL } from '../../core/project.mjs';
import { simulate } from '../../core/simulate.mjs';
import { betaCircuits, drivenProject, measureChecks } from './circuits.mjs';
import { betaReference } from './reference.mjs';

const configs = [['bb170', 'none'], ['bb400', 'continuous'], ['bb400', 'split'],
  ['bb830', 'continuous'], ['bb830', 'split']];
const modes = ['none', 'wires', 'full'];
const { values } = parseArgs({ options: { case: { type: 'string' }, out: { type: 'string' }, worker: { type: 'boolean' } } });

function generation(source, options) {
  const cpuStart = process.cpuUsage();
  const result = generateBreadboard(source, options);
  const cpu = process.cpuUsage(cpuStart);
  const sample = { ms: result.elapsedMs, cpuMs: (cpu.user + cpu.system) / 1000,
    peakRssBytes: process.resourceUsage().maxRSS * 1024 };
  const row = { status: result.status, issues: result.issues, search: result.search, ...sample };
  if (!result.ok) {
    assert.ok(!result.project && !result.junctions && !result.portHoles, 'Failed search exposed a partial result');
    return row;
  }
  const { junctions, portHoles, optimization } = result;
  const project = parseCDL(toCDL(result.project));
  const validation = validateLogicalBreadboard(source, project, { junctions, portHoles });
  const { crossings, overlaps, bodyHits, length } = measureAutoClean(project);
  const reopened = readProjectFile(JSON.stringify(project), { filename: 'layout.json' }).project;
  assert.deepEqual(reopened, project);
  return { ...row, geometry: { ...validation.metrics, crossings, overlaps, bodyHits, length },
    validation: { valid: validation.valid, physical: validation.physicalValid, copper: validation.equivalent,
      access: validation.accessValid, issues: validation.issues },
    junctions, portHoles, ...(optimization ? { optimization: { status: optimization.status, reason: optimization.reason,
      attempts: optimization.attempts.map(({ mode, reason, issues }) => ({ mode, reason, issues })) } } : {}) };
}

if (values.worker) {
  const { source, options } = JSON.parse(readFileSync(0, 'utf8'));
  console.log(JSON.stringify(generation(source, options)));
} else {
  const circuits = betaCircuits().filter(item => !values.case || item.id === values.case);
  if (!circuits.length) throw new Error(`Unknown Beta case ${values.case}`);
  const rows = [];
  const local = fileURLToPath(import.meta.url);
  for (const item of circuits) {
    const { id, category, cohort, analysis, source } = item;
    const start = performance.now();
    const result = simulate(drivenProject(item), analysis);
    const simulation = { mode: analysis.mode, frames: result.frames.length, ms: performance.now() - start,
      checks: measureChecks(item.checks, result), warnings: result.warnings };
    const references = Object.fromEntries(['continuous', 'split'].map(rails => {
      try {
        const { project, junctions, validation } = betaReference(source, rails);
        return [rails, { verified: validation.valid, jumperCount: project.wires.length, issues: validation.issues,
          junctions, portHoles: validation.portHoles, seats: project.parts.map(({ id, x, y, rotation }) => ({ id, x, y, rotation })) }];
      } catch (error) {
        return [rails, { verified: false, error: error.message }];
      }
    }));
    const layouts = [];
    for (const [boardType, rails] of configs) for (const mode of modes) {
      const options = { boardType, rails, optimization: { mode } };
      const child = spawnSync(process.execPath, [local, '--worker'], {
        input: JSON.stringify({ source, options }), timeout: 20_000, encoding: 'utf8', windowsHide: true
      });
      if (child.status !== 0) throw new Error(`${id}/${boardType}/${rails}/${mode}: ${child.error?.message ?? child.stderr}`);
      layouts.push({ boardType, rails, mode, ...JSON.parse(child.stdout) });
    }
    rows.push({ id, category, cohort, simulation, references, layouts });
    console.log(`Completed ${rows.length}/${circuits.length} · ${id}`);
  }
  const output = values.out ?? '.ohmwork/beta-results.json';
  mkdirSync(dirname(output), { recursive: true });
  const metadata = { node: process.version, os: platform(), arch: arch(), cpu: cpus()[0]?.model };
  writeFileSync(output, `{\n"environment":${JSON.stringify(metadata)},\n"rows":[\n${rows.map(row => JSON.stringify(row)).join(',\n')}\n]}\n`);
  console.log(`Saved ${output}`);
  if (rows.some(row => row.layouts.some(layout => layout.status === 'generated' && !layout.validation?.valid))) {
    console.error('A generated layout failed independent verification. See the saved report.');
    process.exitCode = 1;
  }
}
