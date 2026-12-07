'use strict';
const {createHash}=require('node:crypto');
const fail=code=>{throw new Error(code);};
const object=v=>v!==null && typeof v==='object' && !Array.isArray(v);
function canonical(v) { if(Array.isArray(v)) return v.map(canonical); if(object(v)) return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])); return v; }
const serialize=v=>JSON.stringify(canonical(v));
const digest=v=>createHash('sha256').update(serialize(v)).digest('hex');
function validateSnapshot(s) {
  if(!object(s)||s.fixtureOnly!==true||!Array.isArray(s.jobs)||s.jobs.length>10000||!object(s.detailSummaries)||!object(s.metadata)||typeof s.metadata.observedAt!=='string'||!Number.isFinite(Date.parse(s.metadata.observedAt))) fail('INVALID_SNAPSHOT');
  const ids=new Set();
  for(const r of s.jobs) {
    if(!object(r)||typeof r.jobId!=='string'||!r.jobId.trim()||r.jobId.length>100||typeof r.recrtTitle!=='string'||!r.recrtTitle.trim()||r.recrtTitle.length>500||ids.has(r.jobId)) fail('INVALID_OR_DUPLICATE_JOB');
    ids.add(r.jobId);
    for(const key of Object.keys(r)) if(!['jobId','recrtTitle','orgName','workPlcNm','acptMthd','deadline','businessYear','sourceUrl','frDd','toDd'].includes(key)||typeof r[key]!=='string'||r[key].length>2000) fail('INVALID_JOB_FIELD');
    if(r.sourceUrl) { let u; try {u=new URL(r.sourceUrl);}catch {fail('INVALID_SOURCE_URL');} if(u.protocol!=='https:'||u.username||u.password) fail('INVALID_SOURCE_URL'); }
  }
  for(const [id,summary] of Object.entries(s.detailSummaries)) if(!ids.has(id)||!object(summary)) fail('INVALID_DETAIL');
  // Reject exotic keys, deep payloads and credential-shaped fields before publication.
  function inspect(v,depth=0) { if(depth>16) fail('SNAPSHOT_TOO_DEEP'); if(object(v)||Array.isArray(v)) for(const [k,x] of Object.entries(v)) { if(/^(?:__proto__|constructor|prototype|api[_-]?key|authorization|password|secret|token)$/i.test(k)) fail('DISALLOWED_FIELD'); inspect(x,depth+1); } else if(typeof v==='string'&&v.length>10000) fail('FIELD_TOO_LONG'); }
  inspect(s); if(Buffer.byteLength(serialize(s))>8*1024*1024) fail('SNAPSHOT_TOO_LARGE');
  return s;
}
function validateEnvelope(e) { if(!object(e)||e.version!==1||e.digest!==digest(e.snapshot)) fail('CORRUPT_SNAPSHOT'); validateSnapshot(e.snapshot); return e; }
module.exports={fail,object,serialize,digest,validateSnapshot,validateEnvelope};
