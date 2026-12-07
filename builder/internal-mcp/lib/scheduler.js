'use strict';
// Delay starts AFTER each run settles, so slow refreshes never overlap.
function startScheduler({run,intervalMs,onResult=()=>{},onError=()=>{}}) {
 if(typeof run!=='function'||!Number.isSafeInteger(intervalMs)||intervalMs<10)throw new Error('INVALID_SCHEDULE');
 let stopped=false,timer,active;
 const tick=()=>{if(stopped)return;active=(async()=>{try{const result=await run();onResult(result);}catch{try{onError('REFRESH_FAILED');}catch{}}finally{if(!stopped)timer=setTimeout(tick,intervalMs);}})();};
 tick();return {async stop(){stopped=true;clearTimeout(timer);await active;}};
}
module.exports={startScheduler};
