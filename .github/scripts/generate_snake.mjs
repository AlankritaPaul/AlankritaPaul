import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as snk from './snk_extended.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');

const username = process.env.GITHUB_REPOSITORY_OWNER || 'AlankritaPaul';
const githubToken = process.env.GITHUB_TOKEN || '';

async function fetchLiveCellsFromHtml(user) {
  const url = `https://github.com/users/${user}/contributions`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ContributionSnakeGenerator/1.0)' }
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: ${res.status} ${res.statusText}`);
  }
  const html = await res.text();
  const tdRegex = /<td[^>]*contribution-day-component[^>]*>/g;
  const tds = html.match(tdRegex) || [];
  const cells = [];

  for (const td of tds) {
    const mDate = td.match(/data-date="([^"]+)"/);
    const mId = td.match(/id="contribution-day-component-(\d+)-(\d+)"/);
    const mLevel = td.match(/data-level="(\d+)"/);
    if (mDate && mId && mLevel) {
      const y = parseInt(mId[1], 10);
      const x = parseInt(mId[2], 10);
      const level = parseInt(mLevel[1], 10);
      cells.push({
        date: mDate[1],
        level,
        count: level,
        y,
        x
      });
    }
  }

  cells.sort((a, b) => (a.y - b.y) || (a.x - b.x));
  return cells;
}

async function getCells() {
  try {
    console.log(`Fetching live contributions from public GitHub page for ${username}...`);
    const cells = await fetchLiveCellsFromHtml(username);
    if (Array.isArray(cells) && cells.length > 0) {
      return cells;
    }
  } catch (err) {
    console.warn('Public contributions page fetch failed, falling back to GraphQL API:', err.message);
  }
  if (githubToken) {
    console.log(`Fetching contributions via GitHub GraphQL API for ${username}...`);
    return await snk.getUserContribution({
      platform: 'github',
      username,
      githubToken
    });
  }
  throw new Error('Could not fetch GitHub contributions from public page or GraphQL API.');
}

// 1. Load live cells and build eating route
const cells = await getCells();
const activeCount = cells.filter(c => c.level > 0).length;
console.log(`Loaded ${cells.length} grid cells (${activeCount} active contribution cubes).`);

const grid = snk.cellsToGrid(cells);
const snake = snk.snake4;

console.log('Computing eating route...');
const eatingChain = snk.getBestRoute(grid, snake);
console.log('Eating chain steps:', eatingChain.length);

const lastEatSnake = eatingChain[eatingChain.length - 1];
console.log('Last eat head pos:', snk.getHeadX(lastEatSnake), snk.getHeadY(lastEatSnake));

// 2. Collision-safe BFS return path helper
//    Travels primarily inside row 0 of the grid with a brief 4-block arch above row 0.
function buildReturnChain(startSnake) {
  const chain = [];
  let curr = startSnake;

  function moveTo(tx, ty) {
    const startX = snk.getHeadX(curr);
    const startY = snk.getHeadY(curr);
    if (startX === tx && startY === ty) return;

    const queue = [{ s: curr, path: [] }];
    const visited = new Set([curr.join(',')]);
    const dirs = [
      [-1, 0],
      [0, -1],
      [1, 0],
      [0, 1]
    ];

    while (queue.length > 0) {
      const { s, path: p } = queue.shift();
      const hx = snk.getHeadX(s);
      const hy = snk.getHeadY(s);

      if (hx === tx && hy === ty) {
        for (const stepSnake of p) {
          chain.push(stepSnake);
          curr = stepSnake;
        }
        return;
      }

      const body = snk.snakeToCells(s);
      // Exclude tail cell because it vacates as snake moves forward
      const occupied = new Set(body.slice(0, -1).map(c => `${c.x},${c.y}`));

      for (const [dx, dy] of dirs) {
        const nx = hx + dx;
        const ny = hy + dy;
        if (nx < -1 || nx > grid.width + 1 || ny < -1 || ny > grid.height) continue;
        if (occupied.has(`${nx},${ny}`)) continue;

        const nextS = snk.nextSnake(s, dx, dy);
        const key = nextS.join(',');
        if (!visited.has(key)) {
          visited.add(key);
          queue.push({ s: nextS, path: [...p, nextS] });
        }
      }
    }

    throw new Error(`Could not find safe return path to (${tx}, ${ty})`);
  }

  const endX = snk.getHeadX(curr);
  if (endX > 28) {
    moveTo(28, 0);
    moveTo(28, -1);
    moveTo(24, -1);
    moveTo(24, 0);
    moveTo(0, 0);
    moveTo(0, -1);
  } else if (endX > 10) {
    const midX = Math.floor(endX / 2);
    moveTo(midX, 0);
    moveTo(midX, -1);
    moveTo(midX - 4, -1);
    moveTo(midX - 4, 0);
    moveTo(0, 0);
    moveTo(0, -1);
  } else {
    moveTo(0, 0);
    moveTo(0, -1);
  }

  return chain;
}

const returnChain = buildReturnChain(lastEatSnake);
console.log('Return chain steps:', returnChain.length);

const fullChain = [...eatingChain, ...returnChain];
console.log('Full chain total steps:', fullChain.length);

// 3. Timing:
// - Coming to cubes (step 0 to firstEatIdx): 85ms per step
// - Eating cubes (firstEatIdx to end of eating): 125ms per step
// - Going back (end of eating to return home): 85ms per step
const gridCopy0 = { width: grid.width, height: grid.height, data: Uint8Array.from(grid.data) };
let firstEatIdx = 0;
for (let i = 0; i < eatingChain.length; i++) {
  const s = eatingChain[i];
  const x = snk.getHeadX(s);
  const y = snk.getHeadY(s);
  const idx = x * gridCopy0.height + y;
  if (x >= 0 && y >= 0 && x < gridCopy0.width && y < gridCopy0.height && gridCopy0.data[idx] > 0) {
    firstEatIdx = i;
    break;
  }
}

const dtTransit = 85;
const dtEating = 125;

let cumulativeTime = 0;
const times = [];
for (let i = 0; i < fullChain.length; i++) {
  times.push(cumulativeTime);
  let dt;
  if (i < firstEatIdx) {
    dt = dtTransit;
  } else if (i < eatingChain.length) {
    dt = dtEating;
  } else {
    dt = dtTransit;
  }
  cumulativeTime += dt;
}
const totalDuration = cumulativeTime;
const normalizedTimes = times.map(t => t / totalDuration);

console.log(`Total animation duration: ${totalDuration}ms (${(totalDuration / 1000).toFixed(2)}s)`);

// 4. SVG Creator implementation
const h = (element, attributes) => `<${element} ${toAttribute(attributes)}/>`;
const toAttribute = (o) => Object.entries(o).filter(([, value]) => value !== null).map(([name, value]) => `${name}="${value}"`).join(' ');
const percent = (x) => parseFloat((x * 100).toFixed(2)).toString() + '%';

const mergeKeyFrames = (keyframes) => {
  const s = new Map();
  for (const { t, style } of keyframes) {
    s.set(style, [...(s.get(style) ?? []), t]);
  }
  return Array.from(s.entries()).map(([style, ts]) => ({ style, ts })).sort((a, b) => a.ts[0] - b.ts[0]);
};

const createAnimation = (name, keyframes) =>
  `@keyframes ${name}{` + mergeKeyFrames(keyframes).map(({ style, ts }) => ts.map(percent).join(',') + `{${style}}`).join('') + '}';

const minifyCss = (css) =>
  css
    .replace(/\s+/g, ' ')
    .replace(/.\s+[,;:{}()]/g, (a) => a.replace(/\s+/g, ''))
    .replace(/[,;:{}()]\s+./g, (a) => a.replace(/\s+/g, ''))
    .replace(/.\s+[,;:{}()]/g, (a) => a.replace(/\s+/g, ''))
    .replace(/[,;:{}()]\s+./g, (a) => a.replace(/\s+/g, ''))
    .replace(/\;\s*\}/g, '}')
    .trim();

const lerp = (k, a, b) => (1 - k) * a + k * b;

const removeInterpolatedPositions = (arr) =>
  arr.filter((u, i, arr2) => {
    if (i - 1 < 0 || i + 1 >= arr2.length) return true;
    const a = arr2[i - 1];
    const b = arr2[i + 1];
    const ex = (a.x + b.x) / 2;
    const ey = (a.y + b.y) / 2;
    return !(Math.abs(ex - u.x) < 0.01 && Math.abs(ey - u.y) < 0.01);
  });

const createSnake = (chain, { sizeCell, sizeDot }, duration, timesArr) => {
  const snakeN = chain[0] ? chain[0].length / 2 : 0;
  const snakeParts = Array.from({ length: snakeN }, () => []);
  for (const s of chain) {
    const cList = snk.snakeToCells(s);
    for (let i = cList.length; i--; ) snakeParts[i].push(cList[i]);
  }
  const svgElements = snakeParts.map((_, i, { length }) => {
    const dMin = sizeDot * 0.8;
    const dMax = sizeCell * 0.9;
    const iMax = Math.min(4, length);
    const u = (1 - Math.min(i, iMax) / iMax) ** 2;
    const s = lerp(u, dMin, dMax);
    const m = (sizeCell - s) / 2;
    const r = Math.min(4.5, (4 * s) / sizeDot);
    return h('rect', {
      class: `s s${i}`,
      x: m.toFixed(1),
      y: m.toFixed(1),
      width: s.toFixed(1),
      height: s.toFixed(1),
      rx: r.toFixed(1),
      ry: r.toFixed(1)
    });
  });
  const transform = ({ x, y }) => `transform:translate(${x * sizeCell}px,${y * sizeCell}px)`;
  const styles = [
    `.s{ shape-rendering: geometricPrecision; fill: var(--cs); animation: none linear ${duration}ms infinite; }`,
    ...snakeParts.map((positions, i) => {
      const id = `s${i}`;
      const animationName = id;
      const keyframes = removeInterpolatedPositions(
        positions.map((tr, i2) => ({ ...tr, t: timesArr[i2] }))
      ).map(({ t, ...p }) => ({ t, style: transform(p) }));
      return [
        createAnimation(animationName, keyframes),
        `.s.${id}{ ${transform(positions[0])}; animation-name: ${animationName}; }`
      ];
    })
  ].flat();
  return { svgElements, styles };
};

const createLivingCells = (grid0, chain, cellsInput, timesArr) => {
  const livingCells = cellsInput.map(({ x, y, level }) => ({
    x,
    y,
    t: null,
    color: level
  }));
  const gridCopy = { width: grid0.width, height: grid0.height, data: Uint8Array.from(grid0.data) };
  for (let i = 0; i < chain.length; i++) {
    const s = chain[i];
    const x = snk.getHeadX(s);
    const y = snk.getHeadY(s);
    const idx = x * gridCopy.height + y;
    if (x >= 0 && y >= 0 && x < gridCopy.width && y < gridCopy.height && gridCopy.data[idx] > 0) {
      gridCopy.data[idx] = 0;
      const cell = livingCells.find(c => c.x === x && c.y === y);
      if (cell) cell.t = timesArr[i];
    }
  }
  return livingCells;
};

const createGrid = (livingCells, { sizeDotBorderRadius, sizeDot, sizeCell }, duration) => {
  const svgElements = [];
  const styles = [
    `.c{ shape-rendering: geometricPrecision; fill: var(--ce); stroke-width: 1px; stroke: var(--cb); animation: none ${duration}ms linear infinite; width: ${sizeDot}px; height: ${sizeDot}px; }`
  ];
  let i = 0;
  for (const { x, y, color, t } of livingCells) {
    const id = t && 'c' + (i++).toString(36);
    const m = (sizeCell - sizeDot) / 2;
    if (t !== null && id) {
      const animationName = id;
      styles.push(
        createAnimation(animationName, [
          { t: t - 0.0001, style: `fill:var(--c${color})` },
          { t: t + 0.0001, style: `fill:var(--ce)` },
          { t: 1, style: `fill:var(--ce)` }
        ]),
        `.c.${id}{ fill: var(--c${color}); animation-name: ${animationName}; }`
      );
    }
    svgElements.push(
      h('rect', {
        class: ['c', id].filter(Boolean).join(' '),
        x: x * sizeCell + m,
        y: y * sizeCell + m,
        rx: sizeDotBorderRadius,
        ry: sizeDotBorderRadius
      })
    );
  }
  return { svgElements, styles };
};

const createStack = (livingCells, { sizeDot }, width, y, duration) => {
  const svgElements = [];
  const styles = [
    `.u{ transform-origin: 0 0; transform: scale(0,1); animation: none linear ${duration}ms infinite; }`
  ];
  const stack = livingCells.slice().filter(a => a.t !== null).sort((a, b) => a.t - b.t);
  const blocks = [];
  stack.forEach(({ color, t }) => {
    const latest = blocks[blocks.length - 1];
    if (latest?.color === color) latest.ts.push(t);
    else blocks.push({ color, ts: [t] });
  });
  const m = width / stack.length;
  let i = 0;
  let nx = 0;
  for (const { color, ts } of blocks) {
    const id = 'u' + (i++).toString(36);
    const animationName = id;
    const x = (nx * m).toFixed(1);
    nx += ts.length;
    svgElements.push(
      h('rect', {
        class: `u ${id}`,
        height: sizeDot,
        width: (ts.length * m + 0.6).toFixed(1),
        x,
        y
      })
    );
    styles.push(
      createAnimation(
        animationName,
        [
          ...ts
            .map((t, i2, { length }) => [
              { scale: i2 / length, t: t - 0.0001 },
              { scale: (i2 + 1) / length, t: t + 0.0001 }
            ])
            .flat(),
          { scale: 1, t: 1 }
        ].map(({ scale, t }) => ({
          t,
          style: `transform:scale(${scale.toFixed(3)},1)`
        }))
      ),
      `.u.${id} { fill: var(--c${color}); animation-name: ${animationName}; transform-origin: ${x}px 0; }`
    );
  }
  return { svgElements, styles };
};

// 5. Draw options matching user specifications
const drawOptions = {
  sizeDotBorderRadius: 3,
  sizeCell: 19,
  sizeDot: 15.5,
  colorDotBorder: '#21262d',
  colorEmpty: '#161b22',
  colorSnake: '#FFDA63',
  colorDots: {
    1: '#6e1329',
    2: '#991b3b',
    3: '#cc204e',
    4: '#fb7185'
  }
};

const livingCells = createLivingCells(grid, fullChain, cells, normalizedTimes);
const gridElements = createGrid(livingCells, drawOptions, totalDuration);
const stackElements = createStack(
  livingCells,
  drawOptions,
  grid.width * drawOptions.sizeCell,
  (grid.height + 2) * drawOptions.sizeCell,
  totalDuration
);
const snakeElements = createSnake(fullChain, drawOptions, totalDuration, normalizedTimes);

const elements = [gridElements, stackElements, snakeElements];
const colorVars = `:root{--cb:${drawOptions.colorDotBorder};--cs:${drawOptions.colorSnake};--ce:${drawOptions.colorEmpty};${Object.entries(drawOptions.colorDots)
  .map(([i, c]) => `--c${i}:${c}`)
  .join(';')}}`;

const allStyles = colorVars + elements.map(e => e.styles).flat().join('\n');

const totalW = 1045;
const totalH = 292;
const startY = -92;
const startX = -18;

const header = `<g transform="translate(2, -41) scale(1.38)"><text x="0" y="0" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="26.5" font-weight="700" fill="#7ee7c9" letter-spacing="0.4px">Contribution</text><g transform="translate(181, -21) scale(0.78)"><path d="M 17.5,4.5 C 17.5,1.5 13,-0.5 8.5,0.5 C 3.5,1.5 1,5.5 1.8,9.5 C 2.5,13.5 7.5,15 12,17 C 16.5,19 17.5,23.5 14,26.5 C 10.5,29.5 3.5,28.5 1.5,25 C 0.8,23.8 2.2,22.8 3.5,23.8 C 5.2,25.5 9.5,26.5 12,24.8 C 14,23 13.5,20.2 10,18.2 C 6,16 0.5,14 0,9.2 C -0.5,4.5 2.5,0.2 9,-0.8 C 14.5,-1.6 20,1.2 20,4.8 Z" fill="#FFDA63"/><circle cx="16.8" cy="4" r="1.3" fill="#1b050d"/><circle cx="16.4" cy="3.6" r="0.4" fill="#ffffff"/></g><text x="199" y="0" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="23" font-weight="700" fill="#00df89" letter-spacing="0.8px">NAKE</text><text x="280" y="0" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="26.5" font-weight="700" fill="#7ee7c9" letter-spacing="0.4px">Graph</text></g>`;

const finalSvg = `<svg viewBox="${startX} ${startY} ${totalW} ${totalH}" width="${totalW}" height="${totalH}" xmlns="http://www.w3.org/2000/svg"><desc>Generated with https://github.com/Platane/snk</desc>${header}<style>${minifyCss(allStyles)}</style>${elements
  .map(e => e.svgElements)
  .flat()
  .join('')}</svg>`;

const outPath = path.join(repoRoot, 'github-contribution-grid-snake.svg');
fs.writeFileSync(outPath, finalSvg);
console.log(`Successfully wrote ${outPath}`);
