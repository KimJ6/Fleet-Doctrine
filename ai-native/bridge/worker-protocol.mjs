// Game host version=1 INIT/READY/PLAN protocol; legacy Worker uses it too.
// Host owns stale-request handling and fallback. No hidden state is requested.
export function createPlannerHandler({loadModule,planNative,post,now=()=>performance.now()}){
  let initialized=null,loading=null;
  return async ({data})=>{
    if(data?.version!==1)return;
    const reply=(type,payload={})=>post({type,version:1,requestId:data.requestId,stamp:data.stamp,...payload});
    const sig=JSON.stringify(data.stamp);
    if(data.type==='INIT'){initialized={id:data.requestId,sig,used:false};reply('READY');return;}
    if(data.type!=='PLAN')return;
    if(!initialized||initialized.id!==data.requestId||initialized.sig!==sig||initialized.used){reply('ERROR',{error:'Invalid or duplicate initialized plan request'});return;}
    const owner=initialized;owner.used=true;
    const started=now();try{
      const pass=data.stamp?.pass;if(!['PRE','POST'].includes(pass)||data.observation?.turn!==data.stamp.turn)throw Error('Plan stamp/observation mismatch');
      const module=await (loading??=Promise.resolve().then(loadModule));if(owner!==initialized)return;
      const options={...data.options,allowJump:pass==='PRE'&&data.options?.allowJump!==false};
      const plan=planNative(module,data.observation,options);if(owner!==initialized)return;
      reply('RESULT',{plan,computeMs:now()-started});
    }catch(error){if(owner===initialized){loading=null;reply('ERROR',{error:String(error?.stack??error)});}}
  };
}
