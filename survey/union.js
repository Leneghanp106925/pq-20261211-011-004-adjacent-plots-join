import {plots, adjacent} from '../imagery/region.js';
import {demand, item, word} from '../assessment/input.js';
import {currentReview, currentVisit, stage} from '../survey/records.js';

function memberIds(value) {
  demand(Array.isArray(value) && value.length === 2 && new Set(value).size === 2,
    'invalid_selection', '联合范围须选择两块不同的相邻图斑', 422);
  return value.map(id => item(plots, id, '图斑').id);
}

function sortedKey(ids) {
  return [...ids].sort().join('+');
}

function sourceEditions(state, id) {
  return Object.values(state.editions)
    .filter(edition => edition.rows.some(row => row.id === id))
    .map(edition => edition.id).sort((left, right) => right.localeCompare(left));
}

export function joinPlots(state, input, at) {
  const ids = memberIds(input.plots);
  const shapes = ids.map(id => plots[id]);
  demand(adjacent(shapes[0], shapes[1]), 'not_adjacent', '两块图斑不相邻，不能登记联合范围', 422);
  const key = sortedKey(ids);
  demand(!Object.values(state.unions).some(union => sortedKey(union.members.map(member => member.id)) === key),
    'already_joined', '这两块图斑的联合范围已登记', 409);
  const members = ids.map(id => {
    const plot = state.plots[id];
    const sources = sourceEditions(state, id);
    demand(sources.length, 'missing_signed', '该图斑还没有已签发成果，不能进入联合范围', 409, {plot: id});
    return {
      id, revision: plot.revision, stage: stage(plot),
      result: currentReview(plot)?.result ?? null, sources,
    };
  });
  const id = 'U-' + String(state.nextUnion++).padStart(3, '0');
  state.unions[id] = {
    id, name: word(input.name, '联合范围名称', 60), members,
    direction: shapes[0].y === shapes[1].y ? 'horizontal' : 'vertical',
    review: null, history: [{kind: 'join', at, members: ids}],
  };
  return {union: id};
}

export function unionReviewCurrent(state, union) {
  if (!union.review) return false;
  return union.review.signature.every(([id, revision, result]) => {
    const plot = state.plots[id];
    const review = currentReview(plot);
    return plot.revision === revision && review?.result === result;
  });
}

function joinedVerdict(state, union) {
  const results = union.members.map(member => currentReview(state.plots[member.id])?.result ?? null);
  if (results.includes(null)) return null;
  return results.every(result => result === results[0]) ? results[0] : 'unresolved';
}

export function reviewUnion(state, input, at) {
  const union = item(state.unions, input.union, '联合范围');
  demand(!unionReviewCurrent(state, union), 'already_reviewed', '联合范围结论仍有效，无需重复确认', 409);
  const pending = union.members.filter(member => !currentReview(state.plots[member.id]));
  demand(!pending.length, 'edge_pending', '仍有待重判边，须先完成各图斑判读', 409,
    {plots: pending.map(member => member.id)});
  const result = joinedVerdict(state, union);
  item({loss: 1, gain: 1, stable: 1, unresolved: 1}, input.result, '判读信号');
  demand(input.result === result, 'basis_conflict', '联合结论与各边现行判读不一致', 409, {result});
  const author = word(input.author, '确认人', 40);
  const explanation = word(input.explanation, '联合判读说明', 180);
  union.review = {
    result, author, explanation, at,
    signature: union.members.map(member => {
      const review = currentReview(state.plots[member.id]);
      return [member.id, state.plots[member.id].revision, review.result];
    }),
  };
  union.history.push({kind: 'review', at, result});
  return {union: union.id};
}

export function unionSummary(state) {
  return Object.values(state.unions).map(union => {
    const current = unionReviewCurrent(state, union);
    return {
      id: union.id, name: union.name, members: union.members.map(member => member.id),
      stage: current ? '已确认' : (union.review ? '待重判' : '待确认'),
      result: current ? union.review.result : null,
    };
  });
}

export function selectedUnion(state, id) {
  const union = item(state.unions, id, '联合范围');
  const members = union.members.map(member => {
    const shape = plots[member.id];
    const plot = state.plots[member.id];
    const review = currentReview(plot);
    return {
      id: shape.id, label: shape.label, x: shape.x, y: shape.y,
      stage: stage(plot), revision: plot.revision,
      sources: member.sources, result: review?.result ?? null,
      visit: currentVisit(plot), review, previousReview: plot.review,
    };
  });
  return {
    id: union.id, name: union.name, direction: union.direction,
    members, history: union.history,
    review: unionReviewCurrent(state, union) ? union.review : null,
    previousReview: union.review,
    verdict: joinedVerdict(state, union),
  };
}

export function freezeUnion(state, id) {
  const union = item(state.unions, id, '联合范围');
  demand(unionReviewCurrent(state, union), 'missing_review', '联合范围结论尚未确认', 409, {union: id});
  return {
    id, label: union.name, kind: 'union', review: union.review,
    members: [...union.members].sort((left, right) => left.id.localeCompare(right.id)).map(member => {
      const plot = state.plots[member.id];
      const visit = currentVisit(plot);
      return {id: member.id, day: visit?.day ?? null, confidence: visit?.confidence ?? null,
        revision: plot.revision, result: currentReview(plot).result};
    }),
  };
}

export function verifyUnions(state) {
  for (const union of Object.values(state.unions)) {
    if (!/^U-\d{3}$/u.test(union.id) || union.members.length !== 2) {
      throw new Error(union.id + ' 的联合登记不完整');
    }
    const shapes = union.members.map(member => plots[member.id]);
    if (!adjacent(shapes[0], shapes[1])) throw new Error(union.id + ' 的接边不相邻');
    for (const member of union.members) {
      if (!member.sources.every(source => state.editions[source]
        ?.rows.some(row => row.id === member.id))) throw new Error(union.id + ' 的来源成果失效');
    }
    if (union.review && unionReviewCurrent(state, union)
      && union.review.result !== joinedVerdict(state, union)) {
      throw new Error(union.id + ' 的联合结论与各边不一致');
    }
  }
}
