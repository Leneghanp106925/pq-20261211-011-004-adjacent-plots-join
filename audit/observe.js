import assert from 'node:assert/strict';

export const device = {viewport: {width: 392, height: 850}, hasTouch: true, isMobile: true, deviceScaleFactor: 2};
export const network = {
  offline: false, latency: 65, downloadThroughput: 150 * 1024, uploadThroughput: 80 * 1024,
};
export const rate = 3;

export async function startMeasure(context, page, files) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', {cacheDisabled: true});
  await cdp.send('Network.emulateNetworkConditions', network);
  await cdp.send('Emulation.setCPUThrottlingRate', {rate});
  await page.addInitScript(() => {
    window.shifts = 0;
    performance.setResourceTimingBufferSize(500);
    new PerformanceObserver(entries => {
      for (const item of entries.getEntries()) {
        if (!item.hadRecentInput) window.shifts += item.value;
      }
    }).observe({type: 'layout-shift', buffered: true});
  });
  await page.coverage.startJSCoverage({resetOnNavigation: false});
  const stages = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const map = new Map(files.map(item => ['/' + item.file, item]));
  let previous = 0;

  async function measure(name) {
    const snapshot = await page.evaluate(() => ({
      title: document.querySelector('main h2')?.textContent,
      width: document.documentElement.clientWidth,
      total: document.documentElement.scrollWidth,
      fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0),
      millis: Math.round(performance.now()),
      shift: Number(window.shifts.toFixed(5)),
      resources: performance.getEntriesByType('resource').map(item => ({
        path: new URL(item.name).pathname, body: item.decodedBodySize, wire: item.transferSize,
      })),
    }));
    assert.equal(snapshot.width, snapshot.total, name + ' 横向溢出');
    assert.ok(snapshot.shift <= 0.08, name + ' 意外布局偏移');
    const newResources = snapshot.resources.slice(previous);
    previous = snapshot.resources.length;
    const js = [];
    const rasters = [];
    const api = [];
    for (const item of newResources) {
      const script = map.get(item.path);
      if (script) {
        assert.equal(item.body, script.size);
        assert.ok(item.wire >= item.body);
        js.push({...item, source: script.source});
      } else if (item.path.startsWith('/api/raster/')) {
        assert.ok(item.body > 0 && item.wire >= item.body);
        rasters.push(item);
      } else if (item.path.startsWith('/api/')) {
        api.push(item);
      }
    }
    stages.push({
      name, title: snapshot.title, js, rasters, api,
      jsBytes: js.reduce((sum, script) => sum + script.body, 0),
      jsTransfer: js.reduce((sum, script) => sum + script.wire, 0),
      rasterTransfer: rasters.reduce((sum, item) => sum + item.wire, 0),
      millis: snapshot.millis, fcp: snapshot.fcp, shift: snapshot.shift,
    });
  }

  async function done() {
    const data = await page.coverage.stopJSCoverage();
    const coverage = data.flatMap(item => {
      if (!item.url.startsWith('http')) return [];
      const path = new URL(item.url).pathname;
      if (!map.has(path)) return [];
      const usedFunctions = item.functions.filter(fn => fn.ranges[0]?.count > 0).length;
      return [{path, usedFunctions, functions: item.functions.length}];
    });
    assert.deepEqual(errors, []);
    assert.ok(coverage.some(item => item.usedFunctions));
    return {stages, coverage};
  }
  return {measure, done};
}

export function compareBuilds(single, split) {
  assert.deepEqual(single.business, split.business);
  const byName = new Map(split.stages.map(stage => [stage.name, stage]));
  const [cold, change, detail, survey, queue, edition, final] = split.stages;
  const names = stage => stage.js.map(item => item.source);
  assert.deepEqual(names(cold), ['start.js']);
  assert.deepEqual(cold.api.map(item => item.path), ['/api/board']);
  assert.ok(cold.fcp > 0);
  assert.equal(change.api.length, 0);
  const plots = detail.api.filter(item => item.path.startsWith('/api/plot/'));
  assert.deepEqual(plots.map(item => item.path), ['/api/plot/terrace']);
  assert.equal(queue.rasters.length, 0);
  assert.ok(queue.api.some(item => item.path === '/api/queue'));
  assert.deepEqual(names(change), []);
  assert.equal(cold.rasters.length, 16);
  assert.ok(cold.rasters.every(item => item.path.startsWith('/api/raster/overview/early/')));
  assert.equal(change.rasters.length, 16);
  assert.ok(change.rasters.every(item => item.path.startsWith('/api/raster/overview/late/')));
  assert.ok(cold.jsBytes <= single.stages[0].jsBytes * 0.8);
  assert.ok(cold.jsTransfer < single.stages[0].jsTransfer);
  assert.deepEqual(names(detail), ['detail.js']);
  assert.deepEqual(detail.rasters.map(item => item.path).sort(),
    ['/api/raster/detail/early/1/1', '/api/raster/detail/late/1/1']);
  assert.deepEqual(names(survey), ['survey.js']);
  assert.deepEqual(names(queue), ['queue.js']);
  assert.deepEqual(names(edition), ['atlas.js']);
  assert.equal(final.js.length, 0);
  assert.ok(single.stages.slice(1).every(item => item.js.length === 0));

  // 联合范围：从区域图打开至核对接边证据，只取两期共四块细看瓦片
  const opened = byName.get('union_open');
  assert.ok(opened, '缺少联合范围接边阶段');
  assert.deepEqual(opened.rasters.map(item => item.path).sort(), [
    '/api/raster/detail/early/1/1', '/api/raster/detail/early/2/1',
    '/api/raster/detail/late/1/1', '/api/raster/detail/late/2/1',
  ]);
  assert.ok(opened.rasters.every(item => item.path.includes('/detail/')));
  // union.js 在登记阶段首次按访问加载，打开接边时不再重复拉取脚本
  const registered = byName.get('union_registered');
  assert.deepEqual(registered.js.map(item => item.source), ['union.js']);
  assert.deepEqual(opened.js, []);
  // 拆包阶段实际新增脚本和瓦片合计不超过 13,500 字节
  const addedBytes = registered.js.reduce((sum, item) => sum + item.body, 0)
    + opened.rasters.reduce((sum, item) => sum + item.body, 0);
  assert.ok(addedBytes <= 13500, '联合范围新增脚本与瓦片超出预算：' + addedBytes);
  // 登记与确认阶段不得拉取区域概览或成员之外的瓦片，只允许本联合的四块细看
  const memberTiles = opened.rasters.map(item => item.path).sort();
  for (const name of ['union_registered', 'union_stale', 'union_confirmed', 'union_archived']) {
    const stage = byName.get(name);
    assert.ok(stage, '缺少联合阶段 ' + name);
    assert.ok(stage.rasters.every(item => item.path.includes('/detail/')), name + ' 不应请求概览瓦片');
    assert.ok(stage.rasters.every(item => memberTiles.includes(item.path)),
      name + ' 请求了联合范围之外的瓦片');
  }
  // 两个构建看到的接边来路与历史一致（business 已整体深比较），且联合阶段资源构成相同
  const singleOpened = new Map(single.stages.map(stage => [stage.name, stage])).get('union_open');
  assert.deepEqual(singleOpened.rasters.map(item => item.path).sort(),
    opened.rasters.map(item => item.path).sort());
}
