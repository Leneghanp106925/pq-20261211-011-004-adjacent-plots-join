import {action, e, section, table} from './dom.js';

export function evidence(data, board, go) {
  const {row, observationsAfter} = data;
  const statistics = row.evaluation.view;
  return section(data.id + ' · ' + row.label,
    e('p', {}, '签发工作版 ' + data.basedOn + ' · 当时的地面记录日 ' + row.observation.day),
    e('p', {}, board.outcomes[row.review.result] + ' · ' + row.review.explanation),
    table('签发时使用的影像', ['图层', '配对细格', '平均变化', '观测信号'], [
      ['区域', statistics.overview.valid, statistics.overview.change, board.outcomes[statistics.overview.signal]],
      ['细看', statistics.detail.valid, statistics.detail.change ?? '—', board.outcomes[statistics.detail.signal] ?? '覆盖不足'],
    ]),
    e('h3', {}, '签发之后的地面记录'),
    observationsAfter.length > 0 ? table('后续观测', ['日期', '地面信号', '观察方式'],
      observationsAfter.map(item => [item.day, board.outcomes[item.result], item.confidence === 'direct' ? '直接' : '间接']))
      : e('p', {}, '暂无新地面记录'),
    action('返回成果', () => go({view: 'atlas', edition: data.id})));
}

export function unionEvidence(data, board, go) {
  const {row, members} = data;
  return section(data.id + ' · ' + row.label,
    e('p', {}, '签发工作版 ' + data.basedOn + ' · 联合结论 ' + board.outcomes[row.review.result]),
    e('p', {}, row.review.explanation),
    table('联合范围内两块来源', ['图斑', '签发时观测日', '判读', '之后的地面记录'], members.map(member => [
      member.id, member.day ?? '缺测', board.outcomes[member.result],
      member.observationsAfter.length
        ? member.observationsAfter.map(item => '第' + item.day + '日').join('、')
        : '无',
    ])),
    action('返回成果', () => go({view: 'atlas', edition: data.id})));
}
