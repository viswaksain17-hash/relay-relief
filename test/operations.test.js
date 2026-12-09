import test from 'node:test';
import assert from 'node:assert/strict';
import {initial, apply, eta, replay, bids} from '../public/engine.js';
import {equipment, kg, roads, exclusion} from '../public/network.js';
import {atRisk, attention, crossing, compare, stress} from '../public/planning.js';
import {map,overlay} from '../public/map.js';
import {parseReport} from '../public/intake.js';

test('bridge comparison accounts for time in transit without touching the exercise',()=>{
  const s=initial(), before=structuredClone(s);
  const {original,alternative}=crossing(s,'R-01');
  assert.equal(original.minutes,18);
  assert.equal(alternative.minutes,24);
  assert.ok(original.edges.includes(9) && !alternative.edges.includes(9));
  assert.match(attention(s).detail,/80 medical kits/);
  assert.deepEqual(s,before);
  apply(s,{type:'road',id:9});
  assert.equal(eta(s,s.fleet[0]),alternative.minutes);
  assert.equal(crossing(s,'R-01').closed,true);
});
test('regional wind and flood limits differ by class and trigger a hold then recovery',()=>{
  const s=initial();
  const set=(flood,wind)=>apply(s,{type:'zone',zone:'River',flood,wind});
  set(25,0);
  assert.match(exclusion(s,roads[9],s.fleet[0]),/flood/);
  assert.equal(exclusion(s,roads[9],s.fleet[4]),'');
  set(0,80);
  assert.match(exclusion(s,roads[9],s.fleet[0]),/wind/);
  assert.equal(eta(s,s.fleet[0]),null);
  assert.ok(atRisk(s,s.orders[0]));
  set(0,0);
  apply(s,{type:'tick',n:50});
  assert.equal(s.orders[0].done,80);
  assert.throws(()=>set(-1,0));
  assert.throws(()=>apply(s,{type:'zone',zone:'constructor',flood:1,wind:0}));
});
test('cold requests use only compatible depots and vehicles and respect weight limits',()=>{
  const s=initial();
  apply(s,{type:'tick',n:40});
  const request={type:'request',site:'clinic',item:'Medical',qty:400,priority:'Critical',cold:true,dueIn:1};
  apply(s,request);
  const o=s.orders.at(-1);
  assert.ok(o.sent>0 && o.sent<o.qty);
  for (const v of s.fleet.filter(v=>v.job===o.id)) {
    assert.equal(v.pickup,'north');
    assert.ok(equipment(v.id).cold);
    assert.ok(v.qty*kg.Medical<=equipment(v.id).payload);
  }
  assert.ok(atRisk(s,o));
  assert.ok(o.decisions[0].rejected.some(x=>x.includes('refrigeration')));
  assert.throws(()=>apply(s,{...request,item:'Food'}));
  assert.throws(()=>apply(s,{...request,dueIn:0}));
  const water=bids(s,{qty:500,sent:0,done:0,item:'Water',site:'camp'});
  assert.ok(water.length);
  assert.ok(water.every(b=>b.qty*kg.Water<=equipment(b.v.id).payload));
});
test('strategy comparison matches actual replay for every policy, including ties',()=>{
  const s=initial(), before=structuredClone(s);
  const {rows,changes,horizon}=compare(s,stress);
  assert.deepEqual(s,before);
  assert.equal(rows.length,4);
  assert.ok(new Set(rows.map(r=>r.onTime)).size>1);
  for (const row of rows) {
    const next=replay([{type:'policy',policy:row.policy},...changes,{type:'tick',n:horizon}]);
    assert.equal(row.onTime,next.orders.reduce((n,o)=>n+o.onTime,0));
    assert.equal(row.due,next.orders.reduce((n,o)=>n+o.qty-o.done,0));
    assert.equal(row.critical,next.orders.filter(o=>o.priority==='Critical' && o.due<=next.time && o.onTime<o.qty).length);
  }
  assert.throws(()=>apply(s,{type:'policy',policy:'invented'}));
});
test('Hindi intake, named keyboard markers and two distinct route styles',()=>{
  assert.deepEqual(parseReport('तुरंत तारनाका 40 कंबल'),{site:'hall',qty:40,item:'Blankets',priority:'Critical'});
  assert.match(map(initial()),/tabindex="0" role="button" aria-label=/);
  assert.match(overlay([9],[8]),/stroke-dasharray="11 7"/);
});

test('refrigerated requests identify distinct stock, fleet and routing blockers', () => {
  const request = {type:'request',site:'clinic',item:'Medical',qty:120,priority:'Critical',cold:true};

  const shortage = initial();
  apply(shortage, request);
  assert.match(shortage.orders.at(-1).reason, /No refrigerated stock.*Secunderabad/);
  apply(shortage, {type:'restock',site:'north',item:'Medical',qty:40});
  assert.match(shortage.orders.at(-1).reason, /Waiting for an available refrigerated vehicle/);
  apply(shortage, {type:'tick',n:120});
  assert.equal(shortage.orders.at(-1).done, 120);

  const isolated = initial();
  for (const id of [9, 11, 13]) apply(isolated, {type:'road',id});
  apply(isolated, {...request,qty:40});
  assert.match(isolated.orders.at(-1).reason, /No compatible pickup and delivery path/);
  apply(isolated, {type:'road',id:11});
  assert.equal(isolated.orders.at(-1).sent, 40);
  assert.equal(isolated.orders.at(-1).reason, '');
});
