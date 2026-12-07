'use strict';
const path=require('node:path');
const {assertFixtureMode,fixtureSource}=require('./lib/source');
const {refresh}=require('./lib/refresh');
const {startScheduler}=require('./lib/scheduler');
try {const mode=process.env.MODE||'fixture';assertFixtureMode(mode);const file=process.env.SNAPSHOT_PATH||path.join(__dirname,'state/snapshot.json');const source=fixtureSource(process.env.FIXTURE_PATH||path.join(__dirname,'fixtures/jobs.json'));const scheduler=startScheduler({run:()=>refresh({mode,file,source}),intervalMs:Number(process.env.INTERVAL_MS||60000),onResult:r=>console.log(JSON.stringify({fixtureOnly:true,changed:r.changed})),onError:()=>console.error('LOCAL_REFRESH_FAILED')});for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>scheduler.stop().then(()=>{process.exitCode=0;}));}catch {console.error('LOCAL_SCHEDULER_BLOCKED');process.exitCode=1;}
