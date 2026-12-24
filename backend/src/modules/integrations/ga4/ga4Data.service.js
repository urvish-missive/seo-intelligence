// backend/src/modules/integrations/ga4/ga4Data.service.js
// Service for importing and persisting Google Analytics 4 performance data into MySQL.

import GoogleClientFactory from '../google/googleClient.factory.js';
import prisma from '../../../config/database.js';
import { NotFoundError, BadRequestError } from '../../../middleware/errorHandler.js';
import logger from '../../../utils/logger.js';
import { safeAuditLog } from '../../../utils/safeAuditLog.js';

/**
 * Convert GA4 date format (YYYYMMDD) to ISO format (YYYY-MM-DD).
 */
function formatGA4Date(rawDate) {
  if (!rawDate || rawDate.length !== 8) return rawDate;
  return `${rawDate.substring(0, 4)}-${rawDate.substring(4, 6)}-${rawDate.substring(6, 8)}`;
}

/**
 * Get date N days ago as YYYY-MM-DD.
 */
function getDaysAgoDate(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split('T')[0];
}

const PAGE_SIZE = 50000;
const WRITE_ROWS = 1000;
const int = (m) => parseInt(m?.value || '0', 10);
const float = (m) => parseFloat(m?.value || '0');

/**
 * Every row of a report. GA4 sends 10,000 rows unless told otherwise and leaves out the
 * rest without an error, so ask again until all are here.
 */
export async function fetchAllRows(dataClient, property, requestBody, onCall = () => {}) {
  const rows = [];
  for (;;) {
    onCall();
    const { data } = await dataClient.properties.runReport({
      property,
      requestBody: {
        ...requestBody,
        orderBys: requestBody.dimensions.map((d) => ({ dimension: { dimensionName: d.name } })), // fixed order, so parts don't overlap
        limit: PAGE_SIZE,
        offset: rows.length,
      },
    });
    const part = data.rows || [];
    rows.push(...part);
    if (!part.length || rows.length >= Number(data.rowCount || 0)) return rows;
  }
}

/**
 * Join rows the database can't keep apart: its unique keys ignore case and only look at
 * the first characters of long texts. Counts are added; rates are averaged by sessions.
 */
export function joinSameKeys(rows, keyLengths, rates = []) {
  const joined = new Map();
  for (const row of rows) {
    const key = [row.date, ...Object.entries(keyLengths).map(([k, len]) => row[k].slice(0, len).trimEnd().toLowerCase())].join('\u0000');
    const old = joined.get(key);
    if (!old) {
      joined.set(key, { ...row });
      continue;
    }
    const sessions = old.sessions + row.sessions;
    for (const k of rates) old[k] = sessions ? (old[k] * old.sessions + row[k] * row.sessions) / sessions : old[k];
    for (const [k, v] of Object.entries(row)) if (typeof v === 'number' && !rates.includes(k)) old[k] += v;
  }
  return [...joined.values()];
}

/** Replace the days in `rows`, some days at a time. Days GA4 sent nothing for are left alone. */
export async function replaceDays(model, websiteId, rows) {
  const byDate = new Map();
  for (const row of rows) byDate.set(row.date, [...(byDate.get(row.date) || []), row]);
  let batch = [];
  let dates = [];
  const save = async () => {
    if (!dates.length) return;
    const parts = [];
    for (let i = 0; i < batch.length; i += WRITE_ROWS) parts.push(batch.slice(i, i + WRITE_ROWS));
    await prisma.$transaction([
      prisma[model].deleteMany({ where: { websiteId, date: { in: dates } } }),
      ...parts.map((data) => prisma[model].createMany({ data, skipDuplicates: true })),
    ]);
    batch = [];
    dates = [];
  };
  for (const [date, dayRows] of byDate) {
    if (batch.length + dayRows.length > WRITE_ROWS) await save();
    dates.push(date);
    batch.push(...dayRows.map((row) => ({ websiteId, ...row })));
  }
  await save();
  return rows.length;
}

