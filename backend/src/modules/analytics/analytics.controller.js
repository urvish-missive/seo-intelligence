// backend/src/modules/analytics/analytics.controller.js
// REST Controller for analytics dashboard data endpoints.

import analyticsDataService from './analyticsData.service.js';
import prisma from '../../config/database.js';
import { reportDataAggregatorService } from '../reports/services/report-data-aggregator.service.js';
import { BadRequestError } from '../../middleware/errorHandler.js';
import { memberVisibility } from '../../middleware/memberScope.js';

/**
 * Websites a request may read across the workspace: all for Super Admins; for a Member,
 * their clients' websites, leaving out websites where they only have specific pages.
 */
async function readableWebsiteIds(req, workspaceId) {
  const v = await memberVisibility(req.user.id, req.user.role, workspaceId);
  if (v.all) return null;
  return v.websiteIds.filter((id) => !v.allowedUrls[id]);
}
const keepReadable = (ids, readable) => (readable ? ids.filter((id) => readable.includes(id)) : ids);
import { monthlyChartService, getChartCatalogue } from './monthlyChart.service.js';
import { monthDetailService } from './monthDetail.service.js';
import { insightsService } from './insights.service.js';
import { insightsSummaryService } from './insightsSummary.service.js';
import { chartSummaryService, parseSeriesParam } from './chartSummary.service.js';

