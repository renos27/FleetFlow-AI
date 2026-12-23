import test from 'node:test';
import assert from 'node:assert/strict';
import {streetQuery,needsPin,sameStreet} from '../src/addressMatch.ts';
import {resilientFetch} from '../src/resilientFetch.ts';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const query='số 79 đường bà triệu phường đồng phú thành phố đồng hới tỉnh quảng bình';
test('Old address, aliases, wrong alley and street-only results',()=>{
 for(const input of [query,'79 Bà Triệu, P. Đồng Phú, TP. Đồng Hới, Quảng Bình']){
  assert.equal(streetQuery(input).join(', ').toLowerCase(),'bà triệu, đồng hới');
  assert.equal(sameStreet(input,'Ngõ 137 Bà Triệu, Đồng Hới'),false);
  assert.equal(needsPin(input,'Đường Bà Triệu, Đồng Hới, Quảng Trị'),true);
  assert.equal(needsPin(input,'79, Đường Bà Triệu, Đồng Hới'),false);
  assert.equal(needsPin(input,'79, Đường Bà Triệu, Hà Nội'),true);
 }
});
test('Only replay reads, respect cancellation and server errors',async t=>{
 let calls=0;
 const fetch=t.mock.method(globalThis,'fetch',async()=>{if(++calls===1)throw new TypeError('offline');return new Response('ok')});
 assert.equal((await resilientFetch('/api/health',{})).status,200);
 assert.equal(calls,2);
 fetch.mock.mockImplementation(async()=>new Response('',{status:503}));
 await resilientFetch('/api/bookings',{method:'POST'});
 assert.equal(fetch.mock.callCount(),3);
 await assert.rejects(resilientFetch('/api/health',{signal:AbortSignal.abort()}));
 assert.equal(fetch.mock.callCount(),3);
});
test('GPS ignores stale, inaccurate and stopped callbacks, recovers on fresh fix',async()=>{
 const html=readFileSync(new URL('../../api/app/driver_location.html',import.meta.url),'utf8');
 const elements={start:{},stop:{},status:{},trip:{}};
 let gps,count=0;
 const browser={location:{hash:'#test'},document:{getElementById:id=>elements[id]},window:{addEventListener(){}},setInterval(){},clearInterval(){},setTimeout,clearTimeout,AbortController,isSecureContext:true,navigator:{geolocation:{watchPosition(fn){gps=fn;return 1},clearWatch(){}}},fetch:async url=>{
  if(url.endsWith('session'))return Response.json({plate:'SIM',trip_code:'SIM'});
  if(++count===1)throw new TypeError('offline');
  return Response.json({});
 }};
 vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],browser);
 await new Promise(setImmediate);
 elements.start.onclick();
 const point={coords:{latitude:11,longitude:106,accuracy:10},timestamp:Date.now()};
 gps({...point,timestamp:Date.now()-180000});gps({...point,coords:{accuracy:201}});
 assert.equal(count,0);
 gps(point);await new Promise(setImmediate);
 gps(point);await new Promise(setImmediate);
 assert.match(elements.status.textContent,/Đã gửi/);
 elements.stop.onclick();gps(point);assert.equal(count,2);
});