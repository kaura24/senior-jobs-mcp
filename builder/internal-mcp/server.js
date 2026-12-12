'use strict';

const path = require('node:path');
const { createServer } = require('./lib/http');

if (require.main === module) {
  const mode = process.env.MODE || 'fixture';
  try {
    let options,cache;
    if (mode === 'official') {
      const { createOfficialSource } = require('./lib/official-source');
      const { createCache } = require('./lib/prefetch');
      const source = createOfficialSource({ key: process.env.SENIOR_JOBS_API_KEY, maxPages: 1 });
      const { createNational } = require('./lib/national');
      cache = createCache({source,national:createNational()});
      options = { officialSource: cache.lookup };
    } else if (mode === 'fixture') {
      options = { file: process.env.SNAPSHOT_PATH || path.join(__dirname, 'state/snapshot.json') };
    } else {
      throw new Error('INVALID_MODE');
    }
    const server = createServer(options);
    server.listen(8000, '0.0.0.0', () => console.log(mode === 'fixture'
      ? 'FIXTURE_ONLY_MCP_READY' : 'OFFICIAL_MCP_LISTENING'));
    cache?.start();
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {cache?.stop();server.close();});
  } catch {
    console.error(mode === 'official' ? 'OFFICIAL_CONFIGURATION_REQUIRED' : 'PRODUCTION_GATES_UNRESOLVED');
    process.exitCode = 1;
  }
}
