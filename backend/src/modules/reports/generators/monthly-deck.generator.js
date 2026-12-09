// backend/src/modules/reports/generators/monthly-deck.generator.js
// "Monthly Performance Report": a 16:9, slide-style PDF (one topic per page)
// built with PDFKit from monthly-deck-data.service.js. Every page compares
// this month with the previous one; pages without data are left out.
//
// Note: PDFKit's built-in Helvetica only covers Latin-1, so arrows and other
// symbols are drawn as shapes rather than typed as characters.

import PDFDocument from 'pdfkit';
import fs from 'fs';
import { reportStorageService } from '../services/report-storage.service.js';
import logger from '../../../utils/logger.js';

const W = 960;
const H = 540;
const PAD = 48;
const GOOD = '#059669';
const BAD = '#e11d48';
const MUTED = '#64748b';
const INK = '#0f172a';
const LINE = '#e2e8f0';
const SOFT = '#f8fafc';
const PREV = '#cbd5e1';

const n = (v) => (v === null || v === undefined || Number.isNaN(v) ? '-' : Math.round(Number(v)).toLocaleString('en-US'));
const compact = (v) => {
  if (v === null || v === undefined) return '-';
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, '')}K`;
  return n(v);
};
const pctStr = (v, d = 1) => (v === null || v === undefined ? '-' : `${Number(v).toFixed(d)}%`);
const change = (cur, prev) => (prev ? ((cur - prev) / prev) * 100 : cur ? null : 0);

export class MonthlyDeckGenerator {
  async generate(data, filename) {
    const { absolutePath } = reportStorageService.resolveFilePath(filename);
    const P = data.branding.brandPrimaryColor || '#4f46e5';
    const D = data.branding.brandSecondaryColor || '#0f172a';

    return new Promise((resolve, reject) => {
      try {
        const doc = new PDFDocument({
          size: [W, H],
          margin: 0,
          autoFirstPage: false,
          bufferPages: true,
          info: {
            Title: `${data.meta.websiteName} - Monthly Performance Report - ${data.meta.periodLabel}`,
            Author: data.branding.agencyName,
            Subject: 'Monthly Performance Report',
          },
        });
        const stream = fs.createWriteStream(absolutePath);
        doc.pipe(stream);
        const ctx = { doc, data, P, D, page: 0 };

        this.cover(ctx);
        this.glance(ctx);
        if (data.gsc.available) {
          this.gscOverview(ctx);
          if (data.gsc.topPages.length) this.topPages(ctx);
          if (data.gsc.topQueries.length) this.topQueries(ctx);
          if (data.gsc.topCountries.length) this.countries(ctx);
        }
        if (data.ga4.available) {
          this.overallTraffic(ctx);
          if (data.ga4.channels.length) this.channels(ctx);
          if (data.ga4.sources.length) this.sources(ctx);
          if (data.ga4.aiTools.length || data.ga4.aiLandingPages.length) this.aiTraffic(ctx);
          if (data.ga4.directLandingPages.length) this.directTraffic(ctx);
        }
        if ((data.gsc.available && data.gsc.trend.length > 1) || (data.ga4.available && data.ga4.trend.length > 1)) this.trends(ctx);
        if (data.bing.available || data.gscAi.available || data.clarity.available) this.otherSources(ctx);
        if (data.manual.workDone.length) this.cardsPage(ctx, 'SEO and content work', `What we did in ${data.meta.periodLabel}`, data.manual.workDone);
        if (data.manual.marketing.length) this.cardsPage(ctx, 'Marketing activities', data.meta.periodLabel, data.manual.marketing);
        if (data.manual.social.length) this.cardsPage(ctx, 'Social media highlights', data.meta.periodLabel, data.manual.social);
        if (data.manual.plan.length) this.cardsPage(ctx, 'Plan for next month', 'Priorities we will work on', data.manual.plan);
        if (data.manual.notes.length) this.cardsPage(ctx, 'Notes', '', data.manual.notes);
        this.closing(ctx);
        this.footers(ctx);

        doc.end();
        stream.on('finish', () => {
          const stats = fs.statSync(absolutePath);
          logger.info(`Generated monthly performance PDF ${filename} (${stats.size} bytes, ${ctx.page} pages)`);
          resolve({ filename, absolutePath, fileSize: stats.size });
        });
        stream.on('error', reject);
      } catch (err) {
        reject(err);
      }
    });
  }

  // ─── Page scaffolding ────────────────────────────────────────────────────

  newPage(ctx, title, subtitle) {
    const { doc, P } = ctx;
    doc.addPage({ size: [W, H], margin: 0 });
    ctx.page += 1;
    doc.rect(0, 0, W, H).fill('#ffffff');
    doc.rect(0, 0, 8, H).fill(P);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(24).text(title, PAD, 34, { width: W - PAD * 2 - 220, lineBreak: false });
    if (subtitle) doc.fillColor(MUTED).font('Helvetica').fontSize(11).text(subtitle, PAD, 66, { width: W - PAD * 2, lineBreak: false });
    // site name top right
    doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(`${ctx.data.meta.websiteName} | ${ctx.data.meta.periodLabel}`, W - PAD - 260, 40, { width: 260, align: 'right', lineBreak: false });
    doc.moveTo(PAD, 90).lineTo(W - PAD, 90).lineWidth(1).strokeColor(LINE).stroke();
  }

  footers(ctx) {
    const { doc, data } = ctx;
    const range = doc.bufferedPageRange();
    const bits = [data.branding.website, data.branding.contactEmail].filter(Boolean).map((s) => s.replace(/^https?:\/\//, ''));
    for (let i = 1; i < range.count - 1; i++) {
      doc.switchToPage(range.start + i);
      doc.fillColor(MUTED).font('Helvetica').fontSize(8);
      doc.text([data.branding.agencyName, ...bits].join('   |   '), PAD, H - 28, { width: W - PAD * 2 - 60, lineBreak: false });
      doc.text(`${i + 1} / ${range.count}`, W - PAD - 60, H - 28, { width: 60, align: 'right', lineBreak: false });
    }
  }

  /** Small right-pointing arrow drawn as a shape. */
  arrow(doc, x, y, size, color) {
    doc.save();
    doc.moveTo(x, y).lineTo(x + size, y).lineWidth(Math.max(1.5, size / 10)).strokeColor(color).stroke();
    doc.moveTo(x + size - size * 0.35, y - size * 0.3).lineTo(x + size, y).lineTo(x + size - size * 0.35, y + size * 0.3).strokeColor(color).stroke();
    doc.restore();
  }

  /** Coloured change label, e.g. "+11.4%"; lowerIsBetter flips the colours. */
  changeTag(doc, x, y, cur, prev, { lowerIsBetter = false, size = 11, width = 120, align = 'left' } = {}) {
    const c = change(cur, prev);
    let text;
    let color = MUTED;
    if (c === null) {
      text = 'new';
      color = GOOD;
    } else if (Math.abs(c) < 0.05) text = 'no change';
    else {
      text = `${c > 0 ? '+' : ''}${c.toFixed(1)}%`;
      const better = lowerIsBetter ? c < 0 : c > 0;
      color = better ? GOOD : BAD;
    }
    doc.fillColor(color).font('Helvetica-Bold').fontSize(size).text(text, x, y, { width, align, lineBreak: false });
  }

  /** Big "prev -> cur" block used on overview pages. */
  bigCompare(ctx, x, y, w, label, prev, cur, { fmt = n, lowerIsBetter = false, note } = {}) {
    const { doc, P, data } = ctx;
    doc.roundedRect(x, y, w, 150, 12).fill(SOFT);
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(10).text(label.toUpperCase(), x + 20, y + 18, { width: w - 40, lineBreak: false, characterSpacing: 0.5 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(data.meta.prevShortLabel, x + 20, y + 44, { lineBreak: false });
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(24).text(fmt(prev), x + 20, y + 58, { lineBreak: false });
    const pw = doc.widthOfString(fmt(prev));
    // The current value starts after whichever is wider: the old number or its period label
    const prevLabelW = doc.font('Helvetica').fontSize(9).widthOfString(data.meta.prevShortLabel);
    const curX = x + 20 + Math.max(pw + 48, prevLabelW + 16);
    this.arrow(doc, curX - 36, y + 72, 22, MUTED);
    doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(data.meta.shortLabel, curX, y + 44, { lineBreak: false });
    doc.fillColor(P).font('Helvetica-Bold').fontSize(34).text(fmt(cur), curX, y + 52, { lineBreak: false });
    this.changeTag(doc, x + 20, y + 104, cur, prev, { lowerIsBetter, size: 13 });
    if (note) doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(note, x + 20, y + 124, { width: w - 40, lineBreak: false });
  }

  /** Table with header, zebra rows and text truncated to fit. */
  table(ctx, x, y, cols, rows, { rowH = 24, maxRows = 12, font = 10 } = {}) {
    const { doc } = ctx;
    const w = cols.reduce((a, c) => a + c.w, 0);
    doc.roundedRect(x, y, w, rowH, 6).fill('#eef2ff');
    let cx = x;
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#334155');
    for (const c of cols) {
      // Shrink long headers (e.g. "Dec 25–May 26") so they stay on one line
      let hs = 9;
      while (hs > 6.5 && doc.fontSize(hs).widthOfString(c.label) > c.w - 16) hs -= 0.5;
      doc.text(c.label, cx + 8, y + rowH / 2 - hs / 2 - 0.5, { width: c.w - 16, align: c.align || 'left', lineBreak: false });
      doc.fontSize(9);
      cx += c.w;
    }
    rows.slice(0, maxRows).forEach((r, i) => {
      const ry = y + rowH * (i + 1);
      if (i % 2 === 1) doc.rect(x, ry, w, rowH).fill(SOFT);
      let cx2 = x;
      for (const c of cols) {
        const v = c.value(r, i);
        if (c.render) c.render(doc, cx2, ry, c.w, rowH, r, i);
        else {
          doc.font(c.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(font).fillColor(c.color ? c.color(r) : INK);
          let s = v === null || v === undefined ? '-' : String(v);
          const maxW = c.w - 16;
          if (doc.widthOfString(s) > maxW) {
            while (s.length > 3 && doc.widthOfString(`${s}...`) > maxW) s = s.slice(0, -1);
            s = `${s}...`;
          }
          doc.text(s, cx2 + 8, ry + rowH / 2 - font / 2 + 1, { width: maxW, align: c.align || 'left', lineBreak: false });
        }
        cx2 += c.w;
      }
    });
    return y + rowH * (Math.min(rows.length, maxRows) + 1);
  }

  changeCell(lowerIsBetter = false) {
    return (doc, x, y, w, h, r) => this.changeTag(doc, x + 8, y + h / 2 - 5, r.cur, r.prev, { lowerIsBetter, size: 10, width: w - 16, align: 'right' });
  }

  diffCell() {
    return (doc, x, y, w, h, r) => {
      const d = r.cur - r.prev;
      doc.font('Helvetica-Bold').fontSize(10).fillColor(d > 0 ? GOOD : d < 0 ? BAD : MUTED).text(`${d > 0 ? '+' : ''}${n(d)}`, x + 8, y + h / 2 - 5, { width: w - 16, align: 'right', lineBreak: false });
    };
  }

  /** Column chart; data [{ label, value }]. The last bar is highlighted. */
  columns(ctx, x, y, w, h, series, { color, fmt = compact, title } = {}) {
    const { doc, P } = ctx;
    if (title) doc.fillColor(INK).font('Helvetica-Bold').fontSize(11).text(title, x, y - 22, { width: w, lineBreak: false });
    const max = Math.max(1, ...series.map((s) => s.value || 0));
    const gap = 12;
    const bw = Math.min(56, (w - gap * (series.length - 1)) / Math.max(1, series.length));
    const total = bw * series.length + gap * (series.length - 1);
    let bx = x + (w - total) / 2;
    doc.moveTo(x, y + h).lineTo(x + w, y + h).lineWidth(1).strokeColor(LINE).stroke();
    series.forEach((s, i) => {
      const bh = Math.max(2, ((s.value || 0) / max) * (h - 18));
      const last = i === series.length - 1;
      doc.roundedRect(bx, y + h - bh, bw, bh, 3).fill(last ? color || P : PREV);
      doc.fillColor(last ? INK : MUTED).font(last ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).text(fmt(s.value), bx - 10, y + h - bh - 13, { width: bw + 20, align: 'center', lineBreak: false });
      doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(s.label, bx - 10, y + h + 6, { width: bw + 20, align: 'center', lineBreak: false });
      bx += bw + gap;
    });
  }

  /** Horizontal "last month vs this month" bars per row. */
  pairedBars(ctx, x, y, w, rows, { maxRows = 8, rowH = 34, labelW = 150 } = {}) {
    const { doc, P, data } = ctx;
    const list = rows.slice(0, maxRows);
    const max = Math.max(1, ...list.flatMap((r) => [r.cur, r.prev]));
    const barW = w - labelW - 70;
    list.forEach((r, i) => {
      const ry = y + i * rowH;
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(r.name, x, ry + 6, { width: labelW - 10, lineBreak: false });
      const pw = Math.max(1, (r.prev / max) * barW);
      const cw = Math.max(1, (r.cur / max) * barW);
      doc.rect(x + labelW, ry + 2, pw, 10).fill(PREV);
      doc.rect(x + labelW, ry + 15, cw, 12).fill(P);
      doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(n(r.prev), x + labelW + pw + 6, ry + 2, { lineBreak: false });
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text(n(r.cur), x + labelW + cw + 6, ry + 16, { lineBreak: false });
    });
    // legend
    const ly = y + list.length * rowH + 6;
    doc.rect(x + labelW, ly, 10, 8).fill(PREV);
    doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(data.meta.prevLabel, x + labelW + 14, ly, { lineBreak: false });
    const secondX = x + labelW + 14 + doc.widthOfString(data.meta.prevLabel) + 20;
    doc.rect(secondX, ly, 10, 8).fill(P);
    doc.text(data.meta.periodLabel, secondX + 14, ly, { lineBreak: false });
  }

  /** Key numbers tile (small). */
  tile(ctx, x, y, w, label, cur, prev, { fmt = n, lowerIsBetter = false } = {}) {
    const { doc, P, data } = ctx;
    doc.roundedRect(x, y, w, 92, 10).fill(SOFT);
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(8.5).text(label.toUpperCase(), x + 14, y + 12, { width: w - 28, lineBreak: false, characterSpacing: 0.4 });
    doc.fillColor(P).font('Helvetica-Bold').fontSize(22).text(fmt(cur), x + 14, y + 30, { width: w - 28, lineBreak: false });
    if (prev !== undefined && prev !== null) {
      doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(`${data.meta.prevShortLabel}: ${fmt(prev)}`, x + 14, y + 64, { width: w - 90, lineBreak: false });
      this.changeTag(doc, x + w - 84, y + 63, cur, prev, { lowerIsBetter, size: 9.5, width: 70, align: 'right' });
    }
  }

  // ─── Pages ───────────────────────────────────────────────────────────────

  cover(ctx) {
    const { doc, data, P, D } = ctx;
    doc.addPage({ size: [W, H], margin: 0 });
    ctx.page += 1;
    doc.rect(0, 0, W, H).fill(D);
    doc.rect(0, 0, W * 0.42, H).fill(P);
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(13).text('MONTHLY PERFORMANCE REPORT', 56, 70, { characterSpacing: 2, lineBreak: false });
    const [month, year] = data.meta.periodLabel.split(' ');
    const wholeMonth = year && /^\d{4}$/.test(year);
    const big = wholeMonth ? month.toUpperCase() : data.meta.periodLabel;
    // Shrink the month name until it fits the coloured panel, year just below
    const maxW = W * 0.42 - 100;
    let fsz = wholeMonth ? 60 : 34;
    doc.font('Helvetica-Bold');
    while (fsz > 18 && doc.fontSize(fsz).widthOfString(big) > maxW) fsz -= 2;
    doc.fillColor('#ffffff').fontSize(fsz).text(big, 56, 170, { lineBreak: false });
    if (wholeMonth) doc.font('Helvetica').fontSize(40).text(year, 56, 170 + fsz + 6, { lineBreak: false });
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(30).text(data.meta.websiteName, W * 0.42 + 56, 170, { width: W * 0.58 - 100 });
    doc.fillColor('#cbd5e1').font('Helvetica').fontSize(14).text(data.meta.domain, W * 0.42 + 56, doc.y + 6, { width: W * 0.58 - 100 });
    if (data.meta.clientName && data.meta.clientName !== data.meta.websiteName) doc.text(`Client: ${data.meta.clientName}`, W * 0.42 + 56, doc.y + 4, { width: W * 0.58 - 100 });
    doc.fillColor('#94a3b8').fontSize(11).text(`Compared with ${data.meta.prevLabel}`, W * 0.42 + 56, doc.y + 18, { width: W * 0.58 - 100 });
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(12).text(`Prepared by ${data.branding.agencyName}`, W * 0.42 + 56, H - 96, { width: W * 0.58 - 100, lineBreak: false });
    const contact = [data.branding.website, data.branding.contactEmail].filter(Boolean).map((s) => s.replace(/^https?:\/\//, '')).join('   |   ');
    if (contact) doc.fillColor('#cbd5e1').font('Helvetica').fontSize(10).text(contact, W * 0.42 + 56, H - 74, { width: W * 0.58 - 100, lineBreak: false });
  }

  glance(ctx) {
    const { doc, data } = ctx;
    this.newPage(ctx, 'At a glance', `${data.meta.periodLabel} compared with ${data.meta.prevLabel}`);
    const tiles = [];
    if (data.gsc.available) {
      tiles.push(['Google clicks', data.gsc.cur.clicks, data.gsc.prev.clicks, {}]);
      tiles.push(['Impressions', data.gsc.cur.impressions, data.gsc.prev.impressions, { fmt: compact }]);
      tiles.push(['Average CTR', data.gsc.cur.ctr, data.gsc.prev.ctr, { fmt: (v) => pctStr(v, 2) }]);
      tiles.push(['Average position', data.gsc.cur.position, data.gsc.prev.position, { fmt: (v) => (v === null ? '-' : v.toFixed(1)), lowerIsBetter: true }]);
    }
    if (data.ga4.available) {
      tiles.push(['Organic sessions', data.ga4.cur.organic, data.ga4.prev.organic, {}]);
      tiles.push(['All sessions', data.ga4.cur.sessions, data.ga4.prev.sessions, {}]);
      tiles.push(['AI assistant visits', data.ga4.cur.ai, data.ga4.prev.ai, {}]);
      tiles.push(['Users', data.ga4.cur.users, data.ga4.prev.users, {}]);
    }
    const cols = 4;
    const tw = (W - PAD * 2 - 16 * (cols - 1)) / cols;
    tiles.slice(0, 8).forEach(([label, cur, prev, opt], i) => {
      this.tile(ctx, PAD + (i % cols) * (tw + 16), 110 + Math.floor(i / cols) * 106, tw, label, cur, prev, opt);
    });
    const hy = 110 + Math.ceil(Math.min(tiles.length, 8) / cols) * 106 + 8;
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(13).text('Key points', PAD, hy, { lineBreak: false });
    let y = hy + 22;
    for (const h of data.highlights.slice(0, 6)) {
      if (y > H - 60) break;
      doc.circle(PAD + 5, y + 6, 3.5).fill(h.tone === 'good' ? GOOD : h.tone === 'bad' ? BAD : ctx.P);
      doc.fillColor(INK).font('Helvetica').fontSize(11).text(h.text, PAD + 18, y, { width: W - PAD * 2 - 20, lineBreak: false });
      y += 20;
    }
    if (!tiles.length) doc.fillColor(MUTED).font('Helvetica').fontSize(12).text('Search Console and GA4 are not connected for this website, so there are no numbers to show.', PAD, 130);
  }

  gscOverview(ctx) {
    const { doc, data, P } = ctx;
    const g = data.gsc;
    this.newPage(ctx, 'Google Search Console', `How the website appeared in Google Search: ${data.meta.periodLabel} vs ${data.meta.prevLabel}`);
    const bw = (W - PAD * 2 - 20) / 2;
    this.bigCompare(ctx, PAD, 108, bw, 'Total clicks', g.prev.clicks, g.cur.clicks);
    this.bigCompare(ctx, PAD + bw + 20, 108, bw, 'Total impressions', g.prev.impressions, g.cur.impressions, { fmt: compact });
    // small stats
    doc.fillColor(MUTED).font('Helvetica').fontSize(10).text(
      `Average CTR ${pctStr(g.prev.ctr, 2)} to ${pctStr(g.cur.ctr, 2)}     |     Average position ${g.prev.position ?? '-'} to ${g.cur.position ?? '-'} (lower is better)`,
      PAD, 270, { width: W - PAD * 2, lineBreak: false }
    );
    // daily chart: clicks bars + impressions line
    const cx = PAD;
    const cy = 300;
    const cw = W - PAD * 2;
    const ch = 170;
    const days = g.daily;
    if (days.length) {
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(11).text(`Daily clicks and impressions, ${data.meta.periodLabel}`, cx, cy, { lineBreak: false });
      const top = cy + 24;
      const maxC = Math.max(1, ...days.map((d) => d.clicks));
      const maxI = Math.max(1, ...days.map((d) => d.impressions));
      const step = cw / days.length;
      doc.moveTo(cx, top + ch - 20).lineTo(cx + cw, top + ch - 20).lineWidth(1).strokeColor(LINE).stroke();
      days.forEach((d, i) => {
        const bh = (d.clicks / maxC) * (ch - 40);
        doc.rect(cx + i * step + step * 0.2, top + ch - 20 - bh, step * 0.6, bh).fill(P);
      });
      doc.save();
      days.forEach((d, i) => {
        const px = cx + i * step + step / 2;
        const py = top + ch - 20 - (d.impressions / maxI) * (ch - 40);
        if (i === 0) doc.moveTo(px, py);
        else doc.lineTo(px, py);
      });
      doc.lineWidth(2).strokeColor('#f59e0b').stroke();
      doc.restore();
      [0, Math.floor(days.length / 2), days.length - 1].forEach((i) => {
        doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(days[i].date.slice(5).replace('-', '/'), cx + i * step - 10, top + ch - 14, { width: step + 20, align: 'center', lineBreak: false });
      });
      doc.rect(cx + cw - 220, cy + 2, 10, 8).fill(P);
      doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(`Clicks (max ${n(maxC)}/day)`, cx + cw - 206, cy + 1, { lineBreak: false });
      doc.rect(cx + cw - 100, cy + 5, 12, 2).fill('#f59e0b');
      doc.text(`Impressions`, cx + cw - 84, cy + 1, { lineBreak: false });
    }
  }

  topPages(ctx) {
    const { data } = ctx;
    this.newPage(ctx, 'Top pages in Google Search', `Pages with the most clicks in ${data.meta.periodLabel}`);
    const rows = data.gsc.topPages.map((p) => ({ ...p, cur: p.clicks, prev: p.prevClicks, path: p.page.replace(/^https?:\/\/[^/]+/, '') || '/' }));
    this.table(
      ctx,
      PAD,
      108,
      [
        { label: 'Page', w: 370, value: (r) => r.path, bold: true },
        { label: 'Clicks', w: 90, align: 'right', value: (r) => n(r.clicks), bold: true },
        { label: data.meta.prevShortLabel, w: 90, align: 'right', value: (r) => n(r.prevClicks), color: () => MUTED },
        { label: 'Change', w: 100, align: 'right', render: this.diffCell() },
        { label: 'Impressions', w: 110, align: 'right', value: (r) => n(r.impressions) },
        { label: 'CTR', w: 52, align: 'right', value: (r) => pctStr(r.ctr, 1) },
        { label: 'Position', w: 52, align: 'right', value: (r) => r.position ?? '-' },
      ].map((c) => ({ value: () => '', ...c })),
      rows,
      { rowH: 32, maxRows: 10 }
    );
  }

  topQueries(ctx) {
    const { doc, data, P } = ctx;
    const g = data.gsc;
    this.newPage(ctx, 'Top search queries', `What people searched for in ${data.meta.periodLabel}`);
    const rows = g.topQueries.map((q) => ({ ...q, cur: q.clicks, prev: q.prevClicks }));
    this.table(
      ctx,
      PAD,
      108,
      [
        { label: 'Query', w: 250, value: (r) => r.query, bold: true },
        {
          label: 'Type',
          w: 92,
          render: (d, x, y, w, h, r) => {
            const label = r.branded ? 'Branded' : 'Non-branded';
            d.font('Helvetica-Bold').fontSize(8);
            const tw = d.widthOfString(label) + 12;
            d.roundedRect(x + 8, y + h / 2 - 8, tw, 16, 8).fill(r.branded ? '#ede9fe' : '#e0f2fe');
            d.fillColor(r.branded ? '#6d28d9' : '#0369a1').text(label, x + 14, y + h / 2 - 4, { lineBreak: false });
          },
        },
        { label: 'Clicks', w: 64, align: 'right', value: (r) => n(r.clicks), bold: true },
        { label: data.meta.prevShortLabel, w: 64, align: 'right', value: (r) => n(r.prevClicks), color: () => MUTED },
        { label: 'Impr.', w: 70, align: 'right', value: (r) => compact(r.impressions) },
        { label: 'Pos.', w: 50, align: 'right', value: (r) => r.position ?? '-' },
      ].map((c) => ({ value: () => '', ...c })),
      rows,
      { rowH: 28, maxRows: 12 }
    );
    // branded vs non-branded box
    const bx = PAD + 610;
    const bw = W - PAD - bx;
    const b = g.branded.cur;
    const bp = g.branded.prev;
    doc.roundedRect(bx, 108, bw, 316, 12).fill(SOFT);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(12).text('Branded vs non-branded', bx + 18, 124, { width: bw - 36, lineBreak: false });
    doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(`Brand words: ${g.brandTerms.join(', ')}`, bx + 18, 142, { width: bw - 36, height: 22 });
    const block = (y, label, cur, prev, color) => {
      doc.fillColor(color).font('Helvetica-Bold').fontSize(10).text(label, bx + 18, y, { lineBreak: false });
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(22).text(n(cur.clicks), bx + 18, y + 16, { lineBreak: false });
      doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(`clicks  (${data.meta.prevShortLabel}: ${n(prev.clicks)})`, bx + 18 + doc.widthOfString(n(cur.clicks)) * 2.2 + 8, y + 26, { lineBreak: false });
      this.changeTag(doc, bx + 18, y + 46, cur.clicks, prev.clicks, { size: 9.5 });
      doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(`${n(cur.queries)} queries  |  ${compact(cur.impressions)} impressions`, bx + 18, y + 62, { width: bw - 36, lineBreak: false });
    };
    block(176, 'BRANDED', b.branded, bp.branded, '#6d28d9');
    block(266, 'NON-BRANDED', b.nonBranded, bp.nonBranded, '#0369a1');
    if (g.unlistedQueryClicks > 0) {
      doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(`${n(g.unlistedQueryClicks)} clicks came from searches Google keeps anonymous, so they are not in any query.`, bx + 18, 360, { width: bw - 36 });
    }
    void P;
  }

  countries(ctx) {
    const { doc, data } = ctx;
    const g = data.gsc;
    this.newPage(ctx, 'Clicks by country', `Google Search clicks: ${data.meta.prevLabel} vs ${data.meta.periodLabel}`);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(12).text('Top countries', PAD, 106, { lineBreak: false });
    this.table(
      ctx,
      PAD,
      126,
      [
        { label: 'Country', w: 170, value: (r) => r.name, bold: true },
        { label: data.meta.prevShortLabel, w: 80, align: 'right', value: (r) => n(r.prev), color: () => MUTED },
        { label: data.meta.shortLabel, w: 80, align: 'right', value: (r) => n(r.cur), bold: true },
        { label: 'Diff.', w: 76, align: 'right', render: this.diffCell() },
      ].map((c) => ({ value: () => '', ...c })),
      g.topCountries,
      { rowH: 32, maxRows: 8 }
    );
    const x2 = PAD + 450;
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(12).text('Biggest changes', x2, 106, { lineBreak: false });
    this.table(
      ctx,
      x2,
      126,
      [
        { label: 'Country', w: 170, value: (r) => r.name, bold: true },
        { label: data.meta.prevShortLabel, w: 80, align: 'right', value: (r) => n(r.prev), color: () => MUTED },
        { label: data.meta.shortLabel, w: 80, align: 'right', value: (r) => n(r.cur), bold: true },
        { label: 'Diff.', w: 84, align: 'right', render: this.diffCell() },
      ].map((c) => ({ value: () => '', ...c })),
      g.countryMovers,
      { rowH: 32, maxRows: 8 }
    );
  }

  overallTraffic(ctx) {
    const { doc, data } = ctx;
    const a = data.ga4;
    this.newPage(ctx, 'Overall website traffic', `Google Analytics 4: ${data.meta.prevLabel} vs ${data.meta.periodLabel}`);
    const bw = (W - PAD * 2 - 20) / 2;
    this.bigCompare(ctx, PAD, 108, bw, 'Organic search sessions', a.prev.organic, a.cur.organic, { note: 'Visits that came from search engines' });
    this.bigCompare(ctx, PAD + bw + 20, 108, bw, 'AI assistant sessions', a.prev.ai, a.cur.ai, { note: 'Visits from ChatGPT, Gemini, Perplexity, Claude, Copilot and others' });
    const tw = (W - PAD * 2 - 48) / 4;
    this.tile(ctx, PAD, 284, tw, 'All sessions', a.cur.sessions, a.prev.sessions);
    this.tile(ctx, PAD + (tw + 16), 284, tw, 'Users', a.cur.users, a.prev.users);
    this.tile(ctx, PAD + (tw + 16) * 2, 284, tw, 'Direct sessions', a.cur.direct, a.prev.direct);
    this.tile(ctx, PAD + (tw + 16) * 3, 284, tw, 'Engagement rate', a.cur.engagementRate, a.prev.engagementRate, { fmt: (v) => pctStr(v, 1) });
    const aiChannel = a.channels.find((c) => c.name === 'AI Assistant');
    const notes = ['Sessions are counted by GA4 on the website; Search Console clicks are counted by Google, so the two never match exactly.'];
    if (aiChannel) {
      notes.push(
        `AI assistant sessions count every visit referred by an AI tool. GA4's own "AI Assistant" channel shows ${n(aiChannel.prev)} to ${n(aiChannel.cur)}, because GA4 files some AI referrals under other channels.`
      );
    }
    doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(notes.join('\n'), PAD, 400, { width: W - PAD * 2, lineGap: 3 });
  }

  channels(ctx) {
    const { data } = ctx;
    this.newPage(ctx, 'Traffic by channel', `Sessions by how visitors arrived: ${data.meta.prevLabel} vs ${data.meta.periodLabel}`);
    const rows = data.ga4.channels.filter((c) => c.cur || c.prev);
    this.pairedBars(ctx, PAD, 112, 470, rows, { maxRows: 8, rowH: 40 });
    this.table(
      ctx,
      PAD + 500,
      108,
      [
        { label: 'Channel', w: 150, value: (r) => r.name, bold: true },
        { label: data.meta.prevShortLabel, w: 70, align: 'right', value: (r) => n(r.prev), color: () => MUTED },
        { label: data.meta.shortLabel, w: 70, align: 'right', value: (r) => n(r.cur), bold: true },
        { label: 'Change', w: 74, align: 'right', render: this.changeCell() },
      ].map((c) => ({ value: () => '', ...c })),
      rows,
      { rowH: 32, maxRows: 10 }
    );
  }

  sources(ctx) {
    const { data } = ctx;
    this.newPage(ctx, 'Traffic by source', `Search engines, AI assistants and sites that sent visitors: ${data.meta.prevLabel} vs ${data.meta.periodLabel}`);
    const rows = data.ga4.sources;
    this.pairedBars(ctx, PAD, 112, 470, rows, { maxRows: 8, rowH: 40 });
    this.table(
      ctx,
      PAD + 500,
      108,
      [
        { label: 'Source', w: 150, value: (r) => r.name, bold: true },
        { label: data.meta.prevShortLabel, w: 70, align: 'right', value: (r) => n(r.prev), color: () => MUTED },
        { label: data.meta.shortLabel, w: 70, align: 'right', value: (r) => n(r.cur), bold: true },
        { label: 'Change', w: 74, align: 'right', render: this.changeCell() },
      ].map((c) => ({ value: () => '', ...c })),
      rows,
      { rowH: 32, maxRows: 10 }
    );
  }

  aiTraffic(ctx) {
    const { doc, data } = ctx;
    const a = data.ga4;
    this.newPage(ctx, 'Traffic from AI assistants', `ChatGPT, Gemini, Perplexity, Claude and Copilot: ${data.meta.periodLabel}`);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(12).text('Sessions by AI tool', PAD, 106, { lineBreak: false });
    this.table(
      ctx,
      PAD,
      126,
      [
        { label: 'AI tool', w: 140, value: (r) => r.name, bold: true },
        { label: data.meta.prevShortLabel, w: 70, align: 'right', value: (r) => n(r.prev), color: () => MUTED },
        { label: data.meta.shortLabel, w: 70, align: 'right', value: (r) => n(r.cur), bold: true },
        { label: 'Change', w: 74, align: 'right', render: this.changeCell() },
      ].map((c) => ({ value: () => '', ...c })),
      a.aiTools,
      { rowH: 32, maxRows: 8 }
    );
    const x2 = PAD + 390;
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(12).text('Pages AI visitors landed on', x2, 106, { lineBreak: false });
    this.table(
      ctx,
      x2,
      126,
      [
        { label: 'Landing page', w: 330, value: (r) => r.path, bold: true },
        { label: 'Sessions', w: 80, align: 'right', value: (r) => n(r.cur) },
        { label: 'Engaged', w: 64, align: 'right', value: (r) => pctStr(r.engagementRate, 0) },
      ].map((c) => ({ value: () => '', ...c })),
      a.aiLandingPages,
      { rowH: 32, maxRows: 9 }
    );
  }

  directTraffic(ctx) {
    const { data } = ctx;
    this.newPage(ctx, 'Direct traffic', `Pages people opened directly (typed address, bookmarks, apps): ${data.meta.prevLabel} vs ${data.meta.periodLabel}`);
    this.table(
      ctx,
      PAD,
      108,
      [
        { label: 'Landing page', w: 470, value: (r) => r.path, bold: true },
        { label: data.meta.prevShortLabel, w: 90, align: 'right', value: (r) => n(r.prev), color: () => MUTED },
        { label: data.meta.shortLabel, w: 90, align: 'right', value: (r) => n(r.cur), bold: true },
        { label: 'Change', w: 104, align: 'right', render: this.changeCell() },
        { label: 'Engaged', w: 110, align: 'right', value: (r) => pctStr(r.engagementRate, 0) },
      ].map((c) => ({ value: () => '', ...c })),
      data.ga4.directLandingPages,
      { rowH: 34, maxRows: 10 }
    );
  }

  trends(ctx) {
    const { data, P } = ctx;
    this.newPage(ctx, '6-month trends', 'Month by month, ending with this report\'s month');
    const charts = [];
    const lbl = (ym) => `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(ym.slice(5)) - 1]} ${ym.slice(2, 4)}`;
    if (data.gsc.available && data.gsc.trend.length > 1) charts.push(['Google Search clicks', data.gsc.trend.map((m) => ({ label: lbl(m.month), value: m.clicks })), P]);
    if (data.ga4.available && data.ga4.trend.length > 1) {
      charts.push(['Organic search sessions (GA4)', data.ga4.trend.map((m) => ({ label: lbl(m.month), value: m.organic })), '#0ea5e9']);
      charts.push(['AI assistant sessions (GA4)', data.ga4.trend.map((m) => ({ label: lbl(m.month), value: m.ai })), '#7c3aed']);
    }
    const cw = (W - PAD * 2 - 30 * (charts.length - 1)) / charts.length;
    charts.forEach(([title, series, color], i) => this.columns(ctx, PAD + i * (cw + 30), 140, cw, 300, series, { color, title }));
  }

  otherSources(ctx) {
    const { data } = ctx;
    this.newPage(ctx, 'Other sources', `${data.meta.prevLabel} vs ${data.meta.periodLabel}`);
    const tiles = [];
    if (data.bing.available) {
      tiles.push(['Bing clicks', data.bing.cur.clicks, data.bing.prev.clicks]);
      tiles.push(['Bing impressions', data.bing.cur.impressions, data.bing.prev.impressions]);
    }
    if (data.gscAi.available) {
      tiles.push(['Google AI features: clicks', data.gscAi.cur.clicks, data.gscAi.prev.days ? data.gscAi.prev.clicks : null]);
      tiles.push(['Google AI features: impressions', data.gscAi.cur.impressions, data.gscAi.prev.days ? data.gscAi.prev.impressions : null]);
    }
    if (data.clarity.available) {
      tiles.push(['Clarity sessions', data.clarity.cur.sessions, data.clarity.prev.days ? data.clarity.prev.sessions : null]);
      tiles.push(['Rage clicks (Clarity)', data.clarity.cur.rageClickCount, data.clarity.prev.days ? data.clarity.prev.rageClickCount : null]);
    }
    const tw = (W - PAD * 2 - 32) / 3;
    tiles.forEach(([label, cur, prev], i) => this.tile(ctx, PAD + (i % 3) * (tw + 16), 112 + Math.floor(i / 3) * 108, tw, label, cur, prev, { lowerIsBetter: /rage/i.test(label) }));
    if (data.gscAi.available) {
      ctx.doc.fillColor(MUTED).font('Helvetica').fontSize(9).text('Google AI features = AI Overviews and AI Mode in Google Search, from the Search Console Generative AI report.', PAD, 112 + Math.ceil(tiles.length / 3) * 108 + 6, { width: W - PAD * 2 });
    }
  }

  /** Typed-in lists (work done, plan...) as cards, like a slide. */
  cardsPage(ctx, title, subtitle, items) {
    const { doc, P } = ctx;
    const perPage = 8;
    for (let start = 0; start < items.length; start += perPage) {
      this.newPage(ctx, start ? `${title} (continued)` : title, subtitle);
      const chunk = items.slice(start, start + perPage);
      const cols = 2;
      const cw = (W - PAD * 2 - 20) / cols;
      const ch = 78;
      chunk.forEach((item, i) => {
        const x = PAD + (i % cols) * (cw + 20);
        const y = 108 + Math.floor(i / cols) * (ch + 14);
        doc.roundedRect(x, y, cw, ch, 10).fill(SOFT);
        doc.roundedRect(x, y, 6, ch, 3).fill(P);
        doc.fillColor(INK).font('Helvetica-Bold').fontSize(12.5).text(item, x + 22, y + 16, { width: cw - 40, height: ch - 24, ellipsis: true });
      });
    }
  }

  closing(ctx) {
    const { doc, data, P, D } = ctx;
    doc.addPage({ size: [W, H], margin: 0 });
    ctx.page += 1;
    doc.rect(0, 0, W, H).fill(D);
    doc.rect(0, H - 10, W, 10).fill(P);
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(44).text('Thank you', 80, 170, { lineBreak: false });
    doc.fillColor('#cbd5e1').font('Helvetica').fontSize(14).text(`${data.meta.websiteName} | ${data.meta.periodLabel}`, 80, 228, { lineBreak: false });
    let y = 300;
    const row = (label, value) => {
      if (!value) return;
      doc.fillColor('#94a3b8').font('Helvetica-Bold').fontSize(10).text(label.toUpperCase(), 80, y, { characterSpacing: 1, lineBreak: false });
      doc.fillColor('#ffffff').font('Helvetica').fontSize(14).text(value, 80, y + 15, { lineBreak: false });
      y += 48;
    };
    row('Prepared by', data.branding.agencyName);
    row('Website', data.branding.website && data.branding.website.replace(/^https?:\/\//, ''));
    row('Email', data.branding.contactEmail);
    if (data.branding.footerText) doc.fillColor('#94a3b8').font('Helvetica').fontSize(10).text(data.branding.footerText, 80, H - 60, { width: W - 160, lineBreak: false });
  }
}

export const monthlyDeckGenerator = new MonthlyDeckGenerator();
export default monthlyDeckGenerator;
