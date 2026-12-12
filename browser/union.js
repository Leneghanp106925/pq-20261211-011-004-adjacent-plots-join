import {action, e, field, form, section, table, text} from './dom.js';
import {surface, paint, caption} from './draw.js';
import {fetchView, loadTile} from './read.js';
import {seamRows, stitchTiles} from '../imagery/seam.js';

const periodText = {early: '期初', late: '期末'};

async function seamEvidence(data, signal) {
  const tiles = {};
  const frames = [];
  for (const period of ['early', 'late']) {
    const [left, right] = await Promise.all(data.members.map(member =>
      loadTile('detail', period, member.x, member.y, signal)));
    tiles[period] = {left, right};
    const image = stitchTiles(left, right, data.direction);
    const canvas = surface('接边细看 ' + periodText[period], image.width, image.height, 'detail-tile');
    paint(canvas, image);
    frames.push(e('figure', {}, canvas, e('figcaption', {}, periodText[period])));
  }
  const seam = seamRows(tiles);
  const value = pixel => pixel === 255 ? '缺测' : pixel;
  return [
    e('div', {class: 'pair'}, frames),
    e('p', {class: 'secondary'}, '两期接边可对照 ' + seam.comparable +
      ' 格，无法对照 ' + seam.missing + ' 格（灰像素）'),
    table('接边逐格对照（共享边两侧像素）',
      ['时期', '行', '左侧像素', '右侧像素', '差值', '可对照'],
      seam.rows.map(row => [periodText[row.period], row.y, value(row.left), value(row.right),
        row.delta ?? '—', row.comparable ? '是' : '否（无法对照）'])),
  ];
}

function memberTable(board, data, go) {
  return table('两块来源与待重判边', ['图斑', '办理状态', '现行判读', '来源成果', '办理'],
    data.members.map(member => [
      member.label, member.stage,
      member.review ? board.outcomes[member.review.result] : '待重判',
      member.sources.join('、'),
      action('办理 ' + member.label, () => go({view: 'survey', id: member.id})),
    ]));
}

function reviewPanel(board, data, send) {
  if (data.review) {
    return e('p', {class: 'confirmed'}, '联合结论已确认 · ' +
      board.outcomes[data.review.result] + ' · ' + data.review.explanation);
  }
  const options = Object.entries(board.outcomes).map(([id, label]) => ({id, label}));
  const hint = data.verdict === null
    ? e('p', {class: 'error'}, '有待重判边尚未完成判读，联合结论暂不能确认')
    : e('p', {}, '各边现行判读汇总为：' + board.outcomes[data.verdict]);
  const formNode = data.verdict === null ? null : form('确认联合结论', input =>
    send('joinreview', {union: data.id, ...input}), [
    field('联合判读结果', e('select', {name: 'result', required: true},
      options.map(({id, label}) => e('option', {value: id, selected: id === data.verdict}, label)))),
    text('确认人', 'author', {maxlength: 40}),
    text('联合判读说明', 'explanation', {maxlength: 180}),
  ]);
  return e('div', {}, hint, data.previousReview && e('p', {class: 'secondary'},
    '上一版联合结论（已失效）：' + board.outcomes[data.previousReview.result]), formNode);
}

async function detail({board, selected, signal, send, go}) {
  const data = await fetchView('/api/union/' + selected.id, signal, {sequence: board.sequence});
  const evidence = await seamEvidence(data, signal);
  return section(data.name + ' · 联合范围',
    e('p', {class: 'secondary'}, '成员 ' + data.members.map(member => member.label).join('、') +
      ' · 接边方向 ' + (data.direction === 'horizontal' ? '水平' : '垂直')),
    ...evidence, memberTable(board, data, go), reviewPanel(board, data, send),
    table('联合登记与确认来路', ['环节', '时间', '内容'], data.history.map(item => [
      item.kind === 'join' ? '登记' : '确认', item.at,
      item.kind === 'join' ? '来源 ' + item.members.join('、') : board.outcomes[item.result],
    ])),
    action('返回联合范围列表', () => go({view: 'union'})));
}

function register(board, send) {
  const signed = board.summary.filter(item => item.result);
  return section('登记联合范围',
    e('p', {class: 'secondary'}, '仅可选择两块相邻且各自已有签发成果的图斑；登记失败不会改动两块旧图斑的办理状态。'),
    form('正式登记联合范围', input => send('join', {name: input.name,
      plots: [...document.querySelectorAll('input[name="plots"]:checked')].map(node => node.value)}), [
      e('fieldset', {}, e('legend', {}, '选择两块相邻图斑'),
        board.plots.map(plot => field(plot.label,
          e('input', {name: 'plots', value: plot.id, type: 'checkbox',
            checked: ['terrace', 'reeds'].includes(plot.id) && signed.some(item => item.id === plot.id)})))),
      text('联合范围名称', 'name', {maxlength: 60, value: '梯田芦苇联合范围'}),
    ]));
}

function list(board, go) {
  const unions = board.unions ?? [];
  return section('联合范围',
    unions.length ? table('已登记联合范围', ['名称', '成员', '状态', '查阅'], unions.map(union => [
      union.name, union.members.map(id => board.plots.find(plot => plot.id === id).label).join('、'),
      union.stage + (union.result ? ' · ' + board.outcomes[union.result] : ''),
      action('查看 ' + union.name, () => go({view: 'union', id: union.id})),
    ])) : e('p', {}, '尚未登记联合范围'));
}

export async function render(context) {
  const {board, selected} = context;
  if (selected.id) return detail(context);
  return e('div', {}, register(board, context.send), list(board, context.go));
}
