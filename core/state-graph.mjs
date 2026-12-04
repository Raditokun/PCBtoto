function walk(start,edges,work) {
  const reached = new Set(start);
  for (const node of reached) for (const edge of edges.get(node) ?? []) {
    work();
    reached.add(edge);
  }
  return reached;
}

function cycles(nodes,arcs,reverse,work) {
  const seen = new Set(), groups = [];
  for (const { id } of nodes) {
    if (seen.has(id)) continue;
    const backwards = walk([id],reverse,work);
    const connected = [...walk([id],arcs,work)].filter(node => backwards.has(node)).sort();
    for (const node of connected) seen.add(node);
    if (connected.length > 1 || arcs.get(id).includes(id)) groups.push(connected);
  }
  return groups;
}

export const encoding = (id,width) => width ? id.toString(2).padStart(width,'0') : '';

/** Derive geometry-independent edges and evaluate reachability under the declared input patterns. */
export function buildStateGraph(rows,width,clock,initial,allowed,labels,reachability,work) {
  const ids = Array.from({ length:2 ** width },(_,i) => encoding(i,width));
  const byState = new Map(ids.map(id => [id,[]]));
  const arcs = new Map(ids.map(id => [id,[]])), reverse = new Map(ids.map(id => [id,[]]));
  const edges = [], unresolvedRows = [];
  for (const row of rows) {
    work();
    byState.get(row.presentId).push(row);
    if (!row.valid) {
      unresolvedRows.push(row.index);
      continue;
    }
    const permitted = !allowed || allowed.has(row.inputId);
    edges.push({ from:row.presentId,to:row.nextId,event:clock.edge,input:row.inputId,permitted,
      outputsBefore:row.outputsBefore,outputsAfter:row.outputsAfter,rows:[row.index] });
    if (permitted) {
      arcs.get(row.presentId).push(row.nextId);
      reverse.get(row.nextId).push(row.presentId);
    }
  }
  const reached = reachability && initial ? walk([initial.state],arcs,work) : undefined;
  const incomplete = reached && unresolvedRows.some(index => reached.has(rows[index].presentId) &&
    (!allowed || allowed.has(rows[index].inputId)));
  const nodes = ids.map(id => {
    const stateRows = byState.get(id);
    const before = stateRows[0].outputsBefore;
    const uniform = stateRows.every(row => row.outputsBefore.every((value,i) => value === before[i]));
    const unresolved = stateRows.some(row => !row.valid && (!allowed || allowed.has(row.inputId)));
    return { id,bits:[...id].map(Number),...(Object.hasOwn(labels,id) ? { label:labels[id] } : {}),
      ...(uniform ? { outputsBefore:before } : {}), initial:initial?.state === id,
      reachability:reached?.has(id) ? 'reachable' : reached && !incomplete ? 'unreachable' : 'undetermined',
      terminal:!unresolved && arcs.get(id).every(next => next === id) };
  });
  const unknownOutputs = rows.some(row => row.outputsBefore.some(value => value !== 0 && value !== 1));
  const graph = { status:unresolvedRows.length ? 'partial' : 'verified',nodes,edges,unresolvedRows,
    outputBehavior:unknownOutputs ? 'undetermined' : nodes.every(node => node.outputsBefore) ? 'moore' : 'mealy',
    selfLoops:edges.filter(edge => edge.from === edge.to).map(edge => edge.rows[0]),
    cycles:cycles(nodes,arcs,reverse,work) };
  const reach = {
    status:!reachability ? 'disabled' : !initial ? 'undetermined' : incomplete ? 'indeterminate' : 'known',
    ...(initial ? { initial } : {}), ...(allowed ? { allowedInputs:[...allowed] } : {}),
    ...(reached ? { reachable:ids.filter(id => reached.has(id)), ...(incomplete ? {} : { unreachable:ids.filter(id => !reached.has(id)) }) } : {})
  };
  return { graph, reachability:reach };
}

