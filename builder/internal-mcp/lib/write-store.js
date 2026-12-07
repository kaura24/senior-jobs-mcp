'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {serialize,digest,validateSnapshot,validateEnvelope}=require('./schema');
// One writer per shared volume, enforced by exclusive lock; stale locks require operator review.
async function saveSnapshot(file,snapshot) {
 validateSnapshot(snapshot); await fs.mkdir(path.dirname(file),{recursive:true});
 let lock; try {lock=await fs.open(file+'.lock','wx',0o600);}catch {throw new Error('WRITER_LOCKED');}
 const temp=file+'.'+randomUUID()+'.tmp'; let handle;
 try {
   let old;
   try {old=validateEnvelope(JSON.parse(await fs.readFile(file,'utf8')));} catch(e) {if(e.code!=='ENOENT') throw new Error('EXISTING_SNAPSHOT_CORRUPT');}
   const hash=digest(snapshot); if(old?.digest===hash)return {changed:false,digest:hash};
   handle=await fs.open(temp,'wx',0o600); await handle.writeFile(serialize({version:1,digest:hash,snapshot})); await handle.sync(); await handle.close(); handle=null;
   await fs.rename(temp,file);
   try {const dir=await fs.open(path.dirname(file),'r');try{await dir.sync();}finally{await dir.close();}} catch {const error=new Error('SNAPSHOT_PUBLISHED_DURABILITY_UNCONFIRMED');error.published=true;throw error;}
   return {changed:true,digest:hash};
 } finally {await handle?.close(); await fs.unlink(temp).catch(()=>{});await lock.close();await fs.unlink(file+'.lock');}
}
module.exports={saveSnapshot};
