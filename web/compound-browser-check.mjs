// Reproducible optional browser observation. Run through npm exec --package=playwright.
import http from 'node:http';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const bin=process.env.PATH.split(path.delimiter).find(p=>existsSync(path.join(p,'..','playwright','index.mjs')));
if(!bin)throw Error('Run through npm exec --yes --package=playwright -- node web/compound-browser-check.mjs');
const {chromium}=await import(pathToFileURL(path.resolve(bin,'..','playwright','index.mjs')));
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const ticks=Number(process.argv.find(x=>x.startsWith('--ticks='))?.split('=')[1]||600);
if(!Number.isInteger(ticks)||ticks<1)throw Error('invalid tick count');
let mode='sphere';
const server=http.createServer(async(req,res)=>{try{
  const raw=decodeURIComponent(new URL(req.url,'http://localhost').pathname),file=path.resolve(root,'.'+raw);
  if(!file.startsWith(root+path.sep))throw Error('outside workspace');let body=await fs.readFile(file);
  if(raw.endsWith('/web/main.js')){
    let source=body.toString();
    const state='const state=initialState();',step='step(state);const effectsStart=';
    if(!source.includes(state)||!source.includes(step))throw Error('instrumentation anchors changed');
    source=source.replace(state,`const state=initialState();window.__fleetState=state;state.hitShape='${mode}';window.__compoundObserve={events:0,candidates:0,sphereTests:0,localTransforms:0,boxTests:0,blocks:0,noHits:0};`);
    source=source.replace(step,`step(state);window.__compoundObserve.events+=state.attackEvents.length;for(const key of ['rayCandidates','sphereTests','localTransforms','boxTests'])window.__compoundObserve[key==='rayCandidates'?'candidates':key]+=state.combatStats[key]||0;if(state.profile?.ticks>=${ticks})state.phase='PREPARATION';const effectsStart=`);
    body=Buffer.from(source);
  }
  if(raw.endsWith('/web/simulation.js')){
    let source=body.toString(),anchor="if(!first||teamByFleet.get(first.ship.fleetId)===shot.team){";
    if(!source.includes(anchor))throw Error('contact instrumentation anchor changed');
    source=source.replace(anchor,"if(!first)window.__compoundObserve.noHits++;else if(teamByFleet.get(first.ship.fleetId)===shot.team)window.__compoundObserve.blocks++;"+anchor);body=Buffer.from(source);
  }
  const types={'.html':'text/html','.js':'text/javascript','.json':'application/json','.csv':'text/csv','.png':'image/png','.jpg':'image/jpeg','.fbx':'application/octet-stream'};
  res.writeHead(200,{'content-type':types[path.extname(file).toLowerCase()]||'application/octet-stream','cache-control':'no-store'});res.end(body);
}catch(e){res.writeHead(404);res.end(e.message)}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{for(mode of ['sphere','compound']){
  const page=await browser.newPage({viewport:{width:1280,height:720}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/Fleet%20Doctrine/web/index.html?profile=1`,{waitUntil:'domcontentloaded',timeout:90000});
  await page.waitForFunction(()=>!document.querySelector('#start').disabled||document.querySelector('#error').textContent,null,{timeout:90000});
  if(await page.locator('#start').isDisabled())throw Error('startup: '+await page.locator('#error').textContent());
  await page.click('#start');await page.waitForFunction(n=>window.__fleetState.profile.ticks>=n,ticks,{timeout:120000,polling:500});
  const result=await page.evaluate(()=>{const s=window.__fleetState,p=s.profile,a=[...p.frameIntervals].sort((x,y)=>x-y),at=q=>a[Math.max(0,Math.ceil(q*a.length)-1)];return {ticks:p.ticks,shots:p.shots,wallMs:p.wallMs,cappedMs:p.cappedMs,droppedStepMs:p.droppedStepMs,frames:a.length,p50:at(.5),p95:at(.95),p99:at(.99),ms:p.ms,observed:window.__compoundObserve,alive:s.fleets.flatMap(f=>f.ships).filter(x=>x.alive).length};});
  console.log(JSON.stringify({mode,...result,errors,environment:'Edge headless; SwiftShader; 1280x720; instrumentation enabled'}));if(errors.length)process.exitCode=1;await page.close();
}}finally{await browser.close();server.close();}
