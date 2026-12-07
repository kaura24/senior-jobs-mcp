'use strict';
const fs=require('node:fs/promises');
const {validateSnapshot}=require('./schema');
function assertFixtureMode(mode='fixture') {if(mode!=='fixture')throw new Error('PRODUCTION_GATES_UNRESOLVED');}
function fixtureSource(file) {return async()=>{try {const stat=await fs.stat(file);if(stat.size>8*1024*1024)throw new Error();return JSON.parse(await fs.readFile(file,'utf8'));} catch {throw new Error('FIXTURE_UNAVAILABLE');}};}
function validateBatch(batch) {if(!batch||batch.complete!==true||batch.fixtureOnly!==true||!Number.isSafeInteger(batch.expectedCount)||batch.expectedCount!==batch.snapshot?.jobs?.length)throw new Error('INCOMPLETE_SOURCE');return validateSnapshot(batch.snapshot);}
// No authenticated adapter exists. In particular no environment credential is read.
module.exports={assertFixtureMode,fixtureSource,validateBatch};
