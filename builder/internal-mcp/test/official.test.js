'use strict';

const { once } = require('node:events');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../lib/http');
const { createOfficialSource, parseResponse } = require('../lib/official-source');

const clock = () => new Date('2026-12-07T09:00:00Z');
const envelope = body => '<response><header><resultCode>00</resultCode></header><body>' + body + '</body></response>';

test('fresh HTTP MCP sessions fetch current eligible results and same-ID detail from fixed URL', async t => {
  const requests = [];
  const officialSource = createOfficialSource({
    key: 'test-key', clock,
    fetcher: async (url, options) => {
      requests.push(url.pathname);
      assert.equal(url.origin, 'https://apis.data.go.kr');
      assert.equal(options.redirect, 'error');
      assert.equal(options.method, 'GET');
      if (url.pathname.endsWith('getJobList')) {
        assert.equal(url.searchParams.get('workPlcNm'), '강남구');
        assert.equal(url.searchParams.get('numOfRows'), '10');
        const entries = ['RECR_1', 'RECR_2'].map((id, index) =>
          '<item><jobId>' + id + '</jobId><recrtTitle>공고 &amp; 확인</recrtTitle>' +
          '<frDd>20261201</frDd><toDd>20261231</toDd><deadline>' +
          (index ? '마감' : '접수중') + '</deadline></item>').join('');
        return new Response(envelope('<items>' + entries + '</items><totalCount>2</totalCount>'));
      }
      assert.equal(url.searchParams.get('id'), 'RECR_1');
      return new Response(envelope('<item><jobId>RECR_1</jobId><wantedTitle>공고</wantedTitle>' +
        '<clerkContt>02-1234-5678</clerkContt><homepage>https://example.org/</homepage></item>'));
    },
  });
  const server = createServer({ officialSource });
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  async function rpc(method, params) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    assert.equal(response.status, 200);
    const message = await response.json();
    assert(!message.error);
    return message.result;
  }

  for (let connection = 0; connection < 2; connection++) {
    const initialized = await rpc('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' },
    });
    assert.equal(initialized.serverInfo.name, 'senior-jobs-official');
    const search = await rpc('tools/call', { name: 'search_jobs', arguments: { region: '강남구' } });
    assert.deepEqual(search.structuredContent.jobs.map(row => row.id), ['RECR_1']);
    const detail = await rpc('tools/call', { name: 'get_job_details', arguments: { id: 'RECR_1' } });
    assert.equal(detail.structuredContent.contact.telephone, '02-1234-5678');
    assert.equal(detail.structuredContent.job.source, null);
    assert.equal(detail.structuredContent.salary, null);
    assert(!JSON.stringify(detail).includes('test-key'));
  }
  assert.equal(requests.length, 4);
});

test('malformed XML, service errors and detail ID mismatches fail closed', async () => {
  assert.throws(() => parseResponse('<!DOCTYPE response>' + envelope('')), /DOCTYPE/);
  assert.throws(() => parseResponse('<response>'), /unclosed/);
  assert.throws(() => parseResponse('<response><header><resultCode>30</resultCode></header></response>'),
    /OFFICIAL_SERVICE_ERROR/);
  const source = createOfficialSource({
    key: 'test-key', clock,
    fetcher: async () => new Response(envelope('<item><jobId>DIFFERENT</jobId></item>')),
  });
  await assert.rejects(source('get_job_details', { id: 'RECR_1' }), /DETAIL_ID_MISMATCH/);
});

test('a slow valid search page returns observed jobs with an explicit continuation', async () => {
  let elapsedMs = 0;
  const pages = [];
  const source = createOfficialSource({
    key: 'test-key', clock, monotonic: () => elapsedMs,
    fetcher: async (url, { signal }) => {
      assert.equal(signal.aborted, false);
      const page = Number(url.searchParams.get('pageNo'));
      pages.push(page);
      elapsedMs += 10_300;
      const rows = Array.from({ length: page === 1 ? 10 : 1 }, (_, index) => {
        const id = page === 1 ? index : 10;
        return `<item><jobId>JOB_${id}</jobId><recrtTitle>공고</recrtTitle>` +
          '<frDd>20261201</frDd><toDd>20261231</toDd><deadline>' +
          (index === 0 ? '접수중' : '마감') + '</deadline></item>';
      }).join('');
      return new Response(envelope(`<items>${rows}</items><totalCount>11</totalCount>`));
    },
  });
  const first = await source('search_jobs', { limit: 2 });
  assert.deepEqual(pages, [1]);
  assert.deepEqual(first.jobs.map(job => job.id), ['JOB_0']);
  assert.equal(first.searchIncomplete, true);
  assert.equal(first.nextOffset, 10);

  const second = await source('search_jobs', { limit: 2, offset: first.nextOffset });
  assert.deepEqual(pages, [1, 2]);
  assert.deepEqual(second.jobs.map(job => job.id), ['JOB_10']);
  assert.equal(second.nextOffset, null);
  assert.equal(second.searchIncomplete, undefined);
});

test('an unavailable first search page cannot return an empty success', async () => {
  const source = createOfficialSource({
    key: 'test-key', clock,
    fetcher: async () => new Response('', { status: 503 }),
  });
  await assert.rejects(source('search_jobs', {}), error => {
    assert.equal(error.message, 'OFFICIAL_HTTP_ERROR');
    assert.deepEqual({ ...error.diagnostic, elapsedMs: 0 }, {
      code: 'OFFICIAL_HTTP_ERROR', operation: 'getJobList', stage: 'status',
      elapsedMs: 0, httpStatus: 503, page: 1, pageSize: 10,
    });
    return true;
  });
});

test('a first-page transport error reports its stage without leaking the source key', async () => {
  const source = createOfficialSource({
    key: 'fake-key-never-returned', clock,
    fetcher: async url => { throw new Error(url.href); },
  });
  await assert.rejects(source('search_jobs', { region: '포항시' }), error => {
    assert.equal(error.diagnostic.stage, 'headers');
    assert.equal(error.diagnostic.code, 'OFFICIAL_NETWORK_ERROR');
    assert(!JSON.stringify(error).includes('fake-key-never-returned'));
    return true;
  });
});
