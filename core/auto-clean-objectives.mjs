export const autoCleanObjectiveLabels=Object.freeze({
  crossings:'Wire crossings',length:'Wire length',bends:'Wire bends',overlaps:'Wire overlap',
  bodyHits:'Routes over components',diagonal:'Diagonal segments',alignment:'Grid alignment',
  displacement:'Component movement',footprint:'Component footprint',groupSpread:'Functional grouping',
  flow:'Signal flow',rails:'Power and ground',symmetry:'Symmetry',orientation:'Orientation',
  spacing:'Component spacing',parallel:'Parallel wire spacing',clearance:'Body clearance',
  excessDisplacement:'Long component moves'
});

export const autoCleanWeights=Object.freeze({
  crossings:3,length:5,bends:2.5,overlaps:5,bodyHits:5,diagonal:6,alignment:.6,displacement:.5,
  footprint:.5,groupSpread:.4,flow:.55,rails:.35,symmetry:.5,orientation:.35,spacing:.3,parallel:.15,clearance:.25,
  excessDisplacement:.55
});

const regressionDefaults={crossings:5,length:8,bends:10,overlaps:8};
export const autoCleanPresets=Object.freeze({
  balanced:{label:'Balanced',weights:{},thresholds:regressionDefaults},
  compact:{label:'Compact',weights:{length:9,footprint:3,displacement:1},thresholds:{...regressionDefaults,crossings:10,length:3}},
  readable:{label:'Readable',weights:{crossings:6,overlaps:8,bends:4,bodyHits:8,flow:1,rails:.65,parallel:.35},
    thresholds:{...regressionDefaults,crossings:2,overlaps:0}},
  minimal:{label:'Minimal Changes',weights:{displacement:7,excessDisplacement:6,footprint:0,alignment:.35},
    thresholds:{...regressionDefaults,length:5}}
});

function readOverrides(defaults,overrides,max,label) {
  const result={...defaults};
  for(const key of Object.keys(defaults)) {
    if(!Object.hasOwn(overrides,key))continue;
    const value=overrides[key];
    if(!Number.isFinite(value)||value<0||value>max)throw new Error(`Invalid Auto Clean ${label} for ${key}`);
    result[key]=value;
  }
  return result;
}

export function readObjectives(preset,weights,thresholds) {
  if(!Object.hasOwn(autoCleanPresets,preset))throw new Error('Invalid Auto Clean preset.');
  const settings=autoCleanPresets[preset];
  return {
    weights:readOverrides({...autoCleanWeights,...settings.weights},weights,10000,'weight'),
    thresholds:readOverrides(settings.thresholds,thresholds,100,'regression threshold')
  };
}

export function normalizeObjectives(objectives,before,parts,wires) {
  const reference={
    crossings:Math.max(4,Math.min(before.crossings,wires*3),wires/4),length:Math.max(100,before.length,wires*60),
    bends:Math.max(3,before.bends,wires*1.4),overlaps:Math.max(3,before.overlaps,wires/10),
    bodyHits:Math.max(1,before.bodyHits,wires/3),diagonal:Math.max(1,before.diagonal,wires/3),
    alignment:Math.max(4,before.alignment,parts*2),displacement:Math.max(60,parts*240),
    footprint:Math.max(5000,before.footprint),groupSpread:Math.max(100,before.groupSpread),
    flow:Math.max(25,before.flow,parts*30),rails:Math.max(25,before.rails,parts*18),
    symmetry:Math.max(25,before.symmetry,parts*22),orientation:Math.max(1,before.orientation,parts/4),
    spacing:Math.max(10,before.spacing,parts*12),parallel:Math.max(50,before.parallel,wires*15),
    clearance:Math.max(2,before.clearance,wires/3),excessDisplacement:Math.max(60,parts*120)
  };
  const weights=Object.fromEntries(Object.entries(objectives.weights).map(([key,weight])=>[key,weight/reference[key]]));
  const caps=Object.entries(objectives.thresholds).map(([key,percent])=>[key,
    before[key]+Math.max(before[key],key==='overlaps'?wires:0)*percent/100]);
  return {weights,withinThresholds:metrics=>{
    const cleared=Math.max(0,before.bodyHits-metrics.bodyHits);
    const straightened=before.bends===0?Math.max(0,before.diagonal-metrics.diagonal):0;
    const repaired=Math.max(0,before.collisions-metrics.collisions);
    return caps.every(([key,cap])=>{
      // A detour around a previously intersected component can take two extra corners.
      const allowance=objectives.thresholds[key]===0?0:key==='bends'?2*cleared+straightened+2*repaired:
        key==='length'?84*cleared+Math.min(before.length*.3,84*straightened)+42*repaired:0;
      return metrics[key]<=cap+allowance+1e-5;
    });
  }};
}
