// FIFO queue for Tor account creation.
// Up to `concurrency` accounts are made at once; the rest wait in order.
// Each job gets a ticket so a caller can show its place in the queue.
// This file has no dependencies.
'use strict';

function createAccountQueue({ create, concurrency = 2, maxQueue = 20, log = () => {} }) {
  const limit = Math.max(1, Math.trunc(Number(concurrency) || 2));
  const maxWaiting = Math.max(1, Math.trunc(Number(maxQueue) || 20));
  const waiting = [];
  const jobs = new Map();
  let active = 0;
  let seq = 0;

  function status() {
    return { active, max: limit, queued: waiting.length, limit: maxWaiting };
  }

  function positionOf(job) {
    if (job.state !== 'queued') return 0;
    const index = waiting.indexOf(job);
    return index >= 0 ? index + 1 : 0;
  }

  function snapshot(job) {
    const base = status();
    if (!job) return { ok: true, ...base };
    if (job.state === 'queued') {
      const position = positionOf(job) || 1;
      return { ok: true, ticket: job.id, state: 'queued', position, ahead: position - 1, ...base };
    }
    if (job.state === 'creating') {
      return { ok: true, ticket: job.id, state: 'creating', position: 0, ahead: 0, ...base };
    }
    return { ok: true, ticket: job.id, state: job.state, position: 0, ahead: 0, error: job.error || '', ...base };
  }

  function ticket(id) {
    const job = jobs.get(String(id || ''));
    return job ? snapshot(job) : null;
  }

  function pump() {
    while (active < limit && waiting.length) {
      const job = waiting.shift();
      if (job.cancelled) continue;
      job.state = 'creating';
      job.startedAt = Date.now();
      active += 1;
      log(`account queue: making ${job.id} for ${job.purpose} (${active}/${limit} active, ${waiting.length} waiting)`);
      Promise.resolve()
        .then(() => create(job.purpose))
        .then(
          (account) => { job.state = 'done'; job.resolve(account); },
          (error) => { job.state = 'error'; job.error = (error && error.message) || String(error); job.reject(error); },
        )
        .finally(() => {
          active = Math.max(0, active - 1);
          job.finishedAt = Date.now();
          // Keep the ticket answer for a short time so a late status check gets the result.
          const timer = setTimeout(() => jobs.delete(job.id), 2 * 60 * 1000);
          timer.unref?.();
          pump();
        });
    }
  }

  function enqueue(purpose = 'launch') {
    if (waiting.length >= maxWaiting) return null;
    if (jobs.size >= 500) return null;
    const id = String(++seq);
    let resolveJob;
    let rejectJob;
    const promise = new Promise((resolve, reject) => { resolveJob = resolve; rejectJob = reject; });
    const job = {
      id,
      purpose,
      state: 'queued',
      queuedAt: Date.now(),
      startedAt: 0,
      finishedAt: 0,
      cancelled: false,
      error: '',
      resolve: resolveJob,
      reject: rejectJob,
    };
    const position = waiting.length + 1;
    waiting.push(job);
    jobs.set(id, job);
    log(`account queue: ticket ${id} joined for ${purpose} (${position} in line, ${active} active)`);
    pump();
    return { ticket: id, position, promise, job };
  }

  // Remove a request that left while it was still waiting. A job that is
  // already being made keeps going, because Chromium and Tor are hard to stop
  // safely, but it is marked so the result is dropped.
  function cancel(job) {
    if (!job || job.cancelled || job.state === 'done' || job.state === 'error') return false;
    job.cancelled = true;
    if (job.state === 'queued') {
      const index = waiting.indexOf(job);
      if (index >= 0) waiting.splice(index, 1);
      job.state = 'cancelled';
      job.finishedAt = Date.now();
      const timer = setTimeout(() => jobs.delete(job.id), 30 * 1000);
      timer.unref?.();
      job.reject(new Error('Cancelled'));
      log(`account queue: ticket ${job.id} left the queue (${waiting.length} waiting)`);
      return true;
    }
    return false;
  }

  return { enqueue, cancel, status, ticket, snapshot };
}

module.exports = { createAccountQueue };
