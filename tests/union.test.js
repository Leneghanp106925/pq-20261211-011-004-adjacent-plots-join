import assert from 'node:assert/strict';
import test from 'node:test';
import {adjacent, plots} from '../imagery/region.js';
import {seamRows, stitchTiles} from '../imagery/seam.js';
import {selectedUnion, unionSummary, verifyUnions} from '../survey/union.js';
import {edition, report, difference} from '../edition/atlas.js';
import {archivedUnion, counts} from '../edition/provenance.js';
import {verify} from '../edition/integrity.js';
import {harness, observed, verdict, publicInput} from './helpers.js';

function twoSigned(app) {
  app.doIt('visit', observed('terrace', 3, 'loss'));
  app.doIt('interpret', verdict('terrace', 'loss'));
  app.doIt('issue', publicInput(['terrace'], '梯田成果'));
  app.doIt('visit', observed('reeds', 4, 'gain'));
  app.doIt('interpret', verdict('reeds', 'gain'));
  app.doIt('issue', publicInput(['reeds'], '芦苇成果'));
}

const joinInput = (plots = ['terrace', 'reeds']) => ({plots, name: '梯田芦苇联合范围'});
const confirmInput = (union, result = 'unresolved') =>
  ({union, result, author: '联合席', explanation: '接边联合判读'});

test('相邻关系只认可共享一条边的两块，接边逐格区分可对照与无法对照位置', () => {
  assert.equal(adjacent(plots.terrace, plots.reeds), true);
  assert.equal(adjacent(plots.terrace, plots.grove), false);
  assert.equal(adjacent(plots.path, plots.brook), false);
  const tile = pixels => ({width: 2, height: 2, pixels: Uint8Array.of(...pixels)});
  const gap = 255;
  // 接边只取左瓦最右列与右瓦最左列：early 第1行右瓦缺测，late 第2行左瓦缺测
  const seam = seamRows({
    early: {left: tile([1, 2, 3, 4]), right: tile([gap, 6, 7, 8])},
    late: {left: tile([2, 3, 4, gap]), right: tile([6, 7, 8, 9])},
  });
  assert.equal(seam.rows.length, 4);
  assert.equal(seam.comparable, 2);
  assert.equal(seam.missing, 2);
  assert.deepEqual(seam.rows[0], {period: 'early', y: 1, left: 2, right: 255, comparable: false, delta: null});
  assert.deepEqual(seam.rows[1], {period: 'early', y: 2, left: 4, right: 7, comparable: true, delta: 3});
  assert.deepEqual(seam.rows[2], {period: 'late', y: 1, left: 3, right: 6, comparable: true, delta: 3});
  assert.deepEqual(seam.rows[3], {period: 'late', y: 2, left: 255, right: 8, comparable: false, delta: null});
  const stitched = stitchTiles(tile([1, 2, 3, 4]), tile([5, 6, 7, 8]), 'horizontal');
  assert.deepEqual([...stitched.pixels], [1, 2, 5, 6, 3, 4, 7, 8]);
  assert.deepEqual([stitched.width, stitched.height], [4, 2]);
});

test('联合登记记录两块来源编号，失败或并发冲突保留旧图斑办理状态', t => {
  const app = harness(t);
  // 仅梯田已签发
  app.doIt('visit', observed('terrace', 3, 'loss'));
  app.doIt('interpret', verdict('terrace', 'loss'));
  app.doIt('issue', publicInput(['terrace'], '梯田成果'));
  app.doIt('visit', observed('reeds', 4, 'gain'));
  app.doIt('interpret', verdict('reeds', 'gain'));
  const snapshot = JSON.stringify(app.read().plots);
  for (const [input, code] of [
    [joinInput(['terrace', 'grove']), 'not_adjacent'],
    [joinInput(['terrace', 'brook']), 'not_adjacent'],
    [joinInput(['terrace', 'terrace']), 'invalid_selection'],
    [joinInput(['terrace']), 'invalid_selection'],
  ]) assert.throws(() => app.doIt('join', input), {code});
  assert.deepEqual(app.read().plots, JSON.parse(snapshot));
  // 相邻但芦苇还没有签发成果，登记被拒绝且不改动旧图斑
  assert.throws(() => app.doIt('join', joinInput()), {code: 'missing_signed', details: {plot: 'reeds'}});
  assert.deepEqual(JSON.stringify(app.read().plots), snapshot);
  app.doIt('issue', publicInput(['reeds'], '芦苇成果'));
  const receipt = app.doIt('join', joinInput());
  assert.equal(receipt.union, 'U-001');
  assert.throws(() => app.doIt('join', joinInput(['reeds', 'terrace'])), {code: 'already_joined'});
  const state = app.read();
  const view = selectedUnion(state, 'U-001');
  assert.deepEqual(view.members.map(member => [member.id, member.sources]),
    [['terrace', ['A-001']], ['reeds', ['A-002']]]);
  assert.equal(view.direction, 'horizontal');
  assert.equal(view.verdict, 'unresolved');
  assert.deepEqual(unionSummary(state)[0], {
    id: 'U-001', name: '梯田芦苇联合范围', members: ['terrace', 'reeds'],
    stage: '待确认', result: null,
  });
  // 并发：基于旧工作版的登记被拒绝，两块旧图斑状态不变
  assert.throws(() => app.submit('join', 'stale_join_001',
    {...joinInput(), sequence: 0}), {code: 'stale'});
  assert.deepEqual(JSON.stringify(app.read().plots), snapshot);
});

