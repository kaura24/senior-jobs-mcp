'use strict';
const { Cron } = require('croner');
const { readWork } = require('./work24');
const { answer, regions, normalize, matchRegion } = require('./guide');
const HOUR=3600000;
const schedules=['포항','서울','부산','경기','강남구','대구','인천','광주','대전','울산','세종','강원','충북','충남','전북','전남','경북','경남','제주'];
const kstDay=t=>new Date(t+9*HOUR).toISOString().slice(0,10);
const active=(job,day)=>job.applicationStart<=day && day<=job.applicationEnd;
const inputTool={name:'guide_jobs',description:'시니어 공고 검색·상세·비교 안내. 사용자 질문을 그대로 query에 전달하고 answer를 그대로 표시합니다.',
  inputSchema:{type:'object',required:['query'],properties:{query:{type:'string',minLength:1,maxLength:200}},additionalProperties:false},
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}};
async function mapTwo(items,fn) {
  let i=0;
  async function worker(){while(i<items.length) await fn(items[i++]);}
  await Promise.all([worker(),worker()]);
}
function createCache({source,national,work=readWork,clock=Date.now,areas=schedules,log=console.log}) {
  const pages=new Map(),details=new Map(),pending=new Map();
  let running,job,cycle=0,failures=0;
  function view(includeNational=true){
    const now=clock(),day=kstDay(now),index=new Map();
    let ready=0;
    for(const [key,p] of pages){
      if(now-p.at>=6*HOUR)continue;
      if(key.endsWith(':0'))ready++;
      for(const j of p.jobs){
        if(!active(j,day)||index.get(j.id)?.at>=p.at)continue;
        const d=details.get(j.id);
        if(d&&d.at>=p.at&&d.data.found===false){index.set(j.id,{at:d.at,missing:true});continue;}
        const extra=d && now-d.at<6*HOUR && d.data.found ? d.data : null;
        if(extra?.job.applicationEnd && extra.job.applicationEnd<day)continue;
        index.set(j.id,{...j,liveNowVerified:false,at:p.at,observedAt:new Date(p.at).toISOString(),detail:extra});
      }
    }
    const nationalView=includeNational&&national?.view();
    if(nationalView)for(const job of nationalView.jobs)index.set(job.id,job);
    const jobs=[...index.values()].filter(j=>!j.missing).sort((a,b)=>a.applicationEnd.localeCompare(b.applicationEnd)||a.id.localeCompare(b.id));
    return {ready,total:areas.length,failures,jobs,now,national:nationalView?.status};
  }
  async function enrich(id) {
    if(pending.has(id))return pending.get(id);
    const task=(async()=>{
      const d=await source('get_job_details',{id});
      if(d.found && d.job?.id!==id) throw Error('ID_MISMATCH');
      if(d.found) {
        const w=await work(id).catch(()=>null);
        if(w) {
          d.job.source=w.url; d.salary=w.salary; d.workTime=w.workTime;
          d.originalUrlStatus='verified_work24_id';
        }
      }
      details.set(id,{at:clock(),data:d});
      return d;
    })().finally(()=>pending.delete(id));
    pending.set(id,task);return task;
  }
  async function collect() {
    let errors=0;
    async function load({region,offset}) {
      try {
        const res=await source('search_jobs',{region,limit:10,offset});
        if(res.fixtureOnly!==false||res.searchIncomplete||!Array.isArray(res.jobs)||
           !Number.isFinite(Date.parse(res.observedAt))||res.jobs.some(j=>!j.liveNowVerified))throw Error('INVALID_BATCH');
        const key=region+':'+offset;
        pages.set(key,{at:Date.parse(res.observedAt),jobs:res.jobs,next:res.nextOffset});
        if(res.nextOffset===null)for(const k of pages.keys())if(k.startsWith(region+':')&&Number(k.split(':')[1])>offset)pages.delete(k);
      } catch { errors++; }
    }
    // One page per request. Publish each complete partition in one Map replacement.
    await mapTwo(areas.map(region=>({region,offset:0})),load);
    const more=areas.map((_,i)=>areas[(i+cycle*6)%areas.length])
      .filter(region=>pages.get(region+':0')?.next===10).slice(0,6);
    await mapTwo(more.map(region=>({region,offset:10})),load);
    const current=view(false).jobs;
    const ids=new Set(current.map(j=>j.id));
    for(const [id,d] of details)if(!ids.has(id)||clock()-d.at>=6*HOUR)details.delete(id);
    const priority=j=>details.get(j.id)?.at??(j.region?.includes('포항')?0:1);
    const todo=current.filter(j=>!details.has(j.id)||clock()-details.get(j.id).at>=3*HOUR)
      .sort((a,b)=>priority(a)-priority(b)).slice(0,12);
    let detailErrors=0;
    await mapTwo(todo,async j=>{try{await enrich(j.id);}catch{detailErrors++;}});
    cycle++;failures=errors;
    log(JSON.stringify({event:'jobs_refresh',cycle,areasReady:view().ready,rows:view().jobs.length,errors,detailErrors,details:details.size}));
  }
  function refresh(){
    if(!running) running=collect().finally(()=>{running=null;});
    return running;
  }
  function start(){
    if(job)return;
    const tick=()=>refresh().catch(()=>log('JOBS_REFRESH_FAILED'));
    job=new Cron('0 * * * *',{timezone:'Asia/Seoul',protect:true},tick);
    national?.start();
    void tick();
  }
  function stop(){national?.stop();job?.stop();job=null;}
  async function lookup(name,args){
    const v=view();
    if(name==='guide_jobs')return {answer:answer(v,args.query)};
    if(name==='get_job_details'){
      const j=v.jobs.find(x=>x.id===args.id);
      if(args.requireLiveStatus) throw Error('LIVE_STATUS_UNAVAILABLE');
      return j?.detail || (j?.source?{found:true,job:j,detailStatus:'not_yet_collected',liveNowVerified:false}:null) || {id:args.id,found:false,reason:'not_in_current_cache',liveNowVerified:false};
    }
    const r=args.anyRegion?'':normalize(args.region||''),k=args.anyWork?'':normalize(args.keyword||'');
    const filtered=v.jobs.filter(j=>matchRegion(j.region,r)&&normalize(j.title+' '+(j.category||'')+' '+(j.organization||'')).includes(k));
    const base={fixtureOnly:false,sourceScope:v.national?.verified?'노인일자리여기 전국 모집공고 및 기업 등록 공고 일부':'한국노인인력개발원 기업 등록 공고 일부',national:v.national,searchIncomplete:true,
      searchNotice:'사전 수집된 일부 공고입니다. 지원 전에 기관에 모집 여부를 확인하세요.',ready:v.ready,total:v.total};
    if(name==='describe_search_options')return {...base,regions:regions(filtered),sampleCount:filtered.length};
    if(args.employmentCode)return {...base,jobs:[],searchNotice:'고용형태 코드는 저장 자료에서 확인할 수 없습니다.'};
    const offset=args.offset??0,end=offset+(args.limit??10);
    return {...base,offset,nextOffset:end<filtered.length?end:null,jobs:filtered.slice(offset,end)};
  }
  lookup.guideTool=inputTool;
  return {refresh,view,start,stop,lookup};
}
module.exports={createCache,kstDay};
