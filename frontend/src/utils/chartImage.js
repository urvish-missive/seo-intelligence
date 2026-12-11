// frontend/src/utils/chartImage.js
// Download a Recharts chart as a sharp PNG with a branded header: the app logo,
// the chart title, what was selected (website, tool, metric, period…), a legend,
// the chart itself and a footer. The chart is drawn from its SVG at 3x, so it
// stays crisp when zoomed or pasted into slides.

const BRAND_NAME = 'Missive SEO';
const BRAND_TAGLINE = 'Agency Intelligence';
const LOGO_URL = '/favicon.svg';
const SCALE = 3;
const WIDTH = 1200; // CSS pixels; the PNG is WIDTH * SCALE wide
const PAD = 40;

const C = {
  bg: '#ffffff',
  text: '#0f172a',
  muted: '#64748b',
  faint: '#94a3b8',
  line: '#e2e8f0',
  panel: '#f8fafc',
  brand: '#2563eb',
};

function fontFamily() {
  try {
    return getComputedStyle(document.body).fontFamily || 'Inter, system-ui, sans-serif';
  } catch {
    return 'Inter, system-ui, sans-serif';
  }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not draw the chart image.'));
    img.src = src;
  });
}

/** The chart's SVG as an image, with fonts set so its text matches the page. */
async function chartSvgImage(container, family) {
  const svg = container?.querySelector('svg.recharts-surface');
  if (!svg) throw new Error('The chart is not on screen yet.');
  const { width, height } = svg.getBoundingClientRect();
  const clone = svg.cloneNode(true);
  clone.querySelectorAll('.recharts-tooltip-cursor, .recharts-active-dot').forEach((n) => n.remove());
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.setAttribute('viewBox', `0 0 ${width} ${height}`);
  clone.setAttribute('style', `font-family: ${family}; background: transparent`);
  const xml = new XMLSerializer().serializeToString(clone);
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    return { img: await loadImage(url), width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function wrap(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * @param {object} o
 * @param {HTMLElement} o.container  element holding the Recharts chart
 * @param {string} o.title           chart title
 * @param {string} [o.subtitle]      line under the title
 * @param {{label: string, value: string}[]} [o.details]  what was selected
 * @param {{label: string, value: string, sub?: string}[]} [o.stats]  key numbers
 * @param {{color: string, label: string, faded?: boolean}[]} [o.legend]
 * @param {string} [o.note]          small print under the chart
 * @param {string} o.fileName        without extension
 */
export async function downloadChartImage({ container, title, subtitle, details = [], stats = [], legend = [], note, fileName }) {
  const family = fontFamily();
  const font = (size, weight = 400) => `${weight} ${size}px ${family}`;
  const [chart, logo] = await Promise.all([chartSvgImage(container, family), loadImage(LOGO_URL).catch(() => null)]);

  // Measure first, then draw, so the canvas is exactly as tall as needed
  const inner = WIDTH - PAD * 2;
  const measure = document.createElement('canvas').getContext('2d');

  measure.font = font(22, 700);
  const titleLines = wrap(measure, title, inner);
  measure.font = font(13);
  const subtitleLines = subtitle ? wrap(measure, subtitle, inner) : [];

  const detailCols = 3;
  const detailW = inner / detailCols;
  measure.font = font(14, 600);
  const detailRows = [];
  for (let i = 0; i < details.length; i += detailCols) detailRows.push(details.slice(i, i + detailCols));
  const detailRowHeights = detailRows.map((row) => 28 + 20 * Math.max(...row.map((d) => wrap(measure, d.value || '—', detailW - 20).length)));

  const statCols = Math.max(1, Math.min(stats.length, 4));
  const statW = (inner - (statCols - 1) * 12) / statCols;
  const statH = stats.some((s) => s.sub) ? 78 : 62;
  const statRows = Math.ceil(stats.length / statCols);

  const chartW = inner;
  const chartH = (chart.height / chart.width) * chartW;
  measure.font = font(12);
  const noteLines = note ? wrap(measure, note, inner) : [];

  const headerH = 76;
  let height = headerH + 28 + titleLines.length * 30 + subtitleLines.length * 19 + 16;
  if (details.length) height += 24 + detailRowHeights.reduce((a, b) => a + b, 0) + 12;
  if (stats.length) height += statRows * (statH + 12) + 8;
  if (legend.length) height += 32;
  height += chartH + 16 + noteLines.length * 17 + 56;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(WIDTH * SCALE);
  canvas.height = Math.round(height * SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  ctx.textBaseline = 'top';
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, WIDTH, height);

  // Header band: logo, app name, date
  ctx.fillStyle = C.panel;
  ctx.fillRect(0, 0, WIDTH, headerH);
  ctx.fillStyle = C.line;
  ctx.fillRect(0, headerH - 1, WIDTH, 1);
  const logoSize = 40;
  if (logo) ctx.drawImage(logo, PAD, (headerH - logoSize) / 2, logoSize, logoSize);
  ctx.fillStyle = C.text;
  ctx.font = font(18, 700);
  ctx.fillText(BRAND_NAME, PAD + logoSize + 12, 18);
  ctx.fillStyle = C.faint;
  ctx.font = font(11, 600);
  ctx.fillText(BRAND_TAGLINE.toUpperCase(), PAD + logoSize + 12, 42);
  const stamp = `Compare Tool · ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  ctx.font = font(13, 500);
  ctx.fillStyle = C.muted;
  ctx.fillText(stamp, WIDTH - PAD - ctx.measureText(stamp).width, 30);

  // Title
  let y = headerH + 28;
  ctx.fillStyle = C.text;
  ctx.font = font(22, 700);
  titleLines.forEach((l) => {
    ctx.fillText(l, PAD, y);
    y += 30;
  });
  ctx.fillStyle = C.muted;
  ctx.font = font(13);
  subtitleLines.forEach((l) => {
    ctx.fillText(l, PAD, y);
    y += 19;
  });
  y += 16;

  // Details: what was selected
  if (details.length) {
    const boxH = detailRowHeights.reduce((a, b) => a + b, 0) + 16;
    ctx.fillStyle = C.panel;
    roundRect(ctx, PAD, y, inner, boxH, 10);
    ctx.fill();
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1;
    ctx.stroke();
    let ry = y + 12;
    detailRows.forEach((row, ri) => {
      row.forEach((d, ci) => {
        const x = PAD + ci * detailW + 16;
        ctx.fillStyle = C.faint;
        ctx.font = font(10, 700);
        ctx.fillText(d.label.toUpperCase(), x, ry);
        ctx.fillStyle = C.text;
        ctx.font = font(14, 600);
        wrap(ctx, d.value || '—', detailW - 20).forEach((l, li) => ctx.fillText(l, x, ry + 16 + li * 20));
      });
      ry += detailRowHeights[ri];
    });
    y += boxH + 20;
  }

  // Key numbers
  if (stats.length) {
    stats.forEach((s, i) => {
      const col = i % statCols;
      const row = Math.floor(i / statCols);
      const x = PAD + col * (statW + 12);
      const sy = y + row * (statH + 12);
      ctx.fillStyle = C.bg;
      roundRect(ctx, x, sy, statW, statH, 10);
      ctx.fill();
      ctx.strokeStyle = C.line;
      ctx.stroke();
      ctx.fillStyle = C.muted;
      ctx.font = font(12, 500);
      ctx.fillText(wrap(ctx, s.label, statW - 24)[0], x + 12, sy + 10);
      ctx.fillStyle = C.text;
      ctx.font = font(20, 700);
      ctx.fillText(s.value, x + 12, sy + 28);
      if (s.sub) {
        ctx.fillStyle = C.faint;
        ctx.font = font(11);
        ctx.fillText(wrap(ctx, s.sub, statW - 24)[0], x + 12, sy + 56);
      }
    });
    y += statRows * (statH + 12) + 8;
  }

  // Legend
  if (legend.length) {
    let x = PAD;
    ctx.font = font(13, 500);
    legend.forEach((item) => {
      ctx.globalAlpha = item.faded ? 0.45 : 1;
      ctx.fillStyle = item.color;
      roundRect(ctx, x, y + 3, 12, 12, 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = C.text;
      ctx.fillText(item.label, x + 18, y + 1);
      x += 18 + ctx.measureText(item.label).width + 24;
    });
    y += 32;
  }

  // Chart (vector, drawn at full resolution)
  ctx.drawImage(chart.img, PAD, y, chartW, chartH);
  y += chartH + 16;

  ctx.fillStyle = C.muted;
  ctx.font = font(12);
  noteLines.forEach((l) => {
    ctx.fillText(l, PAD, y);
    y += 17;
  });

  // Footer
  ctx.fillStyle = C.line;
  ctx.fillRect(PAD, height - 40, inner, 1);
  ctx.fillStyle = C.faint;
  ctx.font = font(11);
  ctx.fillText(`Generated by ${BRAND_NAME} · ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`, PAD, height - 28);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not create the image.');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${fileName.replace(/[^\w.-]+/g, '-')}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
