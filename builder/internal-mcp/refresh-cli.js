'use strict';
const path=require('node:path');
const {assertFixtureMode,fixtureSource}=require('./lib/source');
const {refresh}=require('./lib/refresh');
async function main(){const mode=process.env.MODE||'fixture';assertFixtureMode(mode);const result=await refresh({mode,file:process.env.SNAPSHOT_PATH||path.join(__dirname,'state/snapshot.json'),source:fixtureSource(process.env.FIXTURE_PATH||path.join(__dirname,'fixtures/jobs.json'))});console.log(JSON.stringify({fixtureOnly:true,changed:result.changed}));}
if(require.main===module)main().catch(()=>{console.error('LOCAL_REFRESH_FAILED');process.exitCode=1;});
