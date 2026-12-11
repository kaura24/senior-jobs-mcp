'use strict';

const { SaxesParser } = require('saxes');

const catalogUrl = 'https://www.data.go.kr/data/15015153/openapi.do';
const endpoint = 'https://apis.data.go.kr/B552474/SenuriService/';
const pageSize = 10;
const searchTimeoutMs = 30_000;
const detailTimeoutMs = 12_000;
const maximumBytes = 512 * 1024;
const sourceScope = '기업 등록 노인 구인정보';
const statusNotice = '한국노인인력개발원의 기업 등록 노인 구인정보 범위입니다.';

class OfficialRequestError extends Error {
  constructor(code, diagnostic) {
    super(code);
    this.diagnostic = diagnostic;
  }
}

function parseResponse(xml) {
  const parser = new SaxesParser();
  const stack = [];
  const rows = [];
  let row;
  let resultCode;
  let totalCount;

  parser.on('doctype', () => { throw new Error('OFFICIAL_XML_DOCTYPE'); });
  parser.on('opentag', ({ name }) => {
    if (stack.length >= 12) throw new Error('OFFICIAL_XML_DEPTH');
    stack.push({ name, value: '' });
    const path = stack.map(part => part.name).join('/');
    if (path === 'response/body/item' || path === 'response/body/items/item') {
      row = Object.create(null);
    }
  });
  const append = value => {
    if (stack.length) stack.at(-1).value += value;
  };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', () => {
    const { name, value } = stack.pop();
    const path = stack.map(part => part.name).join('/');
    if (path === 'response/header' && name === 'resultCode') resultCode = value.trim();
    if (path === 'response/body' && name === 'totalCount') totalCount = value.trim();
    if (path === 'response/body/item' || path === 'response/body/items/item') {
      if (Object.hasOwn(row, name)) throw new Error('OFFICIAL_XML_DUPLICATE_FIELD');
      row[name] = value.trim();
    }
    if ((path === 'response/body' || path === 'response/body/items') && name === 'item') {
      rows.push(row);
      row = undefined;
    }
  });
  parser.write(xml).close();
  if (!['00', '0000'].includes(resultCode)) throw new Error('OFFICIAL_SERVICE_ERROR');
  return { rows, totalCount: /^\d+$/.test(totalCount ?? '') ? Number(totalCount) : null };
}

async function readText(response) {
  if (!response.body) throw new Error('OFFICIAL_EMPTY_RESPONSE');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maximumBytes) throw new Error('OFFICIAL_RESPONSE_TOO_LARGE');
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

function applicationDate(value) {
  if (!/^\d{8}$/.test(value ?? '')) return null;
  const date = value.slice(0, 4) + '-' + value.slice(4, 6) + '-' + value.slice(6);
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date
    ? date : null;
}

function accepting(row, today) {
  const start = applicationDate(row.frDd);
  const end = applicationDate(row.toDd);
  return start && end && start <= today && today <= end && row.deadline === '접수중';
}

