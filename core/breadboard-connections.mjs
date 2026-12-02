const distance = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

export function linkedStripGroups(strips, links) {
  const groups = new Map([...strips].map(strip => [strip, [strip]]));
  for (const [a, b] of links) {
    const first = groups.get(a), second = groups.get(b);
    if (first === second) continue;
    for (const strip of second) groups.set(strip, first);
    first.push(...second);
  }
  return [...new Set(groups.values())];
}

function canReserve(strips, sockets, selected, links) {
  const members = strips.includes(selected) ? strips : [...strips, selected];
  if (members.length === 1) return true;
  if (!links?.length) {
    let free = 0;
    for (const strip of members) {
      const count = sockets[strip].length - Number(strip === selected);
      if (count < 1) return false;
      free += count;
    }
    return free >= 2 * (members.length - 1);
  }
  const groups = linkedStripGroups(members, links);
  if (groups.length === 1) return true;
  let free = 0;
  for (const group of groups) {
    const count = group.reduce((total, strip) => total + sockets[strip].length - Number(strip === selected), 0);
    if (count < 1) return false;
    free += count;
  }
  return free >= 2 * (groups.length - 1);
}

function connectStrips(strips, sockets, holes, links, color, wires, check) {
  if (strips.length < 2) return true;
  const groupFor = new Map(strips.map(strip => [strip, { strips: [strip], free: sockets[strip].length }]));
  let count = strips.length;
  if (links?.length) for (const [a, b] of links) {
    const first = groupFor.get(a), second = groupFor.get(b);
    if (first === second) continue;
    for (const strip of second.strips) groupFor.set(strip, first);
    first.strips.push(...second.strips);
    first.free += second.free;
    count--;
  }
  for (let groups = count; groups > 1; groups--) {
    let pair, cost = Infinity;
    for (const [index, a] of strips.entries()) {
      if (!sockets[a].length) continue;
      for (let i = index + 1; i < strips.length; i++) {
        check();
        const b = strips[i], first = groupFor.get(a), second = groupFor.get(b);
        if (!sockets[b].length || first === second || groups > 2 && first.free + second.free <= 2) continue;
        const span = distance(holes[sockets[a][0]], holes[sockets[b][0]]);
        if (span < cost) { pair = [a, b]; cost = span; }
      }
    }
    if (!pair) return false;
    const [a, b] = pair;
    let firstHole, secondHole, nearest = Infinity;
    for (const [i, left] of sockets[a].entries()) for (const [j, right] of sockets[b].entries()) {
      check();
      const span = distance(holes[left], holes[right]);
      if (span < nearest) { firstHole = i; secondHole = j; nearest = span; }
    }
    const [left] = sockets[a].splice(firstHole, 1), [right] = sockets[b].splice(secondHole, 1);
    const first = groupFor.get(a), second = groupFor.get(b);
    first.free += second.free - 2;
    for (const strip of second.strips) groupFor.set(strip, first);
    first.strips.push(...second.strips);
    wires.push({ id: `W${wires.length + 1}`, a: holes[left].id, b: holes[right].id, color, points: [] });
  }
  return true;
}

/** Complete a placement using fresh socket lists. Failed attempts leave the placement state intact. */
export function connectBreadboard({ geometry, logical, state, pinHoles, netFor, check }) {
  const { holes, strips, stripOf } = geometry;
  const sockets = strips.map(strip => strip.holes.filter(hole => !state.unavailable[hole]));
  const owners = state.owners.slice(), connected = state.netStrips.map(set => [...set].sort((a, b) => a - b));
  const junctions = new Map(), portHoles = new Map();

  function reserve(net, origin, allowNewStrip) {
    const { role } = logical.nets[net];
    const rail = role === 'power' ? '+' : role === 'ground' ? '-' : null;
    const members = connected[net];
    let choice, minimum = Infinity;
    for (const [index, strip] of strips.entries()) {
      check();
      const owned = owners[index] === net;
      if (!owned && (!allowNewStrip || owners[index] !== -1 || strip.rail && strip.rail !== rail)) continue;
      if (!sockets[index].length || !canReserve(members, sockets, index, state.links?.[net])) continue;
      const priority = allowNewStrip && rail && strip.rail === rail ? 0 : owned ? 1 : 2;
      for (const [socket, id] of sockets[index].entries()) {
        check();
        const hole = holes[id];
        const rank = priority * 5000 + Math.abs(hole.x - origin.x) + Math.abs(hole.y - origin.y);
        if (rank < minimum) { choice = { index, socket }; minimum = rank; }
      }
    }
    if (!choice) return;
    const { index, socket } = choice;
    const [id] = sockets[index].splice(socket, 1);
    if (owners[index] === -1) {
      owners[index] = net;
      members.push(index);
    }
    return id;
  }

  for (const id of logical.junctions) {
    const net = netFor.get('&' + id), anchor = connected[net][0];
    const origin = anchor === undefined ? { x: 0, y: 0 } : holes[strips[anchor].holes[0]];
    const hole = reserve(net, origin, true);
    if (hole === undefined) return { issue: { code: 'junction-hole-unavailable', subject: id, net } };
    junctions.set(id, hole);
  }
  for (const port of logical.ports) {
    if (port.pin.startsWith('&')) {
      portHoles.set(port.name, junctions.get(port.pin.slice(1)));
      continue;
    }
    const net = netFor.get(port.pin), pin = pinHoles.get(port.pin);
    const hole = reserve(net, holes[pin], false);
    if (hole === undefined) return { issue: { code: 'port-hole-unavailable', subject: port.name, net, strip: stripOf[pin] } };
    portHoles.set(port.name, hole);
  }

  const wires = [];
  for (const [net, members] of connected.entries()) {
    const { role } = logical.nets[net];
    const color = role === 'power' ? 'red' : role === 'ground' ? 'black' : 'green';
    if (!connectStrips(members, sockets, holes, state.links?.[net], color, wires, check)) {
      return { issue: { code: 'jumper-sockets-unavailable', net } };
    }
  }
  const toPhysicalIds = mapping => Object.fromEntries([...mapping].map(([name, index]) => [name, holes[index].id]));
  return { junctions: toPhysicalIds(junctions), portHoles: toPhysicalIds(portHoles), wires };
}
