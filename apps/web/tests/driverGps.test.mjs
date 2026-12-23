import test from 'node:test';
import assert from 'node:assert/strict';
import {trackDriver} from '../src/driverGps.ts';

const point=()=>({coords:{latitude:16,longitude:107,accuracy:12},timestamp:Date.now()});
function phone(t,respond){
 let gps,fail,cleared=0;
 const calls=[],events=[],screen=new EventTarget();
 const geo={watchPosition(ok,bad){gps=ok;fail=bad;return 3},clearWatch(id){assert.equal(id,3);cleared++}};
 Object.defineProperty(navigator,'geolocation',{value:geo,configurable:true});
 globalThis.window=screen;
 t.mock.method(globalThis,'fetch',async(url,init)=>{
   calls.push([url,init.method]);
   if(url.endsWith('tracking-session'))return Response.json({token:'synthetic'});
   if(init.method==='DELETE')return Response.json({ok:true});
   assert.equal(init.headers.Authorization,'Bearer synthetic');
   return respond();
 });
 const stop=trackDriver('sim-1',msg=>events.push(msg),msg=>events.push(msg));
 t.after(()=>{stop();delete globalThis.window;delete navigator.geolocation});
 return {stop,gps,fail,events,calls,screen,cleared:()=>cleared};
}
test('driver permission denied does not create GPS session',async t=>{
 const p=phone(t);p.fail({code:1});await p.gps(point());
 assert.equal(p.calls.length,0);assert.equal(p.cleared(),1);
});
test('driver starts once, filters fixes, retries new fix, stops on leaving',async t=>{
 let online=false;
 const p=phone(t,()=>{if(!online)throw new TypeError('offline');return Response.json({ok:true})});
 await p.gps({...point(),timestamp:Date.now()-125000});await p.gps({...point(),coords:{accuracy:201}});
 assert.equal(p.calls.length,0);
 await p.gps(point());online=true;await p.gps(point());
 assert.match(p.events.at(-1),/Đã gửi/);
 p.screen.dispatchEvent(new Event('pagehide'));await p.gps(point());
 assert.deepEqual(p.calls,[['/api/trips/sim-1/tracking-session','POST'],['/api/tracking/location','POST'],['/api/tracking/location','POST'],['/api/tracking/session','DELETE']]);
});
test('server closes trip, GPS watcher stops',async t=>{
 const p=phone(t,()=>Response.json({detail:'Chuyến đã đóng'},{status:409}));
 await p.gps(point());assert.equal(p.cleared(),1);assert.match(p.events.at(-1),/GPS đã dừng/);
});
test('logout cancels pending GPS, ignores delayed callbacks',async t=>{
 const p=phone(t);const fix=p.gps(point());p.stop();await fix;await p.gps(point());
 assert.equal(p.calls.length,1);assert.equal(p.cleared(),1);
});