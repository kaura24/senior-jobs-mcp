'use strict';
const { createD1Store } = require('./d1-store');
const { StoreFailure } = require('./snapshot-store');
const accountId = '0ae5b2a5dc0d07651d66b5e4db2b0d0c';
const databaseId = '8df2c092-4e5a-4eb6-a3a2-2e5dd97d5125';
function configured(env = process.env) {
  return env.CLOUDFLARE_ACCOUNT_ID === accountId && env.D1_DATABASE_ID === databaseId
    && (env.D1_WORKER_URL ? require('./d1-worker-client').validWorkerUrl(env.D1_WORKER_URL) : !!env.CLOUDFLARE_D1_API_TOKEN);
}
async function productionStore() {
  if (process.env.D1_WRANGLER_READS === '1' && !process.env.VERCEL) return createD1Store(require('./d1-wrangler').query);
  if (!configured()) throw new StoreFailure('SERVER_CONFIGURATION_REQUIRED');
  if (process.env.D1_WORKER_URL) return createD1Store(require('./d1-worker-client').query, { delta: true });
  return createD1Store(require('./d1-client').query);
}
async function loadDataset(store) {
  const [current, control] = await Promise.all([store.readCurrent(), store.readControl()]);
  return datasetFrom(current, control);
}
function datasetFrom(current, control) {
  if (!current) throw new StoreFailure('D1_DATA_NOT_COLLECTED');
  const refreshState = { ...current.value.refreshState, storageState: 'd1', snapshotReadState: 'available',
    checkpointReadState: control ? 'available' : 'absent', progressEvidence: 'published_snapshot' };
  if (control?.value.lastAttemptAt >= (refreshState.lastAttemptAt || '') && control.value.state !== 'running') {
    Object.assign(refreshState, { state: control.value.state, errorCode: control.value.errorCode,
      lastAttemptAt: control.value.lastAttemptAt, schedulerEnabled: control.value.schedulerEnabled });
  }
  return { snapshot: current.value.snapshot, refreshState };
}
// A successful cheap control read is mandatory for each request. Never serve
// cached data after a storage failure, during a publish, or across a control revision.
function createDatasetLoader(storeFactory, { clock = Date.now, maxAgeMs = 20000 } = {}) {
  let cached, pending;
  return async function readDataset() {
    const store = await storeFactory();
    const control = await store.readControl();
    if (!control?.etag || control.value.state === 'running') {
      cached = undefined; pending = undefined;
      return datasetFrom(await store.readCurrent(), control);
    }
    const revision = control.etag;
    if (cached?.revision === revision && clock() - cached.fetchedAt <= maxAgeMs) return cached.dataset;
    if (pending?.revision === revision) return pending.promise;
    const read = { revision, promise: null };
    read.promise = (async () => {
      const dataset = datasetFrom(await store.readCurrent(), control);
      if (pending === read) cached = { revision, fetchedAt: clock(), dataset };
      return dataset;
    })();
    pending = read;
    try { return await read.promise; }
    finally { if (pending === read) pending = undefined; }
  };
}
const readThroughBridge = createDatasetLoader(productionStore);
async function productionDataset() {
  if (process.env.D1_WORKER_URL) return readThroughBridge();
  return loadDataset(await productionStore());
}
module.exports = { productionStore, loadDataset, productionDataset, createDatasetLoader, configured, accountId, databaseId };
