const GAP = 255;

// tiles: {early: {left, right}, late: {left, right}}，left/right 为 decode 后的瓦片
export function seamRows(tiles) {
  const rows = [];
  for (const period of ['early', 'late']) {
    const pair = tiles[period];
    if (!pair) continue;
    for (let y = 0; y < pair.left.height; y++) {
      const left = pair.left.pixels[y * pair.left.width + pair.left.width - 1];
      const right = pair.right.pixels[y * pair.right.width];
      const comparable = left !== GAP && right !== GAP;
      rows.push({period, y: y + 1, left, right, comparable,
        delta: comparable ? right - left : null});
    }
  }
  return {rows, comparable: rows.filter(row => row.comparable).length,
    missing: rows.filter(row => !row.comparable).length};
}

// 把两块同尺寸瓦片沿共享边拼成一张画布（水平接边按 x，垂直接边按 y）
export function stitchTiles(left, right, direction) {
  const horizontal = direction !== 'vertical';
  const width = horizontal ? left.width + right.width : left.width;
  const height = horizontal ? left.height : left.height + right.height;
  const pixels = new Uint8Array(width * height).fill(GAP);
  for (let y = 0; y < left.height; y++) {
    for (let x = 0; x < left.width; x++) {
      pixels[y * width + x] = left.pixels[y * left.width + x];
    }
  }
  for (let y = 0; y < right.height; y++) {
    for (let x = 0; x < right.width; x++) {
      const targetX = horizontal ? left.width + x : x;
      const targetY = horizontal ? y : left.height + y;
      pixels[targetY * width + targetX] = right.pixels[y * right.width + x];
    }
  }
  return {pixels, width, height};
}