export class GA4DataService {
  /**
   * Import GA4 data for a specific website across a date range.
   */
  async importGA4Data({ workspaceId, websiteId, startDate, endDate, user }) {
    const start = startDate || getDaysAgoDate(30);
    const end = endDate || getDaysAgoDate(1); // GA4 data typically finalized up to yesterday

    // 1. Fetch connection details
    const connection = await prisma.integrationConnection.findFirst({
      where: {
        websiteId,
        workspaceId,
        integrationType: 'GA4',
      },
      include: {
        googleAccount: true,
        website: true,
      },
    });

    if (!connection || !connection.googleAccount) {
      throw new NotFoundError('GA4 is not connected to this website.');
    }

    if (!connection.selectedProperty) {
      throw new BadRequestError('No GA4 property is associated with this website.');
    }

    if (connection.googleAccount.status !== 'CONNECTED') {
      throw new BadRequestError('Google account authorization is expired or revoked. Please reconnect.');
    }

    // Set connection status to SYNCING
    await prisma.integrationConnection.update({
      where: { id: connection.id },
      data: { status: 'SYNCING' },
    });

    const startTime = Date.now();
    let rowsFetched = 0;
    let rowsInserted = 0;
    let apiCallsUsed = 0;

    try {
      const dataClient = await GoogleClientFactory.getAnalyticsDataClient(connection.googleAccount);
      const propertyPath = connection.selectedProperty.startsWith('properties/')
        ? connection.selectedProperty
        : `properties/${connection.selectedProperty}`;

      // ─── 1. Daily Overview Report ─────────────────────────────────────────
      apiCallsUsed++;
      const dailyResponse = await dataClient.properties.runReport({
        property: propertyPath,
        requestBody: {
          dateRanges: [{ startDate: start, endDate: end }],
          dimensions: [{ name: 'date' }],
          metrics: [
            { name: 'sessions' },
            { name: 'totalUsers' },
            { name: 'newUsers' },
            { name: 'activeUsers' },
            { name: 'engagedSessions' },
            { name: 'engagementRate' },
            { name: 'averageSessionDuration' },
            { name: 'bounceRate' },
            { name: 'conversions' },
            { name: 'screenPageViews' },
          ],
        },
      });

      // ─── 1b. Organic Sessions Query ──────────────────────────────────────
      apiCallsUsed++;
      const eventCountResponse = await dataClient.properties.runReport({
        property: propertyPath,
        requestBody: {
          dateRanges: [{ startDate: start, endDate: end }],
          dimensions: [{ name: 'date' }],
          metrics: [{ name: 'eventCount' }],
        },
      });
      const eventCountByDate = new Map(
        (eventCountResponse.data.rows || []).map((row) => [
          formatGA4Date(row.dimensionValues[0]?.value),
          parseInt(row.metricValues[0]?.value || '0', 10),
        ])
      );

      apiCallsUsed++;
      const organicResponse = await dataClient.properties.runReport({
        property: propertyPath,
        requestBody: {
          dateRanges: [{ startDate: start, endDate: end }],
          dimensions: [{ name: 'date' }],
          metrics: [{ name: 'sessions' }],
          dimensionFilter: {
            filter: {
              fieldName: 'sessionDefaultChannelGroup',
              stringFilter: {
                matchType: 'EXACT',
                value: 'Organic Search',
              },
            },
          },
        },
      });

      const organicMap = new Map();
      (organicResponse.data.rows || []).forEach((row) => {
        const d = formatGA4Date(row.dimensionValues[0]?.value);
        const orgSessions = parseInt(row.metricValues[0]?.value || '0', 10);
        organicMap.set(d, orgSessions);
      });

      const dailyRows = dailyResponse.data.rows || [];
      rowsFetched += dailyRows.length;

      for (const row of dailyRows) {
        const dateStr = formatGA4Date(row.dimensionValues[0]?.value);
        const mv = row.metricValues;

        await prisma.gA4DailyMetric.upsert({
          where: {
            websiteId_date: {
              websiteId,
              date: dateStr,
            },
          },
          update: {
            sessions: parseInt(mv[0]?.value || '0', 10),
            totalUsers: parseInt(mv[1]?.value || '0', 10),
            newUsers: parseInt(mv[2]?.value || '0', 10),
            activeUsers: parseInt(mv[3]?.value || '0', 10),
            engagedSessions: parseInt(mv[4]?.value || '0', 10),
            engagementRate: parseFloat(mv[5]?.value || '0'),
            avgEngagementTimeSec: parseFloat(mv[6]?.value || '0'),
            bounceRate: parseFloat(mv[7]?.value || '0'),
            eventCount: eventCountByDate.get(dateStr) || 0,
            conversions: parseInt(mv[8]?.value || '0', 10),
            screenPageViews: parseInt(mv[9]?.value || '0', 10),
            organicSessions: organicMap.get(dateStr) || 0,
          },
          create: {
            websiteId,
            date: dateStr,
            sessions: parseInt(mv[0]?.value || '0', 10),
            totalUsers: parseInt(mv[1]?.value || '0', 10),
            newUsers: parseInt(mv[2]?.value || '0', 10),
            activeUsers: parseInt(mv[3]?.value || '0', 10),
            engagedSessions: parseInt(mv[4]?.value || '0', 10),
            engagementRate: parseFloat(mv[5]?.value || '0'),
            avgEngagementTimeSec: parseFloat(mv[6]?.value || '0'),
            bounceRate: parseFloat(mv[7]?.value || '0'),
            eventCount: eventCountByDate.get(dateStr) || 0,
            conversions: parseInt(mv[8]?.value || '0', 10),
            screenPageViews: parseInt(mv[9]?.value || '0', 10),
            organicSessions: organicMap.get(dateStr) || 0,
          },
        });
        rowsInserted++;
      }

      // ─── 2–5. Landing pages, traffic sources, devices, countries ──────────
      const importRows = async ({ model, dimensions, metrics, toRow, keyLengths, rates }) => {
        const fetched = await fetchAllRows(
          dataClient,
          propertyPath,
          {
            dateRanges: [{ startDate: start, endDate: end }],
            dimensions: ['date', ...dimensions].map((name) => ({ name })),
            metrics: metrics.map((name) => ({ name })),
          },
          () => { apiCallsUsed++; }
        );
        rowsFetched += fetched.length;
        const rows = fetched.map((row) => ({
          date: formatGA4Date(row.dimensionValues[0]?.value),
          ...toRow(row.dimensionValues.slice(1).map((d) => d?.value), row.metricValues || []),
        }));
        rowsInserted += await replaceDays(model, websiteId, joinSameKeys(rows, keyLengths, rates));
      };

      await importRows({
        model: 'gA4LandingPageMetric',
        dimensions: ['landingPagePlusQueryString'],
        metrics: ['sessions', 'totalUsers', 'newUsers', 'engagedSessions', 'engagementRate', 'averageSessionDuration', 'conversions', 'bounceRate', 'screenPageViews'],
        keyLengths: { landingPage: 200 },
        rates: ['engagementRate', 'avgEngagementTimeSec', 'bounceRate'],
        toRow: ([page], mv) => ({
          landingPage: (page || '(not set)').substring(0, 1000),
          sessions: int(mv[0]),
          users: int(mv[1]),
          newUsers: int(mv[2]),
          engagedSessions: int(mv[3]),
          engagementRate: float(mv[4]),
          avgEngagementTimeSec: float(mv[5]),
          conversions: int(mv[6]),
          bounceRate: float(mv[7]),
          screenPageViews: int(mv[8]),
        }),
      });

      await importRows({
        model: 'gA4TrafficSourceMetric',
        dimensions: ['sessionSource', 'sessionMedium'],
        metrics: ['sessions', 'totalUsers', 'newUsers', 'conversions', 'engagedSessions'],
        keyLengths: { source: 100, medium: 100 },
        toRow: ([source, medium], mv) => ({
          source: (source || '(direct)').substring(0, 255),
          medium: (medium || '(none)').substring(0, 255),
          sessions: int(mv[0]),
          users: int(mv[1]),
          newUsers: int(mv[2]),
          conversions: int(mv[3]),
          engagedSessions: int(mv[4]),
        }),
      });

      await importRows({
        model: 'gA4DeviceMetric',
        dimensions: ['deviceCategory'],
        metrics: ['sessions', 'totalUsers', 'conversions', 'engagementRate'],
        keyLengths: { deviceCategory: 100 },
        rates: ['engagementRate'],
        toRow: ([device], mv) => ({ deviceCategory: device || 'desktop', sessions: int(mv[0]), users: int(mv[1]), conversions: int(mv[2]), engagementRate: float(mv[3]) }),
      });

      await importRows({
        model: 'gA4CountryMetric',
        dimensions: ['country'],
        metrics: ['sessions', 'totalUsers', 'conversions'],
        keyLengths: { country: 100 },
        toRow: ([country], mv) => ({ country: (country || 'Unknown').substring(0, 100), sessions: int(mv[0]), users: int(mv[1]), conversions: int(mv[2]) }),
      });

      // ─── Finalize Connection Status & Sync History ────────────────────────
      await prisma.integrationConnection.update({
        where: { id: connection.id },
        data: {
          status: 'CONNECTED',
          lastSyncAt: new Date(),
          lastSyncStatus: 'COMPLETED',
          lastError: null,
          isHistoricalComplete: true,
        },
      });

      await prisma.syncHistory.create({
        data: {
          connectionId: connection.id,
          websiteId,
          integrationType: 'GA4',
          status: 'COMPLETED',
          startedAt: new Date(startTime),
          completedAt: new Date(),
          rowsFetched,
          rowsInserted,
          apiCallsUsed,
          dateRangeStart: start,
          dateRangeEnd: end,
        },
      });

      // Audit Log
      await safeAuditLog({
        workspaceId,
        userId: user?.id || null,
        action: 'integration.ga4_data_imported',
        entityType: 'Website',
        entityId: websiteId,
        metadata: {
          startDate: start,
          endDate: end,
          rowsFetched,
          rowsInserted,
        },
      });

      logger.info(
        `GA4 data import completed for website ${connection.website.domain}. Rows fetched: ${rowsFetched}, inserted: ${rowsInserted}`
      );

      return {
        success: true,
        startDate: start,
        endDate: end,
        rowsFetched,
        rowsInserted,
        apiCallsUsed,
        durationMs: Date.now() - startTime,
      };
    } catch (importErr) {
      logger.error(`GA4 import failed for website ${websiteId}: ${importErr.message}`);

      await prisma.integrationConnection.update({
        where: { id: connection.id },
        data: {
          status: 'FAILED',
          lastSyncStatus: 'FAILED',
          lastError: importErr.message,
        },
      });

      await prisma.syncHistory.create({
        data: {
          connectionId: connection.id,
          websiteId,
          integrationType: 'GA4',
          status: 'FAILED',
          startedAt: new Date(startTime),
          completedAt: new Date(),
          rowsFetched,
          rowsInserted,
          apiCallsUsed,
          errorMessage: importErr.message,
          dateRangeStart: start,
          dateRangeEnd: end,
        },
      });

      throw new BadRequestError(`GA4 data import failed: ${importErr.message}`);
    }
  }
}

export const ga4DataService = new GA4DataService();
export default ga4DataService;
