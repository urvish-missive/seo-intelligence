// backend/src/modules/notifications/notification.service.js
// Per-client email: daily / weekly / monthly overview reports and alerts
// (country surges, traffic spikes or drops, ranking / CTR drops, sync failures).
// One email per client. A scheduler checks every hour what is due.

import prisma from '../../config/database.js';
import logger from '../../utils/logger.js';
import { emailService, escapeHtml } from '../email/email.service.js';
import { NotFoundError, AppError } from '../../middleware/errorHandler.js';

export const ALERT_TYPES = ['country', 'traffic', 'ranking', 'sync'];
const SEND_HOUR = 9; // reports go out from 09:00 in the client's time zone

// ── Thresholds (kept modest so alerts mean something) ────────────────────────
const T = {
  baselineDays: 14,
  trafficMinAvg: 20, // ignore tiny sites
  trafficUp: 0.6, // +60 %
  trafficDown: 0.4, // -40 %
  countryMinSessions: 15,
  countryNewAvg: 2, // "new" country: under 2 sessions a day before
  countrySurge: 4, // 4x its usual level
  positionWorse: 3, // average position worse by 3+
  positionMinImpr: 100,
  ctrDrop: 0.4, // CTR down 40 %+
  ctrMinImpr: 200,
  maxDataAgeDays: 5, // don't alert on old data
};

// ── Dates (data dates are 'YYYY-MM-DD' strings) ─────────────────────────────
const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s) => new Date(`${s}T00:00:00Z`);
const addDays = (s, n) => {
  const d = parse(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
};

function localNow(timezone) {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' })
        .formatToParts(new Date())
        .map((p) => [p.type, p.value])
    );
    return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), weekday: parts.weekday };
  } catch {
    const d = new Date();
    return { date: fmt(d), hour: d.getUTCHours(), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()] };
  }
}

/** Current and previous date ranges for a report period, relative to "today" (client time). */
export function periodRanges(period, today) {
  const y = addDays(today, -1);
  if (period === 'daily') return { label: 'Daily', cur: [y, y], prev: [addDays(y, -1), addDays(y, -1)], key: y };
  if (period === 'weekly') {
    const dow = (parse(today).getUTCDay() + 6) % 7; // Monday = 0
    const end = addDays(today, -dow - 1); // last Sunday
    const start = addDays(end, -6);
    return { label: 'Weekly', cur: [start, end], prev: [addDays(start, -7), addDays(end, -7)], key: start };
  }
  // monthly: previous calendar month
  const t = parse(today);
  const start = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1));
  const end = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0));
  const pStart = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 2, 1));
  const pEnd = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 0));
  return { label: 'Monthly', cur: [fmt(start), fmt(end)], prev: [fmt(pStart), fmt(pEnd)], key: fmt(start).slice(0, 7) };
}

// ── Settings ────────────────────────────────────────────────────────────────
const parseList = (raw, fallback = []) => {
  try {
    const v = JSON.parse(raw || 'null');
    return Array.isArray(v) ? v : fallback;
  } catch {
    return fallback;
  }
};

function present(row, client) {
  return {
    clientId: client.id,
    clientName: client.name,
    timezone: client.timezone || 'UTC',
    recipients: parseList(row?.recipients),
    dailyReport: Boolean(row?.dailyReport),
    weeklyReport: Boolean(row?.weeklyReport),
    monthlyReport: Boolean(row?.monthlyReport),
    alertsEnabled: Boolean(row?.alertsEnabled),
    alertTypes: row ? parseList(row.alertTypes, ALERT_TYPES) : ALERT_TYPES,
    lastSent: { daily: row?.lastDailyFor || null, weekly: row?.lastWeeklyFor || null, monthly: row?.lastMonthlyFor || null },
  };
}

async function loadClient(workspaceId, clientId) {
  const client = await prisma.client.findFirst({ where: { id: clientId, workspaceId }, select: { id: true, name: true, timezone: true, workspaceId: true } });
  if (!client) throw new NotFoundError('Client');
  return client;
}