const insightsHandler = (method) =>
  async function handler(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const data = await insightsService[method](workspaceId, websiteId, readDateRange(req.query));
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Validate optional YYYY-MM-DD range query params; both or neither. */
function readDateRange(query) {
  const { startDate, endDate } = query;
  if (!startDate && !endDate) return {};
  if (!DATE_RE.test(startDate || '') || !DATE_RE.test(endDate || '')) {
    throw new BadRequestError('startDate and endDate must both be provided as YYYY-MM-DD.');
  }
  if (startDate > endDate) {
    throw new BadRequestError('startDate must be on or before endDate.');
  }
  return { startDate, endDate };
}

export class AnalyticsController {
  /**
   * Everything the downloadable report contains, as JSON for the dashboard:
   * KPIs with period comparison, executive summary, traffic-drop check,
   * keyword opportunities, top queries/pages/sources, Clarity UX and SEO findings.
   */
  async getReportSummary(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const { startDate, endDate } = readDateRange(req.query);
      const periodEnd = endDate || new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const periodStart = startDate || new Date(Date.now() - 28 * 86400000).toISOString().slice(0, 10);

      const data = await reportDataAggregatorService.aggregateReportData({
        workspaceId,
        websiteId,
        reportType: 'DASHBOARD',
        periodStart,
        periodEnd,
        includeAiSummary: false,
      });

      // Branding is only needed for rendered files
      const { branding, ...rest } = data;
      res.json({ success: true, data: rest });
    } catch (err) {
      next(err);
    }
  }

  async getOverview(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const { startDate, endDate, compare } = req.query;

      const result = await analyticsDataService.getWebsiteOverview(workspaceId, websiteId, {
        startDate,
        endDate,
        compare: compare === 'true',
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getGA4Summary(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const { startDate, endDate, compare } = req.query;

      const result = await analyticsDataService.getGA4Summary(workspaceId, websiteId, {
        startDate,
        endDate,
        compare: compare === 'true',
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getGA4Sources(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const { startDate, endDate, limit } = req.query;

      const result = await analyticsDataService.getGA4TrafficSources(workspaceId, websiteId, {
        startDate,
        endDate,
        limit,
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getGA4LandingPages(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const { startDate, endDate, limit, offset, search } = req.query;

      const result = await analyticsDataService.getGA4LandingPages(workspaceId, websiteId, {
        startDate,
        endDate,
        limit,
        offset,
        search,
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getGSCSummary(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const { startDate, endDate, compare } = req.query;

      const result = await analyticsDataService.getGSCSummary(workspaceId, websiteId, {
        startDate,
        endDate,
        compare: compare === 'true',
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getGSCQueries(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const { startDate, endDate, limit, offset, search, minClicks, minImpressions } = req.query;

      const result = await analyticsDataService.getGSCTopQueries(workspaceId, websiteId, {
        startDate,
        endDate,
        limit,
        offset,
        search,
        minClicks,
        minImpressions,
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getGSCPages(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const { startDate, endDate, limit, offset, search } = req.query;

      const result = await analyticsDataService.getGSCTopPages(workspaceId, websiteId, {
        startDate,
        endDate,
        limit,
        offset,
        search,
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getGSCBreakdown(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const { dimension, startDate, endDate } = req.query;

      const result = await analyticsDataService.getGSCBreakdown(workspaceId, websiteId, {
        dimension,
        startDate,
        endDate,
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getGSCOpportunities(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const { startDate, endDate } = req.query;

      const result = await analyticsDataService.getGSCOpportunities(workspaceId, websiteId, {
        startDate,
        endDate,
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  async getClaritySummary(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;

      const result = await analyticsDataService.getClaritySummary(workspaceId, websiteId, readDateRange(req.query));

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  getChartCatalogue(req, res, next) {
    try {
      res.json({ success: true, data: getChartCatalogue() });
    } catch (err) {
      next(err);
    }
  }

  async getMonthDetail(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const { month, source, metric, segment, segmentValue, traffic } = req.query;
      const data = await monthDetailService.getMonthDetail(workspaceId, websiteId, { month, source, metric, segment, segmentValue, traffic });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getMonthlyChart(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const { source, metric, segment, segmentValue, traffic } = req.query;
      const result = await monthlyChartService.getMonthlySeries(workspaceId, websiteId, {
        source,
        metric,
        segment,
        segmentValue,
        traffic,
        ...readDateRange(req.query),
      });
      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  getInsightsVisitors = insightsHandler('getVisitors');
  getInsightsForms = insightsHandler('getForms');
  getInsightsAiVisitors = insightsHandler('getAiVisitors');
  getInsightsChannels = insightsHandler('getChannels');
  getInsightsPages = insightsHandler('getPages');

  /** Overview: top Search Console keywords across websites (?websiteIds=a,b&startDate&endDate). */
  async getTopKeywords(req, res, next) {
    try {
      const { workspaceId } = req.params;
      const ids = String(req.query.websiteIds || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 50);
      const range = readDateRange(req.query);
      if (!ids.length) throw new BadRequestError('Choose at least one website.');
      if (!range.startDate) throw new BadRequestError('startDate and endDate are required.');
      const data = await insightsService.getTopKeywords(workspaceId, keepReadable(ids, await readableWebsiteIds(req, workspaceId)), range);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  /** Overview: one country's states/cities across several websites (?websiteIds=a,b). */
  async getCountryGeoMulti(req, res, next) {
    try {
      const { workspaceId } = req.params;
      const ids = String(req.query.websiteIds || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 50);
      if (!ids.length) throw new BadRequestError('Choose at least one website.');
      // Only websites in this workspace
      const owned = await prisma.website.findMany({ where: { id: { in: keepReadable(ids, await readableWebsiteIds(req, workspaceId)) }, workspaceId }, select: { id: true } });
      const data = await insightsService.getCountryGeoMulti(workspaceId, owned.map((w) => w.id), readDateRange(req.query), {
        country: req.query.country,
        channel: req.query.channel === 'all' ? 'all' : 'organic',
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  /** One country's visitors by state and city (GA4), ?country=usa&channel=organic|all. */
  async getInsightsCountryGeo(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const data = await insightsService.getCountryGeo(workspaceId, websiteId, readDateRange(req.query), {
        country: req.query.country,
        channel: req.query.channel === 'all' ? 'all' : 'organic',
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  /** "List by" table: Search Console pages / devices / countries (?by=&source=). */
  async getInsightsSearchBreakdown(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const data = await insightsService.getSearchBreakdown(workspaceId, websiteId, readDateRange(req.query), {
        source: req.query.source === 'bing' ? 'bing' : 'gsc',
        by: ['pages', 'devices', 'countries'].includes(req.query.by) ? req.query.by : 'pages',
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  /** Search queries, branded vs non-branded (?source=gsc|bing). */
  async getInsightsQueries(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const source = req.query.source === 'bing' ? 'bing' : 'gsc';
      const data = await insightsService.getQueries(workspaceId, websiteId, readDateRange(req.query), source, { all: req.query.all === '1' });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Fact-checked summary for the top of the Compare Tool, for the selected series
   * (?series=[{source,metric,segment,segmentValue,traffic}]&startDate&endDate&ai=0&refresh=1).
   */
  async getChartSummary(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const data = await chartSummaryService.getSummary(workspaceId, websiteId, parseSeriesParam(req.query.series), readDateRange(req.query), {
        refresh: req.query.refresh === '1',
        withAi: req.query.ai !== '0',
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  /** Facts-checked summary for the top of the Insights page (?refresh=1 to rewrite). */
  async getInsightsSummary(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const data = await insightsSummaryService.getSummary(workspaceId, websiteId, readDateRange(req.query), {
        refresh: req.query.refresh === '1',
        withAi: req.query.ai !== '0',
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getInsightsPageMonthly(req, res, next) {
    try {
      const { workspaceId, websiteId } = req.params;
      const data = await insightsService.getPageMonthly(workspaceId, websiteId, readDateRange(req.query), req.query.path);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getAgencyOverview(req, res, next) {
    try {
      const { workspaceId } = req.params;

      const result = await analyticsDataService.getAgencyOverview(workspaceId, readDateRange(req.query), {
        websiteIds: await readableWebsiteIds(req, workspaceId),
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
}

export const analyticsController = new AnalyticsController();
export default analyticsController;
