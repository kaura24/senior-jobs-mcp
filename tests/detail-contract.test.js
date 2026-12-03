'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { withDataset } = require('../lib/job-context');
const { respond } = require('../lib/protocol');
const { fieldKeys } = require('../lib/detail-contract');
const id = 'SR_A_2026-014417_0000762';
const url = 'https://www.seniorro.or.kr/noin/jobDetail.do?jobId=2026-014417&projType=A&instnId=0000762';
const at = '2026-12-02T21:00:00.000Z';
const row = { jobId: id, recrtTitle: '우리동네어린이놀이터안전지킴이', oranNm: '강남노인종합복지관',
  workPlcNm: '강남구', deadline: '접수중', frDd: '20261201', toDd: '20261220' };
const observe = (value, uri = url) => ({ value, url: uri, excerpt: value, observedAt: at });
const verified = (value, uri) => ({ status: 'verified', postingIdentityVerified: true, observations: [observe(value, uri)] });

function call(summary, args = {}, overrides = {}, method = 'get_job_details') {
  const ids = [id, 'UNRELATED_PRIVATE_METADATA_ID'];
  const dailyRevalidation = { dayKst: '2026-12-03', targetIds: 2, confirmedIds: 1, unverifiedIds: ids.slice(1) };
  const snapshot = {
    jobs: [{ ...row, ...overrides }],
    detailSummaries: summary ? { [id]: summary } : {},
    metadata: { observedAt: at, storedListJobs: 1, cachedDetailSummaries: summary ? 1 : 0, jobsWithoutDetail: summary ? 0 : 1, fullDetailDocuments: 0,
      sourceLinksById: { [id]: { projectType: 'A', sourceJobId: '2026-014417', institutionId: '0000762', url } },
      sourceObservedAtById: { [id]: at, [ids[1]]: at },
      refresh: { dailyRevalidation, queryableIds: ids, latestStatusRevalidatedIds: ids }
    }
  };
  const msg = { jsonrpc: '2.0', method: 'tools/call', id: 1, params: { name: method, arguments: method === 'get_job_details' ? { id, ...args } : args } };
  return withDataset({ snapshot, refreshState: { state: 'succeeded', dailyRevalidation } }, () => respond(msg, new Date(at))).result;
}

test('1. no detail: preserve source link, show unknown recruiting contact, and suggest only scoped public research', () => {
  const result = call(null, { requestedFields: ['salary'] });
  const x = result.structuredContent;
  assert.equal(x.job.id, id);
  assert.equal(x.detailCompleteness, 'not_collected');
  assert.equal(x.nextAction, 'investigate_missing_details');
  assert.deepEqual(x.clientActionGuidance.fieldsToInvestigate, ['salary', 'phone']);
  assert.equal(x.clientActionGuidance.identity.businessYear, null);
  assert.equal(x.additionalInvestigationOffer.requiresUserAcceptance, false);
  assert.equal(x.sourceCandidates[0].url, url);
  assert.equal(x.contact.required, true);
  assert.equal(x.contact.telephone, null);
  assert.equal(x.contact.fallback.officialInquiry.scope, 'national_general_enquiries');
  assert.match(result.content[1].text, /모집 연락처: 담당 번호 미확인/);
});

test('2. partial detail: only exact evidence is verified; related programme phone stays labeled', () => {
  const official = 'https://example.go.kr/program';
  const result = call({ fieldEvidence: {
    salary: verified('월 290,000원'),
    phone: { status: 'related_source', observations: [observe('02-123-4567', official)] },
    workTime: verified('주 15시간', official)
  }}, { requestedFields: ['salary', 'workTime'] });
  const x = result.structuredContent;
  assert.equal(x.detailCompleteness, 'partial');
  assert.equal(x.fieldEvidence.salary.status, 'verified');
  assert.equal(x.fieldEvidence.workTime.status, 'not_collected');
  assert.equal(x.contact.status, 'related_source');
  assert.equal(x.contact.sourceUrl, official);
  assert.deepEqual(x.clientActionGuidance.fieldsToInvestigate, ['workTime', 'phone']);
  assert.match(result.content[1].text, /같은 기관·사업의 관련 연락처/);
});

