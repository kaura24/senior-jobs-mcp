'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { preparePublicImport } = require('../lib/public-import');
const { digest, StoreFailure } = require('../lib/snapshot-store');
const { kstDay } = require('../lib/jobs');
const publicSource = require('./public-source');

// Commit a bounded group of source pages and the cursor together. Incomplete
// batches never advance past an unvalidated page or lose historical rows.
async function runPublicChunk({ store, source = publicSource, now = () => new Date(), schedulerEnabled = true,
  maxPages = 1, morePagesBudgetMs = 12000, clock = Date.now, initialRead }) {
  const batchStarted = clock();
  const at = now().toISOString(), day = kstDay(now());
  const control = initialRead ? initialRead.control : await store.readControl();
  if (Date.parse(control?.value.leaseUntil || '') > now().getTime()) return { state: 'already_running', continue: false };
  const current = initialRead ? initialRead.current : await store.readCurrent();
  const saved = current?.value.runPlan;
  if (saved?.kind === 'official_public' && saved.runDayKst === day && saved.phase === 'done') {
    await store.recordIngestion(saved, current.value.snapshot.metadata.observedAt);
    return { state: 'already_completed', continue: false, counts: saved.counts };
  }
  const lease = { state: 'running', leaseId: randomUUID(), leaseUntil: new Date(now().getTime() + 90000).toISOString(),
    runDayKst: day, lastAttemptAt: at, schedulerEnabled, errorCode: null };
  const claim = await store.writeControl(lease, control?.etag);
  try {
    let plan;
    if (saved?.kind === 'official_public' && saved.runDayKst === day) plan = structuredClone(saved);
    else {
      const discovered = await source.discoverRegions();
      if (!discovered.regions.length) throw new StoreFailure('INVALID_PUBLIC_REGIONS');
      plan = { kind: 'official_public', runId: randomUUID(), runDayKst: day, startedAt: at, phase: 'collection',
        regions: discovered.regions, regionIndex: 0, nextPage: 1, pageSignatures: [], regionTotal: null, calls: 0,
        verifiedIds: [], counts: { new: 0, updated: 0, unchanged: 0, failed: 0, fetchedRows: 0, duplicates: 0, excluded: 0 } };
      const initial = current?.value ?? preparePublicImport({ source: 'https://www.seniorro.or.kr/noin/main.do', startedAt: at,
        completedAt: now().toISOString(), postings: [], counts: {}, failures: [], regions: [] }, null).envelope;
      const envelope = { ...initial, runPlan: plan,
        refreshState: { ...initial.refreshState, state: 'in_progress_partial', schedulerEnabled, lastAttemptAt: at, errorCode: null } };
      if (store.publishDelta && current) await store.publishDelta(envelope, current, []);
      else await store.writeCurrent(envelope, current?.etag);
      await store.writeControl({ ...lease, state: 'in_progress_partial', leaseUntil: null }, claim.etag);
      return { state: 'in_progress_partial', continue: true,
        progress: { sourceCalls: 0, phase: 'collection', attemptedIds: 0, totalRegions: plan.regions.length, completedRegions: 0 } };
    }
    let working = current, envelope, collection, state;
    const touchedIds = new Set();
    for (let pageCount = 0; pageCount < maxPages && plan.phase !== 'done'; pageCount++) {
      if (pageCount && clock() - batchStarted >= morePagesBudgetMs) break;
      const region = plan.regions[plan.regionIndex];
      let page;
      try {
        page = await source.fetchRegionPage(region, plan.nextPage, { timeoutMs: pageCount === 0 ? 30000 : 7000 });
      } catch (cause) {
        // Publish only already verified pages, then resume at the failing page.
        if (pageCount && cause instanceof publicSource.PublicSourceError
            && ['PUBLIC_SOURCE_TIMEOUT', 'PUBLIC_SOURCE_NETWORK', 'PUBLIC_SOURCE_HTTP_429', 'PUBLIC_SOURCE_HTTP_502',
                'PUBLIC_SOURCE_HTTP_503', 'PUBLIC_SOURCE_HTTP_504'].includes(cause.code)) break;
        throw cause;
      }
      const pages = Math.max(1, Math.ceil(page.total / 30));
      if (pages > 100 || plan.nextPage > pages || (plan.regionTotal !== null && plan.regionTotal !== page.total)
        || page.rows.length !== Math.min(30, Math.max(0, page.total - (plan.nextPage - 1) * 30))) {
        throw new StoreFailure('INVALID_PUBLIC_PAGE');
      }
      const signature = createHash('sha256').update(JSON.stringify(page.rows.map(row => [row.PROJ_TYPE, row.JOB_ID, row.INSTN_ID]).sort())).digest('hex');
      if (page.rows.length && plan.pageSignatures.includes(signature)) throw new StoreFailure('REPEATED_PUBLIC_PAGE');
      const accepted = new Map(), excludedEvidence = [], verified = new Set(plan.verifiedIds);
      for (const record of page.rows) {
        let posting;
        try { posting = source.posting(record, page.observedAt); }
        catch (cause) {
          if (!(cause instanceof publicSource.PublicSourceError)) throw cause;
          plan.counts.failed++; continue;
        }
        if (!posting.eligible) {
          plan.counts.excluded++; verified.delete(posting.row.jobId); accepted.delete(posting.row.jobId);
          excludedEvidence.push({ jobId: posting.row.jobId,
            hash: createHash('sha256').update(JSON.stringify(record)).digest('hex'), url: posting.source.url,
            at: page.observedAt, raw: record });
          continue;
        }
        const prior = accepted.get(posting.row.jobId);
        if (prior && JSON.stringify(prior.row) !== JSON.stringify(posting.row)) throw new StoreFailure('PUBLIC_ID_CONFLICT');
        if (verified.has(posting.row.jobId)) plan.counts.duplicates++;
        verified.add(posting.row.jobId); accepted.set(posting.row.jobId, posting);
      }
      collection = { source: 'https://www.seniorro.or.kr/noin/main.do', startedAt: plan.startedAt,
        completedAt: now().toISOString(), postings: [...accepted.values()], failures: [], regions: [region], counts: { failedRegions: 0 } };
      for (const id of accepted.keys()) touchedIds.add(id);
      const prepared = preparePublicImport(collection, working);
      if (prepared.counts.failed) throw new StoreFailure('PUBLIC_IMPORT_HAS_INVALID_RECORDS');
      for (const name of ['new', 'updated', 'unchanged']) plan.counts[name] += prepared.counts[name];
      plan.calls++; plan.counts.fetchedRows += page.rows.length;
      plan.verifiedIds = [...verified]; plan.pageSignatures.push(signature); plan.regionTotal = page.total;
      if (plan.nextPage === pages) {
        plan.regionIndex++; plan.nextPage = 1; plan.pageSignatures = []; plan.regionTotal = null;
      } else plan.nextPage++;
      if (plan.regionIndex === plan.regions.length) plan.phase = 'done';
      state = plan.phase !== 'done' ? 'in_progress_partial' : plan.counts.failed ? 'paused_incomplete' : 'public_collection_completed';
      envelope = prepared.envelope;
      const metadata = envelope.snapshot.metadata;
      let queryableIds = plan.verifiedIds;
      if (plan.phase !== 'done') {
        const active = new Set(working.value.snapshot.metadata.refresh?.queryableIds || []);
        for (const evidence of excludedEvidence) active.delete(evidence.jobId);
        for (const id of verified) active.add(id);
        queryableIds = [...active];
      }
      const lastSuccessfulAt = state === 'public_collection_completed' ? collection.completedAt : working.value.refreshState.lastSuccessfulAt;
      if (metadata.syncPolicy && lastSuccessfulAt) metadata.syncPolicy.lastSuccessfulSourceScanAt = lastSuccessfulAt;
      metadata.collection = { source: collection.source, completedRegions: plan.regionIndex, totalRegions: plan.regions.length,
        counts: { ...plan.counts }, sourceCalls: plan.calls };
      metadata.refresh = { scanScope: 'official_public_region_search', latestStatusRevalidatedIds: plan.verifiedIds,
        queryableIds, retainedNotRevalidated: envelope.snapshot.jobs.length - verified.size };
      envelope.refreshState = { state, schedulerEnabled, lastAttemptAt: at, lastPublishedAt: collection.completedAt,
        lastSuccessfulAt: lastSuccessfulAt || null,
        errorCode: plan.counts.failed ? 'PUBLIC_INVALID_RECORDS' : null };
      envelope.runPlan = plan; envelope.sha256 = digest(envelope.snapshot);
      // Evidence is durable before a changed posting becomes visible; failed CAS leaves only audit history.
      await store.archiveObservations([...prepared.observations, ...excludedEvidence]);
      working = { value: envelope, etag: current?.etag };
    }
    if (store.publishDelta) await store.publishDelta(envelope, current, touchedIds);
    else await store.writeCurrent(envelope, current?.etag);
    if (plan.phase === 'done') await store.recordIngestion(plan, collection.completedAt);
    await store.writeControl({ ...lease, ...envelope.refreshState, leaseUntil: null }, claim.etag);
    return { state, continue: plan.phase !== 'done', counts: plan.counts,
      progress: { sourceCalls: plan.calls, phase: plan.phase, attemptedIds: plan.verifiedIds.length,
        completedRegions: plan.regionIndex, totalRegions: plan.regions.length } };
  } catch (cause) {
    await store.writeControl({ ...lease, state: 'paused_incomplete', leaseUntil: null,
      errorCode: cause.code || 'STORAGE_UNAVAILABLE' }, claim.etag);
    throw cause;
  }
}
module.exports = { runPublicChunk };