function createOfficialSource({ key, fetcher = fetch, clock = () => new Date(), monotonic = () => performance.now(), maxPages = 4 }) {
  if (!key?.trim()) throw new Error('OFFICIAL_API_KEY_REQUIRED');

  async function get(operation, parameters, signal) {
    const url = new URL(operation, endpoint);
    url.searchParams.set('ServiceKey', key.trim());
    for (const [name, value] of Object.entries(parameters)) {
      if (value !== undefined && value !== '') url.searchParams.set(name, value);
    }
    const started = monotonic();
    let stage = 'headers';
    let httpStatus;
    try {
      const response = await fetcher(url, {
        method: 'GET',
        headers: { Accept: 'application/xml, text/xml' },
        redirect: 'error',
        signal,
      });
      httpStatus = response.status;
      stage = 'status';
      if (!response.ok) throw new Error('OFFICIAL_HTTP_ERROR');
      stage = 'body';
      const xml = await readText(response);
      stage = 'xml';
      const data = parseResponse(xml);
      return { ...data, observedAt: clock().toISOString() };
    } catch {
      const code = signal.aborted ? 'OFFICIAL_TIMEOUT' : {
        headers: 'OFFICIAL_NETWORK_ERROR', status: 'OFFICIAL_HTTP_ERROR',
        body: 'OFFICIAL_BODY_ERROR', xml: 'OFFICIAL_XML_ERROR',
      }[stage];
      throw new OfficialRequestError(code, {
        code, operation, stage, elapsedMs: Math.round(monotonic() - started),
        ...(Number.isInteger(httpStatus) && { httpStatus }),
        ...(parameters.pageNo && { page: parameters.pageNo, pageSize: parameters.numOfRows }),
      });
    }
  }

  const common = {
    sourceScope, sourceCatalogUrl: catalogUrl, fixtureOnly: false,
    answerNotice: { text: statusNotice },
  };

  async function lookup(name, args) {
    const isDetail = name === 'get_job_details';
    const signal = AbortSignal.timeout(isDetail ? detailTimeoutMs : searchTimeoutMs);
    if (isDetail) {
      if (!/^[A-Za-z0-9_-]{1,20}$/.test(args.id)) throw new Error('INVALID_OFFICIAL_JOB_ID');
      const { rows, observedAt } = await get('getJobInfo', { id: args.id }, signal);
      if (rows.length === 0) return { ...common, observedAt, id: args.id, found: false };
      const [row] = rows;
      if (rows.length !== 1 || row.jobId !== args.id) throw new Error('OFFICIAL_DETAIL_ID_MISMATCH');
      const telephone = /^[+()\d\s.-]{8,30}$/.test(row.clerkContt ?? '') &&
        row.clerkContt.replace(/\D/g, '').length >= 8 ? row.clerkContt : null;
      return {
        ...common, observedAt, found: true,
        job: {
          id: row.jobId, title: row.wantedTitle || null, organization: row.plbizNm || null,
          address: row.plDetAddr || null, applicationStart: applicationDate(row.frAcptDd),
          applicationEnd: applicationDate(row.toAcptDd), source: null,
        },
        contact: { telephone, status: telephone ? 'observed_in_official_api' : 'not_reported', observedAt },
        description: row.detCnts || null, notes: row.etcItm || null, salary: null, workTime: null,
        liveStatus: 'not_confirmed_by_detail',
        originalUrlStatus: 'not_provided_by_official_api',
      };
    }

    let cursor = args.offset ?? 0;
    const jobs = [];
    const seen = new Set();
    const limit = args.limit ?? 20;
    const followUpDeadline = monotonic() + searchTimeoutMs - detailTimeoutMs;
    let totalCount;
    let observedAt;
    let stoppedForTime = false;
    const today = new Date(clock().getTime() + 9 * 3600_000).toISOString().slice(0, 10);
    for (let page = 0; page < maxPages && jobs.length < limit; page++) {
      const pageNo = Math.floor(cursor / pageSize) + 1;
      if (pageNo > 9999) throw new Error('OFFICIAL_OFFSET_OUT_OF_RANGE');
      const firstIndex = cursor % pageSize;
      let data;
      try {
        data = await get('getJobList', {
          pageNo, numOfRows: pageSize, search: args.anyWork ? undefined : args.keyword,
          emplymShp: args.employmentCode, workPlcNm: args.anyRegion ? undefined : args.region,
        }, signal);
      } catch (error) {
        if (!observedAt || !signal.aborted) throw error;
        stoppedForTime = true;
        break;
      }
      totalCount = data.totalCount;
      observedAt = data.observedAt;
      if (!Number.isSafeInteger(totalCount) ||
          data.rows.length !== Math.min(pageSize, Math.max(0, totalCount - (pageNo - 1) * pageSize))) {
        throw new Error('OFFICIAL_INCOMPLETE_LIST');
      }
      for (const row of data.rows.slice(firstIndex)) {
        cursor++;
        if (!/^[A-Za-z0-9_-]{1,20}$/.test(row.jobId ?? '') || !row.recrtTitle ||
            seen.has(row.jobId) || !accepting(row, today)) continue;
        seen.add(row.jobId);
        jobs.push({
          id: row.jobId, title: row.recrtTitle, organization: row.orgName || row.oranNm || null,
          region: row.workPlcNm || null, applicationStart: applicationDate(row.frDd),
          applicationEnd: applicationDate(row.toDd), source: null, liveNowVerified: true,
        });
        if (jobs.length === limit) break;
      }
      if (cursor >= totalCount) break;
      if (jobs.length < limit && monotonic() >= followUpDeadline) {
        stoppedForTime = true;
        break;
      }
    }
    const pagination = {
      offset: args.offset ?? 0, nextOffset: cursor < totalCount ? cursor : null,
      sourceRows: totalCount, observedAt,
      ...(stoppedForTime && {
        searchIncomplete: true,
        searchNotice: '공식 원천 응답 시간 제한으로 일부 페이지만 확인했습니다. 다음 조회는 nextOffset부터 이어집니다.',
      }),
    };
    if (name === 'describe_search_options') {
      return {
        ...common, ...pagination, sampleCount: jobs.length,
        regions: [...new Set(jobs.map(job => job.region).filter(Boolean))],
      };
    }
    return { ...common, ...pagination, jobs };
  }

  return lookup;
}

module.exports = { createOfficialSource, OfficialRequestError, parseResponse };
