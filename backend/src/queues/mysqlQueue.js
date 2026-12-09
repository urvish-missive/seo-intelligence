// backend/src/queues/mysqlQueue.js
// Background job queue stored in MySQL (tables queue_jobs, queue_schedules).
// Replaces Redis/BullMQ, so the backend only needs Node.js + MySQL.
//
// It keeps the small part of the BullMQ API this app uses, so producers and
// workers look the same as before:
//   const q = new Queue('reports');  await q.add('name', data, { jobId, attempts, backoff, delay, repeat })
//   new Worker('reports', async (job, token) => { ... }, { concurrency: 2 })
//   job.updateProgress / updateData / moveToDelayed + throw new DelayedError()
//
// How it works: workers poll for due jobs (every 2 s when idle, at once when a
// job is added in the same process) and claim one with a single atomic
// UPDATE ... ORDER BY ... LIMIT 1, so several processes can share a queue.
// A claimed job holds a lease that the worker renews while it runs; if the
// process dies, the lease runs out and the job goes back to waiting.

import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import cronParser from 'cron-parser';
import prisma from '../config/database.js';
import logger from '../utils/logger.js';

const POLL_MS = 2000;
const LEASE_MS = 5 * 60 * 1000; // a running job's claim lasts 5 min…
const HEARTBEAT_MS = 60 * 1000; // …and is renewed every minute while it runs
const HOUSEKEEPING_MS = 15 * 1000;
const CLEANUP_MS = 30 * 60 * 1000;
const KEEP_COMPLETED_MS = 7 * 86400 * 1000;
const KEEP_FAILED_MS = 14 * 86400 * 1000;

/** Wakes workers in this process when a job is added, instead of waiting for the next poll. */
const bus = new EventEmitter();
bus.setMaxListeners(100);

/** Throw this after job.moveToDelayed() to put the job back without using up an attempt. */
export class DelayedError extends Error {
  constructor(message = 'Job moved to delayed') {
    super(message);
    this.name = 'DelayedError';
  }
}

const json = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

function backoffMs(opts, attemptsMade) {
  const b = opts?.backoff;
  if (!b) return 0;
  if (typeof b === 'number') return b;
  const delay = Number(b.delay) || 0;
  return b.type === 'exponential' ? delay * 2 ** Math.max(0, attemptsMade - 1) : delay;
}

function nextCronTime(pattern, tz, after = new Date()) {
  return cronParser.parseExpression(pattern, { currentDate: after, tz: tz || 'UTC' }).next().toDate();
}

/** A job row with the BullMQ-style fields and methods the app calls. */
export class Job {
  constructor(row, queue) {
    this.queue = queue;
    this.id = row.id;
    this.name = row.name;
    this.data = row.data ?? {};
    this.opts = row.opts ?? {};
    this.progress = row.progress ?? 0;
    this.returnvalue = row.result ?? null;
    this.attemptsMade = row.attemptsMade ?? 0;
    this.failedReason = row.failedReason ?? null;
    this.timestamp = row.createdAt ? new Date(row.createdAt).getTime() : Date.now();
    this.processedOn = row.processedOn ? new Date(row.processedOn).getTime() : null;
    this.finishedOn = row.finishedOn ? new Date(row.finishedOn).getTime() : null;
    this.status = row.status;
    this._delayedUntil = null;
  }

  async getState() {
    const row = await prisma.queueJob.findUnique({ where: { id: this.id }, select: { status: true } });
    return row?.status ?? 'unknown';
  }

  async updateProgress(progress) {
    this.progress = progress;
    await prisma.queueJob.update({ where: { id: this.id }, data: { progress: json(progress) } }).catch(() => {});
  }

  async updateData(data) {
    this.data = data;
    await prisma.queueJob.update({ where: { id: this.id }, data: { data: json(data) } });
  }

  /** Reschedule this running job for `timestamp`; the processor then throws DelayedError. */
  async moveToDelayed(timestamp) {
    this._delayedUntil = new Date(timestamp);
  }

  async remove() {
    await prisma.queueJob.deleteMany({ where: { id: this.id } });
  }

  async log() {
    /* BullMQ job logs are not kept */
  }
}

export class Queue extends EventEmitter {
  constructor(name, { defaultJobOptions = {} } = {}) {
    super();
    this.name = name;
    this.defaultJobOptions = defaultJobOptions;
  }