// ── Data for one website and range ─────────────────────────────────────────
async function websiteNumbers(websiteId, [from, to]) {
  const range = { websiteId, date: { gte: from, lte: to } };
  const [ga, gsc] = await Promise.all([
    prisma.gA4DailyMetric.aggregate({ where: range, _sum: { sessions: true, totalUsers: true, conversions: true, organicSessions: true }, _count: true }),
    prisma.gSCDailyMetric.findMany({ where: range, select: { clicks: true, impressions: true, avgPosition: true } }),
  ]);
  const clicks = gsc.reduce((a, r) => a + r.clicks, 0);
  const impressions = gsc.reduce((a, r) => a + r.impressions, 0);
  const position = impressions ? gsc.reduce((a, r) => a + r.avgPosition * r.impressions, 0) / impressions : null;
  return {
    hasGa: ga._count > 0,
    hasGsc: gsc.length > 0,
    sessions: ga._sum.sessions || 0,
    users: ga._sum.totalUsers || 0,
    organicSessions: ga._sum.organicSessions || 0,
    conversions: ga._sum.conversions || 0,
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : null,
    position,
  };
}

async function topCountries(websiteId, [from, to]) {
  const rows = await prisma.gA4CountryMetric.groupBy({
    by: ['country'],
    where: { websiteId, date: { gte: from, lte: to } },
    _sum: { sessions: true },
    orderBy: { _sum: { sessions: 'desc' } },
    take: 5,
  });
  return rows.map((r) => ({ country: r.country, sessions: r._sum.sessions || 0 }));
}

async function topPages(websiteId, [from, to]) {
  const rows = await prisma.gSCPageMetric.groupBy({
    by: ['page'],
    where: { websiteId, date: { gte: from, lte: to } },
    _sum: { clicks: true, impressions: true },
    orderBy: { _sum: { clicks: 'desc' } },
    take: 5,
  });
  return rows.map((r) => ({ page: r.page, clicks: r._sum.clicks || 0, impressions: r._sum.impressions || 0 }));
}

