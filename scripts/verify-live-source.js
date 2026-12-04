'use strict';
const source = require('../refresh/public-source');

const retryable = new Set(['PUBLIC_SOURCE_TIMEOUT', 'PUBLIC_SOURCE_NETWORK',
  'PUBLIC_SOURCE_HTTP_500', 'PUBLIC_SOURCE_HTTP_502', 'PUBLIC_SOURCE_HTTP_503', 'PUBLIC_SOURCE_HTTP_504']);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function verify({ upstream = source, onEvent = () => {}, sleep = wait } = {}) {
  async function check(stage, attempt, request) {
    const startedAt = Date.now();
    try {
      const result = await request();
      onEvent({ event: 'official_source_check', stage, attempt, status: 'ok', elapsedMs: Date.now() - startedAt });
      return result;
    } catch (cause) {
      onEvent({ event: 'official_source_check', stage, attempt, status: 'error',
        code: cause.code || 'SOURCE_PREFLIGHT_FAILED', elapsedMs: Date.now() - startedAt });
      throw cause;
    }
  }

  const discovered = await check('region_discovery', 1, async () => {
    const result = await upstream.discoverRegions();
    if (!result.regions.length) throw new Error('INVALID_PUBLIC_REGIONS');
    return result;
  });
  const getPage = (attempt, timeoutMs) => check('first_region_first_page', attempt, async () => {
    const page = await upstream.fetchRegionPage(discovered.regions[0], 1, { timeoutMs });
    for (const record of page.rows) upstream.posting(record, page.observedAt);
    return page;
  });
  let page;
  try {
    page = await getPage(1, 55000);
  } catch (cause) {
    if (!retryable.has(cause.code)) throw cause;
    await sleep(1000);
    page = await getPage(2, 55000);
  }
  return { proofKind: 'official_public_source_preflight', regionCount: discovered.regions.length,
    firstRegionRows: page.rows.length, observedAt: page.observedAt, fullCoverageVerified: false };
}
if (require.main === module) verify({ onEvent: event => console.log(JSON.stringify(event)) })
  .then(result => console.log(JSON.stringify(result))).catch(cause => {
    console.error(cause.code || 'SOURCE_PREFLIGHT_FAILED'); process.exitCode = 1;
  });
module.exports = { verify };