export function verifyStateGraph(rows,graph,reachability,width,clock,allowed,work) {
  const tableIds = new Set(), states = new Set(rows.map(row => row.presentId));
  if (graph.nodes.length !== 2 ** width || graph.nodes.length !== states.size ||
    graph.nodes.some((node,index) => node.id !== encoding(index,width) || node.bits.join('') !== node.id ||
      node.initial !== (reachability.initial?.state === node.id))) return false;
  for (const edge of graph.edges) {
    work();
    const [index] = edge.rows;
    const row = rows[index];
    if (edge.rows.length !== 1 || tableIds.has(index) || !row?.valid || edge.event !== clock.edge ||
      row.presentId !== edge.from || row.nextId !== edge.to || !states.has(edge.to) || row.inputId !== edge.input ||
      edge.permitted !== (!allowed || allowed.has(row.inputId)) ||
      row.outputsBefore.some((value,i) => value !== edge.outputsBefore[i]) ||
      row.outputsAfter.some((value,i) => value !== edge.outputsAfter[i])) return false;
    tableIds.add(index);
  }
  if (rows.some(row => row.valid !== tableIds.has(row.index)) ||
    graph.unresolvedRows.join(',') !== rows.filter(row => !row.valid).map(row => row.index).join(',')) return false;
  const address = id => parseInt(id,2);
  const bit = id => 1n << BigInt(address(id));
  const adjacency = graph.nodes.map(() => 0n), unresolvedStates = new Set();
  for (const row of rows) {
    work();
    if (allowed && !allowed.has(row.inputId)) continue;
    if (row.valid) adjacency[address(row.presentId)] |= bit(row.nextId);
    else unresolvedStates.add(row.presentId);
  }
  if (graph.nodes.some(({ id,terminal }) =>
    terminal !== (!unresolvedStates.has(id) && (adjacency[address(id)] & ~bit(id))===0n))) return false;
  const loops = rows.filter(row => row.valid && row.presentId===row.nextId).map(row => row.index);
  if (loops.join(',')!==graph.selfLoops.join(',')) return false;
  // Independently verify cyclic groups by closing the table's direct adjacency bitsets.
  const closure=adjacency.slice();
  for (const [pivot,node] of graph.nodes.entries()) for (let i=0;i<closure.length;i++) {
    work();
    if (closure[i] & bit(node.id)) closure[i] |= closure[pivot];
  }
  const cyclic=[], assigned=new Set();
  for (const node of graph.nodes) {
    if (assigned.has(node.id) || !(closure[address(node.id)] & bit(node.id))) continue;
    const group=graph.nodes.filter(other => (closure[address(node.id)] & bit(other.id)) &&
      (closure[address(other.id)] & bit(node.id))).map(item => item.id);
    for (const id of group) assigned.add(id);
    cyclic.push(group);
  }
  if (JSON.stringify(cyclic)!==JSON.stringify(graph.cycles)) return false;
  if (!reachability.reachable) return graph.nodes.every(node => node.reachability === 'undetermined');
  // Cross-check the graph traversal with fixed-point closure over the original table rows.
  const reached = new Set([reachability.initial.state]);
  for (let pass = 0; pass < states.size; pass++) {
    const before = reached.size;
    for (const row of rows) {
      work();
      if (row.valid && reached.has(row.presentId) && (!allowed || allowed.has(row.inputId))) reached.add(row.nextId);
    }
    if (before === reached.size) break;
  }
  const unresolved = rows.some(row => !row.valid && reached.has(row.presentId) && (!allowed || allowed.has(row.inputId)));
  return reached.size === reachability.reachable.length && reachability.reachable.every(id => reached.has(id)) &&
    reachability.status === (unresolved ? 'indeterminate' : 'known') &&
    graph.nodes.every(node => node.reachability === (reached.has(node.id) ? 'reachable' : unresolved ? 'undetermined' : 'unreachable'));
}