// ── Email building ──────────────────────────────────────────────────────────
const n = (v) => (v === null || v === undefined ? '—' : Math.round(v).toLocaleString('en-IN'));
const pct = (v) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(2)}%`);
const pos = (v) => (v === null || v === undefined ? '—' : v.toFixed(1));
function change(cur, prev, lowerIsBetter = false) {
  if (cur === null || prev === null || cur === undefined || prev === undefined || prev === 0) return '<span style="color:#94a3b8">—</span>';
  const ch = (cur - prev) / Math.abs(prev);
  const good = lowerIsBetter ? ch < 0 : ch > 0;
  const color = Math.abs(ch) < 0.005 ? '#64748b' : good ? '#059669' : '#dc2626';
  return `<span style="color:${color};font-weight:600">${ch > 0 ? '▲' : ch < 0 ? '▼' : ''} ${Math.abs(ch * 100).toFixed(1)}%</span>`;
}
const shortPage = (url) => {
  try {
    return new URL(url).pathname || '/';
  } catch {
    return url;
  }
};
const td = 'padding:7px 10px;border-bottom:1px solid #f1f5f9;font-size:13px;';
const th = 'padding:7px 10px;border-bottom:1px solid #e2e8f0;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#64748b;text-align:left;';

function shell(title, subtitle, body) {
  return `<div style="background:#f8fafc;padding:24px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:680px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#1d4ed8;padding:18px 24px;color:#fff;">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:.08em;opacity:.85;">Missive SEO Intelligence</div>
      <div style="font-size:19px;font-weight:700;margin-top:4px;">${escapeHtml(title)}</div>
      <div style="font-size:13px;opacity:.9;margin-top:2px;">${escapeHtml(subtitle)}</div>
    </div>
    <div style="padding:20px 24px;color:#1e293b;">${body}</div>
    <div style="padding:12px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8;">Sent automatically by Missive SEO Intelligence. Change who receives this on the client's page.</div>
  </div></div>`;
}

const rangeText = ([a, b]) => (a === b ? a : `${a} to ${b}`);

/** Build the overview email for a client and period (no sending). */
export async function buildReport(workspaceId, clientId, period, today = null) {
  const client = await loadClient(workspaceId, clientId);
  const now = today || localNow(client.timezone).date;
  const r = periodRanges(period, now);
  const websites = await prisma.website.findMany({ where: { clientId, status: 'ACTIVE' }, select: { id: true, name: true, domain: true }, orderBy: { name: 'asc' } });

  let body = `<p style="margin:0 0 14px;font-size:14px;">${r.label} overview for <strong>${escapeHtml(client.name)}</strong>: ${escapeHtml(rangeText(r.cur))}, compared with ${escapeHtml(rangeText(r.prev))}.</p>`;
  const textLines = [`${r.label} overview for ${client.name}: ${rangeText(r.cur)} vs ${rangeText(r.prev)}`];

  if (!websites.length) body += '<p style="color:#64748b;font-size:13px;">This client has no active websites.</p>';

  for (const w of websites) {
    const [cur, prev, countries, pages] = await Promise.all([
      websiteNumbers(w.id, r.cur),
      websiteNumbers(w.id, r.prev),
      topCountries(w.id, r.cur),
      topPages(w.id, r.cur),
    ]);
    const rows = [
      ['Sessions', n(cur.sessions), n(prev.sessions), change(cur.sessions, prev.sessions), cur.hasGa],
      ['Users', n(cur.users), n(prev.users), change(cur.users, prev.users), cur.hasGa],
      ['Organic sessions', n(cur.organicSessions), n(prev.organicSessions), change(cur.organicSessions, prev.organicSessions), cur.hasGa],
      ['Conversions', n(cur.conversions), n(prev.conversions), change(cur.conversions, prev.conversions), cur.hasGa],
      ['Search clicks', n(cur.clicks), n(prev.clicks), change(cur.clicks, prev.clicks), cur.hasGsc],
      ['Impressions', n(cur.impressions), n(prev.impressions), change(cur.impressions, prev.impressions), cur.hasGsc],
      ['CTR', pct(cur.ctr), pct(prev.ctr), change(cur.ctr, prev.ctr), cur.hasGsc],
      ['Avg. position', pos(cur.position), pos(prev.position), change(cur.position, prev.position, true), cur.hasGsc],
    ].filter((row) => row[4]);

    body += `<h3 style="margin:18px 0 6px;font-size:15px;">${escapeHtml(w.name)} <span style="color:#64748b;font-weight:400;font-size:12px;">${escapeHtml(w.domain)}</span></h3>`;
    if (!rows.length) {
      body += '<p style="color:#64748b;font-size:13px;margin:0;">No data for this period yet (it may still be syncing).</p>';
      continue;
    }
    body += `<table style="border-collapse:collapse;width:100%;"><tr><th style="${th}">Metric</th><th style="${th}text-align:right;">This period</th><th style="${th}text-align:right;">Previous</th><th style="${th}text-align:right;">Change</th></tr>${rows
      .map((x) => `<tr><td style="${td}">${x[0]}</td><td style="${td}text-align:right;font-weight:600;">${x[1]}</td><td style="${td}text-align:right;color:#64748b;">${x[2]}</td><td style="${td}text-align:right;">${x[3]}</td></tr>`)
      .join('')}</table>`;
    if (countries.length) {
      body += `<div style="margin-top:10px;font-size:12px;color:#475569;"><strong>Top countries:</strong> ${countries.map((c) => `${escapeHtml(c.country)} (${n(c.sessions)})`).join(', ')}</div>`;
    }
    if (pages.length) {
      body += `<div style="margin-top:6px;font-size:12px;color:#475569;"><strong>Top pages:</strong> ${pages.map((p) => `${escapeHtml(shortPage(p.page))} (${n(p.clicks)} clicks)`).join(', ')}</div>`;
    }
    textLines.push(`${w.name}: sessions ${n(cur.sessions)} (prev ${n(prev.sessions)}), clicks ${n(cur.clicks)} (prev ${n(prev.clicks)})`);
  }

  return {
    subject: `${r.label} SEO overview — ${client.name} (${rangeText(r.cur)})`,
    html: shell(`${r.label} overview — ${client.name}`, rangeText(r.cur), body),
    text: textLines.join('\n'),
    periodKey: r.key,
  };
}

// ── Alerts ──────────────────────────────────────────────────────────────────
async function detectWebsiteAlerts(website, types, today) {
  const found = [];
  const oldest = addDays(today, -T.maxDataAgeDays);

  if (types.includes('traffic') || types.includes('country')) {
    const latest = await prisma.gA4DailyMetric.findFirst({ where: { websiteId: website.id, date: { lt: today } }, orderBy: { date: 'desc' }, select: { date: true, sessions: true } });
    if (latest && latest.date >= oldest) {
      const D = latest.date;
      const base = [addDays(D, -T.baselineDays), addDays(D, -1)];
      if (types.includes('traffic')) {
        const agg = await prisma.gA4DailyMetric.aggregate({ where: { websiteId: website.id, date: { gte: base[0], lte: base[1] } }, _avg: { sessions: true }, _count: true });
        const avg = agg._avg.sessions || 0;
        if (agg._count >= 7 && avg >= T.trafficMinAvg) {
          const ch = (latest.sessions - avg) / avg;
          if (ch >= T.trafficUp || ch <= -T.trafficDown) {
            found.push({ type: 'traffic', key: `traffic:${website.id}:${D}`, text: `Sessions ${ch > 0 ? 'jumped' : 'dropped'} ${Math.abs(ch * 100).toFixed(0)}% on ${D}: ${n(latest.sessions)} vs a usual ${n(avg)} a day.` });
          }
        }
      }
      if (types.includes('country')) {
        const [day, before] = await Promise.all([
          prisma.gA4CountryMetric.findMany({ where: { websiteId: website.id, date: D, sessions: { gte: T.countryMinSessions } }, select: { country: true, sessions: true } }),
          prisma.gA4CountryMetric.groupBy({ by: ['country'], where: { websiteId: website.id, date: { gte: base[0], lte: base[1] } }, _sum: { sessions: true } }),
        ]);
        const usual = new Map(before.map((b) => [b.country, (b._sum.sessions || 0) / T.baselineDays]));
        for (const c of day) {
          const avg = usual.get(c.country) || 0;
          if (avg < T.countryNewAvg) {
            found.push({ type: 'country', key: `country:${website.id}:${D}:${c.country}`, text: `New traffic from ${c.country} on ${D}: ${n(c.sessions)} sessions (usually under ${T.countryNewAvg} a day).` });
          } else if (c.sessions >= avg * T.countrySurge) {
            found.push({ type: 'country', key: `country:${website.id}:${D}:${c.country}`, text: `Traffic from ${c.country} surged on ${D}: ${n(c.sessions)} sessions vs a usual ${n(avg)} a day.` });
          }
        }
      }
    }
  }

  if (types.includes('traffic') || types.includes('ranking')) {
    const latest = await prisma.gSCDailyMetric.findFirst({ where: { websiteId: website.id, date: { lt: today } }, orderBy: { date: 'desc' } });
    if (latest && latest.date >= addDays(today, -T.maxDataAgeDays - 3)) {
      const D = latest.date;
      const rows = await prisma.gSCDailyMetric.findMany({ where: { websiteId: website.id, date: { gte: addDays(D, -T.baselineDays), lte: addDays(D, -1) } } });
      if (rows.length >= 7) {
        const avgClicks = rows.reduce((a, r) => a + r.clicks, 0) / rows.length;
        const impr = rows.reduce((a, r) => a + r.impressions, 0);
        const avgPos = impr ? rows.reduce((a, r) => a + r.avgPosition * r.impressions, 0) / impr : null;
        const avgCtr = impr ? rows.reduce((a, r) => a + r.clicks, 0) / impr : null;
        if (types.includes('traffic') && avgClicks >= T.trafficMinAvg) {
          const ch = (latest.clicks - avgClicks) / avgClicks;
          if (ch >= T.trafficUp || ch <= -T.trafficDown) {
            found.push({ type: 'traffic', key: `gsc-clicks:${website.id}:${D}`, text: `Search clicks ${ch > 0 ? 'jumped' : 'dropped'} ${Math.abs(ch * 100).toFixed(0)}% on ${D}: ${n(latest.clicks)} vs a usual ${n(avgClicks)} a day.` });
          }
        }
        if (types.includes('ranking')) {
          if (avgPos !== null && latest.impressions >= T.positionMinImpr && latest.avgPosition - avgPos >= T.positionWorse) {
            found.push({ type: 'ranking', key: `position:${website.id}:${D}`, text: `Average Google position fell to ${pos(latest.avgPosition)} on ${D} (usually ${pos(avgPos)}).` });
          }
          if (avgCtr && latest.impressions >= T.ctrMinImpr && latest.ctr <= avgCtr * (1 - T.ctrDrop)) {
            found.push({ type: 'ranking', key: `ctr:${website.id}:${D}`, text: `Click-through rate dropped to ${pct(latest.ctr)} on ${D} (usually ${pct(avgCtr)}).` });
          }
        }
      }
    }
  }

  if (types.includes('sync')) {
    const failed = await prisma.syncJob.findMany({
      where: { websiteId: website.id, status: 'FAILED', updatedAt: { gte: new Date(Date.now() - 48 * 3600 * 1000) } },
      select: { id: true, provider: true, error: true },
      take: 5,
    });
    for (const j of failed) {
      found.push({ type: 'sync', key: `sync:${j.id}`, text: `${j.provider || 'Data'} sync failed${j.error ? `: ${String(j.error).slice(0, 160)}` : '.'}` });
    }
  }

  return found.map((a) => ({ ...a, websiteId: website.id, websiteName: website.name }));
}

const TYPE_LABEL = { country: 'Country traffic', traffic: 'Traffic change', ranking: 'Ranking / CTR', sync: 'Sync failure' };

/** Find new alerts for a client; email them (unless dryRun) and remember them. */
export async function runClientAlerts(setting, client, { dryRun = false } = {}) {
  const types = parseList(setting.alertTypes, ALERT_TYPES);
  const today = localNow(client.timezone).date;
  const websites = await prisma.website.findMany({ where: { clientId: client.id, status: 'ACTIVE' }, select: { id: true, name: true } });
  let alerts = [];
  for (const w of websites) alerts.push(...(await detectWebsiteAlerts(w, types, today)));
  if (!alerts.length) return { alerts: [], sent: false };

  const known = new Set((await prisma.alertLog.findMany({ where: { alertKey: { in: alerts.map((a) => a.key) } }, select: { alertKey: true } })).map((a) => a.alertKey));
  alerts = alerts.filter((a) => !known.has(a.key));
  if (!alerts.length || dryRun) return { alerts, sent: false };

  const recipients = parseList(setting.recipients);
  if (!recipients.length) return { alerts, sent: false };

  const body = `<p style="margin:0 0 12px;font-size:14px;">${alerts.length} new alert${alerts.length === 1 ? '' : 's'} for <strong>${escapeHtml(client.name)}</strong>:</p>
  <table style="border-collapse:collapse;width:100%;"><tr><th style="${th}">Website</th><th style="${th}">Type</th><th style="${th}">What happened</th></tr>${alerts
    .map((a) => `<tr><td style="${td}">${escapeHtml(a.websiteName)}</td><td style="${td}white-space:nowrap;">${TYPE_LABEL[a.type]}</td><td style="${td}">${escapeHtml(a.text)}</td></tr>`)
    .join('')}</table>`;
  const res = await emailService.sendHtmlEmail({
    workspaceId: client.workspaceId,
    to: recipients.join(', '),
    subject: `Alert: ${alerts.length} change${alerts.length === 1 ? '' : 's'} on ${client.name}`,
    html: shell(`Alerts — ${client.name}`, `${alerts.length} new`, body),
    text: alerts.map((a) => `${a.websiteName} — ${TYPE_LABEL[a.type]}: ${a.text}`).join('\n'),
  });
  if (res.sent) {
    await prisma.alertLog.createMany({
      data: alerts.map((a) => ({ clientId: client.id, websiteId: a.websiteId, alertKey: a.key, type: a.type, message: a.text })),
      skipDuplicates: true,
    });
  }
  return { alerts, sent: res.sent, reason: res.reason };
}

// ── Service used by the API ─────────────────────────────────────────────────
export const notificationService = {
  async getSettings(workspaceId, clientId) {
    const client = await loadClient(workspaceId, clientId);
    const row = await prisma.clientNotificationSetting.findUnique({ where: { clientId } });
    const cfg = await emailService.resolveActiveConfig(workspaceId);
    return { ...present(row, client), emailConfigured: Boolean(cfg) };
  },

  async updateSettings(workspaceId, clientId, body) {
    const client = await loadClient(workspaceId, clientId);
    const data = {
      recipients: JSON.stringify([...new Set(body.recipients.map((e) => e.trim().toLowerCase()))]),
      dailyReport: body.dailyReport,
      weeklyReport: body.weeklyReport,
      monthlyReport: body.monthlyReport,
      alertsEnabled: body.alertsEnabled,
      alertTypes: JSON.stringify(body.alertTypes),
    };
    const row = await prisma.clientNotificationSetting.upsert({
      where: { clientId },
      create: { clientId, workspaceId, ...data },
      update: data,
    });
    return this.getSettings(workspaceId, client.id).then((s) => ({ ...s, ...present(row, client), emailConfigured: s.emailConfigured }));
  },

  async preview(workspaceId, clientId, period) {
    const report = await buildReport(workspaceId, clientId, period);
    return { subject: report.subject, html: report.html };
  },

  /** Send a report now to the saved recipients (or to `to`, if given). */
  async sendNow(workspaceId, clientId, period, to = null) {
    const client = await loadClient(workspaceId, clientId);
    const row = await prisma.clientNotificationSetting.findUnique({ where: { clientId } });
    const recipients = to ? [to] : parseList(row?.recipients);
    if (!recipients.length) throw new AppError('Add at least one recipient first.', 400);
    const report = await buildReport(workspaceId, client.id, period);
    const res = await emailService.sendHtmlEmail({ workspaceId, to: recipients.join(', '), subject: report.subject, html: report.html, text: report.text });
    return { ...res, recipients, subject: report.subject };
  },

  async checkAlertsNow(workspaceId, clientId) {
    const client = await loadClient(workspaceId, clientId);
    const row = await prisma.clientNotificationSetting.findUnique({ where: { clientId } });
    const setting = row || { alertTypes: JSON.stringify(ALERT_TYPES), recipients: '[]' };
    return runClientAlerts(setting, client, { dryRun: true });
  },
};

// ── Hourly scheduler ────────────────────────────────────────────────────────
let running = false;

export async function runNotificationCycle() {
  if (running) return;
  running = true;
  try {
    const settings = await prisma.clientNotificationSetting.findMany({
      where: { OR: [{ dailyReport: true }, { weeklyReport: true }, { monthlyReport: true }, { alertsEnabled: true }] },
    });
    for (const s of settings) {
      const client = await prisma.client.findUnique({ where: { id: s.clientId }, select: { id: true, name: true, timezone: true, workspaceId: true, status: true } });
      if (!client || client.status === 'ARCHIVED' || !parseList(s.recipients).length) continue;
      const now = localNow(client.timezone);

      const due = [];
      if (now.hour >= SEND_HOUR) {
        if (s.dailyReport && s.lastDailyFor !== periodRanges('daily', now.date).key) due.push(['daily', 'lastDailyFor']);
        if (s.weeklyReport && now.weekday === 'Mon' && s.lastWeeklyFor !== periodRanges('weekly', now.date).key) due.push(['weekly', 'lastWeeklyFor']);
        if (s.monthlyReport && now.date.endsWith('-01') && s.lastMonthlyFor !== periodRanges('monthly', now.date).key) due.push(['monthly', 'lastMonthlyFor']);
      }
      for (const [period, field] of due) {
        try {
          const report = await buildReport(client.workspaceId, client.id, period, now.date);
          const res = await emailService.sendHtmlEmail({ workspaceId: client.workspaceId, to: parseList(s.recipients).join(', '), subject: report.subject, html: report.html, text: report.text });
          if (res.sent) {
            await prisma.clientNotificationSetting.update({ where: { id: s.id }, data: { [field]: report.periodKey } });
            logger.info(`[Notifications] ${period} report sent for ${client.name}`);
          }
        } catch (err) {
          logger.warn(`[Notifications] ${period} report for ${client.name} failed: ${err.message}`);
        }
      }

      if (s.alertsEnabled) {
        try {
          const r = await runClientAlerts(s, client);
          if (r.sent) logger.info(`[Notifications] ${r.alerts.length} alert(s) sent for ${client.name}`);
        } catch (err) {
          logger.warn(`[Notifications] alerts for ${client.name} failed: ${err.message}`);
        }
      }
    }
  } finally {
    running = false;
  }
}

let timer = null;
export function startNotificationScheduler() {
  if (timer) return;
  setTimeout(() => runNotificationCycle().catch((e) => logger.warn(`[Notifications] ${e.message}`)), 2 * 60 * 1000).unref?.();
  timer = setInterval(() => runNotificationCycle().catch((e) => logger.warn(`[Notifications] ${e.message}`)), 60 * 60 * 1000);
  timer.unref?.();
  logger.info('[Notifications] Email reports & alerts scheduler started (checks hourly)');
}
export function stopNotificationScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}
