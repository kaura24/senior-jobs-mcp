'use strict';
const { randomUUID } = require('node:crypto');
const { validateEnvelope, StoreFailure } = require('./snapshot-store');

const { readSql, writeSql, archiveSql, reportSql, deltaMetadataSql } = require('./d1-queries');

function createD1Store(query, { delta = false } = {}) {
  async function read(name) {
    const rows = await query(readSql, [name]);
    if (rows.length === 0) return null;
    const row = rows[0], value = JSON.parse(row.payload);
    if (name === 'current') {
      value.snapshot.jobs = JSON.parse(row.jobs_json);
      const details = JSON.parse(row.details_json);
      value.snapshot.detailSummaries = Object.fromEntries(Object.keys(value.snapshot.detailSummaries).map(id => [id, details[id]]));
      validateEnvelope(value);
    }
    return { value, etag: row.revision };
  }
  async function write(name, value, etag) {
    const payload = structuredClone(value);
    let jobs = null, details = null;
    if (name === 'current') {
      validateEnvelope(value);
      jobs = JSON.stringify(value.snapshot.jobs);
      details = JSON.stringify(value.snapshot.detailSummaries);
      payload.snapshot.jobs = [];
      payload.snapshot.detailSummaries = Object.fromEntries(Object.keys(value.snapshot.detailSummaries).map(id => [id, null]));
    }
    const encoded = JSON.stringify(payload);
    if ([encoded, jobs, details].some(part => part && Buffer.byteLength(part) > 1_900_000)) {
      throw new StoreFailure('SNAPSHOT_TOO_LARGE');
    }
    const revision = randomUUID(), expected = etag || null;
    const rows = await query(writeSql, [name, revision, encoded, jobs, details, expected, name, expected, expected]);
    if (rows.length !== 1 || rows[0].revision !== revision) throw new StoreFailure('PRECONDITION_FAILED');
    return { etag: revision };
  }
  async function publishDelta(value, previous, touchedIds) {
    if (!previous?.etag) return write('current', value, previous?.etag);
    validateEnvelope(value);
    const before = previous.value.snapshot, after = value.snapshot;
    const touched = new Set(touchedIds);
    const rows = [];
    if (after.jobs.length < before.jobs.length || JSON.stringify(after.detailSummaries) !== JSON.stringify(before.detailSummaries)) {
      throw new StoreFailure('INVALID_SNAPSHOT_DELTA');
    }
    for (const [ordinal, row] of after.jobs.entries()) {
      const prior = before.jobs[ordinal];
      if (prior && prior.jobId !== row.jobId) throw new StoreFailure('INVALID_SNAPSHOT_DELTA');
      if (!prior || JSON.stringify(prior) !== JSON.stringify(row)) {
        if (!touched.has(row.jobId)) throw new StoreFailure('INVALID_SNAPSHOT_DELTA');
        rows.push({ id: row.jobId, ordinal, row });
      }
    }
    const payload = { ...value, snapshot: { ...after, jobs: [],
      detailSummaries: Object.fromEntries(Object.keys(after.detailSummaries).map(id => [id, null])) } };
    const encoded = JSON.stringify(payload), changed = JSON.stringify(rows);
    if (Buffer.byteLength(encoded) > 1_900_000 || Buffer.byteLength(changed) > 1_900_000) {
      throw new StoreFailure('SNAPSHOT_TOO_LARGE');
    }
    const revision = randomUUID();
    const result = await query(deltaMetadataSql, [revision, encoded, previous.etag, changed]);
    if (result.length !== 1 || result[0].revision !== revision) throw new StoreFailure('PRECONDITION_FAILED');
    return { etag: revision };
  }
  async function archiveObservations(observations) {
    for (let offset = 0; offset < observations.length; offset += 20) {
      const batch = JSON.stringify(observations.slice(offset, offset + 20));
      if (Buffer.byteLength(batch) > 90_000) throw new StoreFailure('SNAPSHOT_TOO_LARGE');
      await query(archiveSql, [batch]);
    }
  }
  async function recordIngestion(plan, completedAt) {
    await query(reportSql, [plan.runId, completedAt, JSON.stringify({ ...plan.counts,
      completedRegions: plan.regionIndex, totalRegions: plan.regions.length, sourceCalls: plan.calls })]);
  }
  return { storageState: 'd1', ...(delta ? { publishDelta } : {}), archiveObservations, recordIngestion, readCurrent: () => read('current'), readControl: () => read('control'),
    writeCurrent: (value, etag) => write('current', value, etag), writeControl: (value, etag) => write('control', value, etag) };
}
module.exports = { createD1Store };
