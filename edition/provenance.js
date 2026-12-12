import {demand, item} from '../assessment/input.js';
import {edition} from './atlas.js';

export function archivedPlot(state, id, name) {
  const build = edition(state, id);
  const row = build.rows.find(candidate => candidate.id === name);
  demand(row, 'not_in_edition', '该成果不含此图斑', 404);
  const current = item(state.plots, name, '图斑');
  const later = current.visits.filter(observation => observation.day > row.observation.day);
  return {
    id, heading: build.heading, basedOn: build.basedOn, row,
    observationsAfter: later.map(visit => ({day: visit.day, result: visit.result, confidence: visit.confidence})),
  };
}

export function archivedUnion(state, id, name) {
  const build = edition(state, id);
  const row = build.rows.find(candidate => candidate.id === name && candidate.kind === 'union');
  demand(row, 'not_in_edition', '该成果不含此联合范围', 404);
  const members = row.members.map(member => {
    const plot = item(state.plots, member.id, '图斑');
    return {
      id: member.id, day: member.day,
      observationsAfter: plot.visits.filter(visit => member.day !== null && visit.day > member.day)
        .map(visit => ({day: visit.day, result: visit.result, confidence: visit.confidence})),
    };
  });
  return {id, heading: build.heading, basedOn: build.basedOn, row, members};
}

export function counts(data) {
  const result = {
    plots: data.rows.length, loss: 0, gain: 0, stable: 0, unresolved: 0,
    directObservations: 0, indirectObservations: 0,
  };
  for (const item of data.rows) {
    result[item.review.result]++;
    if (item.kind === 'union') {
      for (const member of item.members) {
        if (member.confidence === 'direct') result.directObservations++;
        else if (member.confidence === 'indirect') result.indirectObservations++;
      }
      continue;
    }
    if (item.observation.confidence === 'direct') result.directObservations++;
    else result.indirectObservations++;
  }
  return result;
}
