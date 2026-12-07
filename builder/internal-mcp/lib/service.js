'use strict';
const {buildDetailContract,fieldKeys}=require('./detail-contract');
const {object}=require('./schema');
const conditions={keyword:{type:'string',maxLength:200},region:{type:'string',maxLength:200},employmentCode:{type:'string',maxLength:200},anyRegion:{type:'boolean'},anyWork:{type:'boolean'}};
const tools=[
{name:'describe_search_options',inputSchema:{type:'object',properties:conditions,additionalProperties:false}},
{name:'search_jobs',inputSchema:{type:'object',properties:{...conditions,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:50}},additionalProperties:false}},
{name:'get_job_details',inputSchema:{type:'object',properties:{id:{type:'string',minLength:1,maxLength:100},...conditions,requestedFields:{type:'array',minItems:1,maxItems:fieldKeys.length,uniqueItems:true,items:{type:'string',enum:fieldKeys}},requireLiveStatus:{type:'boolean'}},required:['id'],additionalProperties:false}}
].map(t=>({...t,description:'LOCAL SYNTHETIC FIXTURE ONLY. Stored evidence, not current official recruitment. No upstream requests. Missing fields are unknown; no automatic source investigation. Not full production search compatibility.',annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}}));
function validateArgs(tool,args){
 if(!object(args))throw new Error('INVALID_ARGUMENTS'); const schema=tool.inputSchema;
 for(const key of schema.required||[])if(!Object.hasOwn(args,key))throw new Error('INVALID_ARGUMENTS');
 for(const [k,v] of Object.entries(args)){const p=schema.properties[k];if(!p)throw new Error('INVALID_ARGUMENTS');
 if(p.type==='string'&&(typeof v!=='string'||v.length<(p.minLength||0)||v.length>(p.maxLength||200)))throw new Error('INVALID_ARGUMENTS');
 if(p.type==='boolean'&&typeof v!=='boolean')throw new Error('INVALID_ARGUMENTS');
 if(p.type==='integer'&&(!Number.isSafeInteger(v)||v<p.minimum||v>(p.maximum??Number.MAX_SAFE_INTEGER)))throw new Error('INVALID_ARGUMENTS');
 if(p.type==='array'&&(!Array.isArray(v)||v.length<p.minItems||v.length>p.maxItems||new Set(v).size!==v.length||v.some(x=>!p.items.enum.includes(x))))throw new Error('INVALID_ARGUMENTS'); }
}
function jobView(row,snapshot){return {id:row.jobId,title:row.recrtTitle,organization:row.orgName||null,region:row.workPlcNm||null,sourceObservedAt:snapshot.metadata.observedAt,rawStatus:row.deadline||null,liveNowVerified:false,fixtureOnly:true,detailLink:{url:row.sourceUrl||null,sourceUrlState:row.sourceUrl?'stored_fixture_reference':'not_available_in_stored_evidence',tool:{name:'get_job_details',arguments:{id:row.jobId}}}};}
function service(name,args,snapshot,state){
 const tool=tools.find(t=>t.name===name);if(!tool)throw new Error('UNKNOWN_TOOL');validateArgs(tool,args);
 const base={fixtureOnly:true,storage:'local_filesystem_not_platform_persistence',storageState:state,observedAt:snapshot.metadata.observedAt,liveNowVerified:false,coverage:'synthetic_fixture_only',answerNotice:{text:'합성 테스트 자료입니다. 공식 공고나 현재 모집 여부를 검증하지 않았습니다.'}};
 if(name==='get_job_details'){
 const row=snapshot.jobs.find(r=>r.jobId===args.id);if(!row) return {...base,found:false,id:args.id};const job=jobView(row,snapshot);
 return {...base,found:true,job,...buildDetailContract(job,row,snapshot.detailSummaries[row.jobId]||null,args)};
 }
 const match=(r)=> (!args.keyword||[r.recrtTitle,r.orgName,r.workPlcNm].some(x=>(x||'').includes(args.keyword)))&&(!args.region||(r.workPlcNm||'').includes(args.region))&&!args.employmentCode;
 const rows=snapshot.jobs.filter(match);
 if(name==='describe_search_options')return {...base,total:rows.length,regions:[...new Set(rows.map(r=>r.workPlcNm).filter(Boolean))],employmentCodes:[],limitations:['No production curation, region normalization or eligibility engine; employmentCode evidence absent.']};
 const offset=args.offset??0,limit=args.limit??20;
 return {...base,total:rows.length,offset,limit,appliedFilters:args,jobs:rows.slice(offset,offset+limit).map(r=>jobView(r,snapshot)),unknownFields:['salary','workTime','ageEligibility','qualifications','employmentCode'],limitations:['Stored fixture rows only; no current-recruitment eligibility filtering.']};
}
module.exports={tools,validateArgs,service};
