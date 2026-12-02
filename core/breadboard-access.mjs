const tolerance = .01;

/** Verify or rebuild access using the same copper partition verified by V4.0. */
export function verifyBreadboardAccess(logical, model, copper, junctions, preferred = {}, rebuild = false) {
  if (!preferred || typeof preferred !== 'object' || Array.isArray(preferred)) {
    return { issues: [{ code: 'invalid-port-mapping' }] };
  }
  const issues = [], assigned = new Map(), pending = [];
  const reserved = new Set(junctions.values());
  const bodies = [...model.parts.values()].map(part => part.body);
  const available = hole => hole && !model.occupants.has(hole.id) && !bodies.some(body =>
    hole.x > body.left + tolerance && hole.x < body.right - tolerance &&
    hole.y > body.top + tolerance && hole.y < body.bottom - tolerance);
  for (const [id, socket] of junctions) {
    if (!available(model.holes.get(socket))) issues.push({ code: 'protected-junction-unavailable', subject: id.slice(1), hole: socket });
  }
  const portNames = new Set(logical.ports.map(port => port.name));
  if (!rebuild) for (const name of Object.keys(preferred)) {
    if (!portNames.has(name)) issues.push({ code: 'unknown-port-mapping', subject: name });
  }

  for (const { name, pin } of logical.ports) {
    const previous = Object.hasOwn(preferred, name) ? preferred[name] : undefined;
    if (pin.startsWith('&')) {
      const socket = junctions.get(pin);
      if (!rebuild && previous !== socket) issues.push({ code: 'stale-port-hole', subject: name, hole: previous });
      assigned.set(name, socket);
      continue;
    }
    const net = copper.pinNet.get(pin);
    const socket = model.holes.get(previous);
    if (socket && copper.pinNet.get(socket.id) === net && !reserved.has(socket.id) && available(socket)) {
      assigned.set(name, socket.id);
      reserved.add(socket.id);
    } else if (rebuild) pending.push({ name, pin, net });
    else issues.push({ code: 'stale-port-hole', subject: name, hole: previous });
  }
  for (const { name, pin, net } of pending) {
    const origin = model.holes.get(copper.touching.get(pin));
    let winner, best = Infinity;
    for (const member of net.members) {
      const socket = model.holes.get(member);
      if (!available(socket) || reserved.has(member)) continue;
      const score = (socket.x - origin.x) ** 2 + (socket.y - origin.y) ** 2;
      if (score < best || score === best && member < winner) { winner = member; best = score; }
    }
    if (winner === undefined) issues.push({ code: 'port-access-unavailable', subject: name });
    else {
      assigned.set(name, winner);
      reserved.add(winner);
    }
  }
  if (issues.length) return { issues };
  const portHoles = Object.fromEntries(logical.ports.map(({ name }) => [name, assigned.get(name)]));
  return { issues, portHoles, reboundPorts: Object.keys(portHoles).filter(name => preferred[name] !== portHoles[name]) };
}