  /** Add a job. Like BullMQ, a jobId that already exists returns the existing job. */
  async add(name, data, options = {}) {
    const opts = { ...this.defaultJobOptions, ...options };
    if (opts.repeat?.pattern) return this.#addRepeatable(name, data, opts);

    const id = String(opts.jobId || randomUUID());
    const delay = Math.max(0, Number(opts.delay) || 0);
    const existing = opts.jobId ? await prisma.queueJob.findUnique({ where: { id } }) : null;
    if (existing) return new Job(existing, this);
    try {
      const row = await prisma.queueJob.create({
        data: {
          id,
          queue: this.name,
          name,
          data: json(data ?? {}),
          opts: json(opts),
          status: delay ? 'delayed' : 'waiting',
          priority: Number(opts.priority) || 0,
          runAt: new Date(Date.now() + delay),
        },
      });
      bus.emit(`added:${this.name}`);
      return new Job(row, this);
    } catch (err) {
      if (err.code === 'P2002') {
        const existing = await prisma.queueJob.findUnique({ where: { id } });
        if (existing) return new Job(existing, this);
      }
      throw err;
    }
  }

  async #addRepeatable(name, data, opts) {
    const { pattern, tz } = opts.repeat;
    const key = String(opts.jobId || `${name}:${pattern}`);
    const nextRunAt = nextCronTime(pattern, tz);
    const { repeat, jobId, ...jobOpts } = opts;
    await prisma.queueSchedule.upsert({
      where: { id: key },
      create: { id: key, queue: this.name, name, pattern, tz: tz || 'UTC', data: json({ data, opts: jobOpts }), nextRunAt },
      update: { queue: this.name, name, pattern, tz: tz || 'UTC', data: json({ data, opts: jobOpts }), nextRunAt },
    });
    return { id: key, name, data, opts, nextRunAt };
  }

  async getJob(id) {
    const row = await prisma.queueJob.findFirst({ where: { id: String(id), queue: this.name } });
    return row ? new Job(row, this) : null;
  }

  async getJobCounts(...states) {
    const wanted = states.length ? states : ['waiting', 'delayed', 'active', 'completed', 'failed'];
    const groups = await prisma.queueJob.groupBy({ by: ['status'], where: { queue: this.name }, _count: { _all: true } });
    const counts = Object.fromEntries(wanted.map((s) => [s, 0]));
    for (const g of groups) if (g.status in counts) counts[g.status] = g._count._all;
    return counts;
  }

  async getRepeatableJobs() {
    const rows = await prisma.queueSchedule.findMany({ where: { queue: this.name } });
    return rows.map((r) => ({ key: r.id, id: r.id, name: r.name, pattern: r.pattern, tz: r.tz, next: r.nextRunAt.getTime() }));
  }

  async removeRepeatableByKey(key) {
    const { count } = await prisma.queueSchedule.deleteMany({ where: { id: key, queue: this.name } });
    return count > 0;
  }

  async close() {
    this.removeAllListeners();
  }
}

