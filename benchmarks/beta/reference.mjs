import { validateLogicalBreadboard } from '../../core/logical-breadboard.mjs';
import { inspectPhysicalPlacement } from '../../core/physical-placement.mjs';
import { buildNets, definition, newWire, parseCDL, toCDL } from '../../core/project.mjs';
import { boardIndex } from '../../core/prototyping.mjs';

// Lay out each package in its own columns and jumper all distinct strips on each logical net.
// These loose assembly references do not use the generator or its routing and scoring rules.
export function betaReference(source, rails) {
  const logical = parseCDL(source, { logical: true });
  const project = { ...structuredClone(logical), boards: [{ id: 'B', type: 'bb830', x: 0, y: 0, rotation: 0, rails, cuts: [] }],
    wires: [], junctions: [] };
  const { points } = boardIndex(project);
  let column = 2;
  for (const part of project.parts) {
    const model = definition(project, part.type);
    const first = model.pins[0];
    const dip = model.package?.startsWith('PDIP-');
    const hole = points.get(`@B.${dip ? 'E' : 'A'}${column}`);
    if (!hole) throw new Error('Reference packages exceed board width');
    part.x = hole.x - first.x;
    part.y = hole.y - first.y;
    column += dip ? model.pins.length / 2 + 1 : 6;
  }
  const junctions = Object.fromEntries(logical.junctions.map(({ id }, index) => [id, `@B.A${column + index}`]));
  const physicalEndpoint = pin => pin?.startsWith('&') ? junctions[pin.slice(1)] : pin;
  for (const row of [...project.labels, ...project.ports]) row.pin = physicalEndpoint(row.pin);
  for (const probe of project.probes) {
    probe.a = physicalEndpoint(probe.a);
    if (probe.b) probe.b = physicalEndpoint(probe.b);
  }
  const model = inspectPhysicalPlacement(project);
  const used = new Set([...model.occupants.keys(), ...Object.values(junctions)]);
  const bodies = [...model.parts.values()].map(part => part.body);
  function socket(strip) {
    const hole = strip.holes.find(({ x, y, id }) => !used.has(id) &&
      !bodies.some(body => body.left < x && body.right > x && body.top < y && body.bottom > y));
    if (!hole) throw new Error(`Reference strip ${strip.id} has no jumper socket`);
    used.add(hole.id);
    return hole.id;
  }
  for (const net of buildNets(logical).nets) {
    const strips = [...new Set(net.members.map(endpoint => {
      const hole = model.holes.get(physicalEndpoint(endpoint)) ?? model.holes.get(model.topology.touching.get(endpoint));
      if (!hole) throw new Error(`Unseated reference endpoint ${endpoint}`);
      return model.boards.get('B').strips.get(hole.strip);
    }))];
    for (let i = 1; i < strips.length; i++) newWire(project, socket(strips[i - 1]), socket(strips[i]));
  }
  const reopened = parseCDL(toCDL(project));
  const validation = validateLogicalBreadboard(source, reopened, { junctions, rebuildAccess: true });
  return { project: reopened, junctions, validation };
}
