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