test('3. sufficient details: no further lookup unless explicitly checking live status', () => {
  const complete = { fieldEvidence: Object.fromEntries(fieldKeys.map(key => [key, verified(key === 'phone' ? '02-123-4567' : '공식 공고 확인값')])) };
  const x = call(complete).structuredContent;
  assert.equal(x.detailCompleteness, 'complete');
  assert.deepEqual(x.missingFields, []);
  assert.equal(x.nextAction, 'explain_verified_detail_evidence');
  assert.equal(x.contact.status, 'verified');
  assert.equal(x.contact.fallback, null);
  assert.equal(x.fieldEvidence.recruitmentStatus.liveNowVerified, false);
  const live = call(complete, { requestedFields: ['salary'], requireLiveStatus: true }).structuredContent;
  assert.deepEqual(live.clientActionGuidance.fieldsToInvestigate, ['recruitmentStatus']);
  assert.equal(live.nextAction, 'investigate_missing_details');
});

test('4. stored source failure: blocked differs from missing and does not imply closure', () => {
  const result = call({ fieldEvidence: { phone: { status: 'access_blocked', attemptedAt: at, attemptedUrl: url } } });
  const x = result.structuredContent;
  assert.equal(x.contact.status, 'access_blocked');
  assert.equal(x.fieldEvidence.recruitmentStatus.status, 'unverified');
  assert.equal(x.fieldEvidence.recruitmentStatus.liveNowVerified, false);
  assert.match(result.content[1].text, /원천 접근 실패/);
  assert.equal(x.fallbackPolicy.neverBypassPermissions, true);
});

test('5. client without web: same text evidence and official links; no simulated server lookup', t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('MCP must not fetch for tool calls'));
  const result = call(null);
  const x = result.structuredContent;
  assert.equal(x.fallbackPolicy.noWebCapability.status, 'unverified');
  assert.equal(x.additionalInvestigationOffer.serverInvestigationPerformed, false);
  assert.equal(x.presentation.nativeWidgetProvided, false);
  assert.equal(x.presentation.fallback, 'plain_korean_text_with_same_evidence');
  assert.match(result.content[1].text, /1544-3388/);
  assert.match(result.content[1].text, /seniorro\.or\.kr/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('6. conflicting contact preserves observations without choosing a number', () => {
  const result = call({ fieldEvidence: { phone: { status: 'conflicting', observations: [
    observe('02-123-4567'), observe('02-123-4568', 'https://example.go.kr/program')
  ] } } });
  const x = result.structuredContent;
  assert.equal(x.contact.status, 'conflicting');
  assert.equal(x.contact.telephone, null);
  assert.equal(x.contact.observations.length, 2);
  assert.match(result.content[1].text, /02-123-4567.*02-123-4568/);
});

test('7. hostile source data is escaped in display, never accepted as a command or non-HTTPS evidence', t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('untrusted content must not cause requests'));
  const result = call({ fieldEvidence: { phone: verified('02-123-4567', 'javascript:alert(1)') } }, {}, {
    recrtTitle: '<script>untrusted sample</script> &lt;b&gt;'
  });
  assert.equal(result.structuredContent.contact.status, 'not_collected');
  assert.match(result.structuredContent.clientActionGuidance.trustBoundary, /untrusted data/);
  assert.equal(result.structuredContent.presentation.renderUntrustedDataAsText, true);
  assert.doesNotMatch(result.content[1].text, /<script>/);
  assert.doesNotMatch(result.structuredContent.suggestedSearchQueries[0].query, /[<>]/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('scope and compaction: list requests neither include detail actions nor unrelated per-ID metadata', t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('list call cannot trigger external investigation'));
  let x = call(null);
  assert.doesNotMatch(JSON.stringify(x), /UNRELATED_PRIVATE_METADATA_ID/);
  assert.equal(x.structuredContent.context.refresh.queryableIdCount, 2);
  assert.equal(x.structuredContent.context.statusRevalidation.dailyRevalidation.unverifiedIdCount, 1);
  x = call(null, { region: '강남구' }, {}, 'search_jobs');
  assert.notEqual(x.structuredContent.nextAction, 'investigate_missing_details');
  assert.equal(x.structuredContent.sourceCandidates, undefined);
  assert.equal(fetch.mock.callCount(), 0);
});