test('单块判读作为证据但待重判边明确标出，联合结论确认后又被新观察打回', t => {
  const app = harness(t);
  twoSigned(app);
  app.doIt('join', joinInput());
  // 相异结论只能确认 unresolved
  assert.throws(() => app.doIt('joinreview', confirmInput('U-001', 'loss')), {code: 'basis_conflict'});
  app.doIt('joinreview', confirmInput('U-001', 'unresolved'));
  let view = selectedUnion(app.read(), 'U-001');
  assert.equal(view.review.result, 'unresolved');
  assert.equal(unionSummary(app.read())[0].stage, '已确认');
  // 芦苇侧新增未处理地面观察 -> 联合进入待重判，旧结论保留可回看
  app.doIt('visit', observed('reeds', 6, 'gain'));
  view = selectedUnion(app.read(), 'U-001');
  assert.equal(view.review, null);
  assert.equal(view.previousReview.result, 'unresolved');
  assert.equal(view.members.find(member => member.id === 'reeds').stage, '待重判');
  assert.equal(unionSummary(app.read())[0].stage, '待重判');
  assert.throws(() => app.doIt('joinreview', confirmInput('U-001', 'unresolved')),
    {code: 'edge_pending', details: {plots: ['reeds']}});
  app.doIt('interpret', verdict('reeds', 'gain'));
  app.doIt('joinreview', confirmInput('U-001', 'unresolved'));
  assert.equal(selectedUnion(app.read(), 'U-001').review.result, 'unresolved');
  // 梯田再出现与影像冲突的地面信号后也进入复核，两边同为 unresolved，联合判定仍可确认
  app.doIt('visit', observed('terrace', 9, 'gain'));
  app.doIt('interpret', verdict('terrace', 'unresolved'));
  assert.equal(selectedUnion(app.read(), 'U-001').verdict, 'unresolved');
  app.doIt('joinreview', confirmInput('U-001', 'unresolved'));
  assert.equal(selectedUnion(app.read(), 'U-001').review.result, 'unresolved');
});

test('联合成果可追到两份来源，旧成果仍按原编号保留当时范围与结论', t => {
  const app = harness(t);
  twoSigned(app);
  app.doIt('join', joinInput());
  app.doIt('joinreview', confirmInput('U-001'));
  const editionId = app.doIt('issue', publicInput(['U-001'], '联合签发成果')).edition;
  assert.equal(editionId, 'A-003');
  const state = app.read();
  const data = edition(state, editionId);
  const row = data.rows[0];
  assert.equal(row.kind, 'union');
  assert.deepEqual(row.members.map(member => member.id), ['reeds', 'terrace']);
  assert.match(report(data), /联合确认/u);
  assert.deepEqual(counts(data), {plots: 1, loss: 0, gain: 0, stable: 0, unresolved: 1,
    directObservations: 2, indirectObservations: 0});
  // 两份旧成果仍可按原编号读取
  assert.equal(edition(state, 'A-001').rows[0].id, 'terrace');
  assert.equal(edition(state, 'A-002').rows[0].id, 'reeds');
  const archived = archivedUnion(state, editionId, 'U-001');
  assert.deepEqual(archived.members.map(member => [member.id, member.day]),
    [['reeds', 4], ['terrace', 3]]);
  assert.throws(() => archivedUnion(state, 'A-001', 'U-001'), {code: 'not_in_edition'});
  // 再次签发同一联合状态被拒绝
  assert.throws(() => app.doIt('issue', publicInput(['U-001'], '重复联合')), {code: 'already_issued'});
  // 新观察后芦苇进入复核，联合随之待重判，再签发后差异对照识别联合图斑
  app.doIt('visit', observed('reeds', 9, 'loss'));
  app.doIt('interpret', verdict('reeds', 'unresolved'));
  app.doIt('joinreview', confirmInput('U-001', 'unresolved'));
  const next = app.doIt('issue', publicInput(['U-001'], '联合重判成果')).edition;
  const diff = difference(edition(app.read(), editionId), edition(app.read(), next));
  assert.deepEqual(diff.updated.map(item => [item.id, item.old, item.current]),
    [['U-001', 'unresolved', 'unresolved']]);
  const later = archivedUnion(app.read(), next, 'U-001');
  assert.deepEqual(later.members.find(member => member.id === 'reeds').observationsAfter.map(v => v.day), []);
  assert.doesNotThrow(() => verify(app.read()));
});

test('联合与单块可混合签发，完整性校验覆盖联合登记', t => {
  const app = harness(t);
  twoSigned(app);
  app.doIt('join', joinInput());
  // 未确认联合不能签发
  assert.throws(() => app.doIt('issue', publicInput(['U-001'], '提前联合')), {code: 'missing_review'});
  app.doIt('joinreview', confirmInput('U-001'));
  app.doIt('visit', observed('grove', 7, 'stable'));
  app.doIt('interpret', verdict('grove', 'stable'));
  const mixed = app.doIt('issue', publicInput(['grove', 'U-001'], '混合成果')).edition;
  const data = edition(app.read(), mixed);
  assert.deepEqual(data.rows.map(row => [row.id, row.kind ?? 'plot']),
    [['U-001', 'union'], ['grove', 'plot']]);
  assert.deepEqual(counts(data), {plots: 2, loss: 0, gain: 0, stable: 1, unresolved: 1,
    directObservations: 3, indirectObservations: 0});
  assert.doesNotThrow(() => verifyUnions(app.read()));
  assert.doesNotThrow(() => verify(app.read()));
  const broken = structuredClone(app.read());
  broken.unions['U-001'].members[0].sources = ['A-999'];
  assert.throws(() => verifyUnions(broken), /来源成果失效/u);
});
