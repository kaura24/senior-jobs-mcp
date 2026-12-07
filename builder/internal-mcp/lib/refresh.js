'use strict';
const {assertFixtureMode,validateBatch}=require('./source');
const {saveSnapshot}=require('./write-store');
async function refresh({file,source,mode='fixture'}) {
 assertFixtureMode(mode); let batch;
 try {batch=await source();}catch {throw new Error('SOURCE_FAILED');}
 const snapshot=validateBatch(batch);return saveSnapshot(file,snapshot);
}
module.exports={refresh};
