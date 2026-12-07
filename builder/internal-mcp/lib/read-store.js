'use strict';
// Intentionally imports only filesystem read APIs. No writer/source/scheduler import.
const {open}=require('node:fs/promises');
const {validateEnvelope}=require('./schema');
async function readSnapshot(file) {
  let handle;
  try {handle=await open(file,'r'); const stat=await handle.stat(); if(!stat.isFile()||stat.size>9*1024*1024) throw new Error(); return validateEnvelope(JSON.parse(await handle.readFile('utf8'))).snapshot;}
  catch {throw new Error('SNAPSHOT_UNAVAILABLE');} finally {await handle?.close();}
}
function createReader(file) { let lastGood=null; return {async read(){try {lastGood=await readSnapshot(file);return {snapshot:lastGood,state:'filesystem_snapshot'};} catch {if(lastGood)return {snapshot:lastGood,state:'last_known_good_memory'};throw new Error('SNAPSHOT_UNAVAILABLE');}}}; }
module.exports={readSnapshot,createReader};