export class Worker extends EventEmitter {
  /** An 'error' with no listener would crash the process (EventEmitter rule), so log it instead. */
  #error(err) {
    if (this.listenerCount('error')) this.emit('error', err);
    else logger.warn(`[Queue ${this.queueName}] ${err?.message || err}`);
  }

  constructor(queueName, processor, { concurrency = 1 } = {}) {
    super();
    this.queueName = queueName;
    this.processor = processor;
    this.concurrency = Math.max(1, concurrency);
    this.running = new Set();
    this.closing = false;
    this.lastCleanup = 0;
    this.lastHousekeeping = 0;
    this.timer = null;
    this.ticking = false;
    this.onAdded = () => this.#tick();
    bus.on(`added:${queueName}`, this.onAdded);
    // Start polling on the next turn so callers can attach listeners first
    setImmediate(() => this.#tick());
  }

  #schedule(ms = POLL_MS) {
    if (this.closing) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.#tick(), ms);
    this.timer.unref?.();
  }

  async #tick() {
    if (this.closing || this.ticking) return;
    this.ticking = true;
    try {
      await this.#housekeeping();
      while (!this.closing && this.running.size < this.concurrency) {
        const job = await this.#claim();
        if (!job) break;
        const run = this.#run(job).finally(() => {
          this.running.delete(run);
          this.#tick();
        });
        this.running.add(run);
      }
    } catch (err) {
      this.#error(err);
    } finally {
      this.ticking = false;
      this.#schedule();
    }
  }

  /** Return expired claims to the queue, start due repeat runs, and tidy old jobs. */
  async #housekeeping() {
    if (Date.now() - this.lastHousekeeping < HOUSEKEEPING_MS) return;
    this.lastHousekeeping = Date.now();
    const now = new Date();
    await prisma.queueJob.updateMany({
      where: { queue: this.queueName, status: 'active', lockedUntil: { lt: now } },
      data: { status: 'waiting', lockToken: null, lockedUntil: null },
    });

    const due = await prisma.queueSchedule.findMany({ where: { queue: this.queueName, nextRunAt: { lte: now } } });
    for (const s of due) {
      let next;
      try {
        next = nextCronTime(s.pattern, s.tz, now);
      } catch (err) {
        this.#error(new Error(`Bad schedule ${s.id} (${s.pattern}): ${err.message}`));
        continue;
      }
      // Only the process that moves nextRunAt forward starts this run
      const { count } = await prisma.queueSchedule.updateMany({ where: { id: s.id, nextRunAt: s.nextRunAt }, data: { nextRunAt: next } });
      if (!count) continue;
      const { data, opts } = s.data || {};
      await new Queue(this.queueName).add(s.name, data, { ...(opts || {}), jobId: `${s.id}:${s.nextRunAt.getTime()}` });
    }

    if (Date.now() - this.lastCleanup > CLEANUP_MS) {
      this.lastCleanup = Date.now();
      await prisma.queueJob.deleteMany({
        where: {
          queue: this.queueName,
          OR: [
            { status: 'completed', finishedOn: { lt: new Date(Date.now() - KEEP_COMPLETED_MS) } },
            { status: 'failed', finishedOn: { lt: new Date(Date.now() - KEEP_FAILED_MS) } },
          ],
        },
      });
    }
  }

  /**
   * Take the next due job, or null. Reads a few candidates without locking, then
   * claims one with a single-row update that only succeeds if it is still free,
   * so workers in several processes never run the same job (and never deadlock).
   */
  async #claim() {
    const now = new Date();
    const candidates = await prisma.queueJob.findMany({
      where: { queue: this.queueName, status: { in: ['waiting', 'delayed'] }, runAt: { lte: now } },
      orderBy: [{ priority: 'asc' }, { runAt: 'asc' }],
      select: { id: true },
      take: 5,
    });
    for (const { id } of candidates) {
      const token = randomUUID();
      const { count } = await prisma.queueJob.updateMany({
        where: { id, status: { in: ['waiting', 'delayed'] }, runAt: { lte: now } },
        data: { status: 'active', lockToken: token, lockedUntil: new Date(Date.now() + LEASE_MS), processedOn: new Date() },
      });
      if (!count) continue; // another worker got it first
      const row = await prisma.queueJob.findUnique({ where: { id } });
      if (!row || row.lockToken !== token) continue;
      const job = new Job(row, this);
      job.token = token;
      return job;
    }
    return null;
  }

  async #run(job) {
    const beat = setInterval(() => {
      prisma.queueJob
        .updateMany({ where: { id: job.id, lockToken: job.token }, data: { lockedUntil: new Date(Date.now() + LEASE_MS) } })
        .catch(() => {});
    }, HEARTBEAT_MS);
    beat.unref?.();
    this.emit('active', job);

    try {
      const result = await this.processor(job, job.token);
      await prisma.queueJob.updateMany({
        where: { id: job.id, lockToken: job.token },
        data: { status: 'completed', result: json(result ?? null), finishedOn: new Date(), lockToken: null, lockedUntil: null, attemptsMade: job.attemptsMade + 1 },
      });
      job.attemptsMade += 1;
      job.returnvalue = result;
      this.emit('completed', job, result);
    } catch (err) {
      if (err instanceof DelayedError || err?.name === 'DelayedError') {
        await prisma.queueJob.updateMany({
          where: { id: job.id, lockToken: job.token },
          data: { status: 'delayed', runAt: job._delayedUntil || new Date(Date.now() + POLL_MS), lockToken: null, lockedUntil: null },
        });
        return;
      }
      const attemptsMade = job.attemptsMade + 1;
      const maxAttempts = Math.max(1, Number(job.opts?.attempts) || 1); // the processor may lower this
      const retry = attemptsMade < maxAttempts;
      await prisma.queueJob.updateMany({
        where: { id: job.id, lockToken: job.token },
        data: {
          status: retry ? 'delayed' : 'failed',
          attemptsMade,
          failedReason: String(err?.message || err).slice(0, 5000),
          runAt: new Date(Date.now() + (retry ? backoffMs(job.opts, attemptsMade) : 0)),
          finishedOn: retry ? null : new Date(),
          opts: json(job.opts),
          lockToken: null,
          lockedUntil: null,
        },
      });
      job.attemptsMade = attemptsMade;
      job.failedReason = err?.message;
      this.emit('failed', job, err);
    } finally {
      clearInterval(beat);
    }
  }

  /** Stop taking jobs and wait for running ones to finish. */
  async close() {
    this.closing = true;
    clearTimeout(this.timer);
    bus.off(`added:${this.queueName}`, this.onAdded);
    await Promise.allSettled([...this.running]);
  }
}

/** Ping MySQL for the health endpoints; the queue lives there now. */
export async function queueHealth() {
  const start = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { status: 'healthy', connected: true, latencyMs: Date.now() - start, message: 'MySQL job queue operational' };
  } catch (err) {
    logger.warn(`Queue health check failed: ${err.message}`);
    return { status: 'unhealthy', connected: false, latencyMs: null, message: err.message };
  }
}

export default { Queue, Worker, Job, DelayedError, queueHealth };
