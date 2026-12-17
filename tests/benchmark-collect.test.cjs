const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const nasdaq=require('../scripts/collect-nasdaq.cjs');
const fx=require('../scripts/collect-usdkrw.cjs');
const now=new Date('2026-03-10T14:00:00Z');
const historicalMonths=[];
for(let y=2021;y<=2025;y++)for(let m=1;m<12;m++)historicalMonths.push(new Date(Date.UTC(y,m,0)).toISOString().slice(0,10));
const dates=['2020-12-31','2021-12-31','2022-12-30','2023-12-29','2024-12-31','2025-12-31','2026-01-30','2026-02-27','2026-03-09','2026-03-10'];
const annual=[27.51,-32.38,55.13,25.88,21.02];
const closes=[10000]; for(const rate of annual)closes.push(closes.at(-1)*(1+rate/100));
closes.push(22000,23000,24000,25000);
const pairs=dates.map((d,i)=>[d,closes[i]]).concat(historicalMonths.map(d=>[d,18000])).sort(([a],[b])=>a.localeCompare(b));
dates.splice(0,dates.length,...pairs.map(([d])=>d));
closes.splice(0,closes.length,...pairs.map(([,v])=>v));
const primary=(symbol,currency,rows,values)=>({ok:true,json:async()=>({chart:{result:[{
  meta:{symbol,currency,exchangeTimezoneName:'America/New_York'},
  timestamp:rows.map(d=>Date.parse(d+'T20:00:00Z')/1000),indicators:{quote:[{close:values}]}
}]}})});
const ns=(filter=()=>true,values=closes,symbol='^XNDX')=>async()=>primary(symbol,'USD',dates.filter(filter),values.filter((_,i)=>filter(dates[i])));
const rates=(reference=1340)=>async url=>url.includes('fredgraph')
  ?{ok:true,text:async()=>['observation_date,DEXKOUS',...dates.map(d=>d+','+reference)].join('\n')}
  :primary('KRW=X','KRW',dates,dates.map(()=>1350));
test('NASDAQ verifies official years, excludes the in-progress latest close, and writes shape used by browser',async()=>{
  const file=await nasdaq.next(null,now,ns());
  assert.equal(file.symbol,'^XNDX');
  assert.equal(file.currency,'USD');
  assert.deepEqual(file.latest,{date:'2026-03-09',close:24000});
  assert.equal(file.yearEnd[0].year,2020);
  assert.deepEqual(file.monthEnd.slice(-2).map(p=>p.ym),['2026-01','2026-02']);
  assert.equal(file.monthEnd[0].ym,'2021-01');
  assert.equal(file.monthEnd.length,62);
  assert.equal(file.verified.length,5);
  assert.equal(await nasdaq.next(file,new Date(+now+60000),ns()),null);
});
test('NASDAQ rejects mismatched official return and price-only series',async()=>{
  const wrong=closes.slice();wrong[dates.indexOf('2022-12-30')]*=1.02;
  await assert.rejects(nasdaq.next(null,now,ns(undefined,wrong)),/official-mismatch-2022/);
  await assert.rejects(nasdaq.next(null,now,ns(undefined,closes,'^NDX')),/unexpected-series/);
});
test('missing completed month or publication date regression rejects new data',async()=>{
  const orig=await nasdaq.next(null,now,ns());
  await assert.rejects(nasdaq.next(orig,now,ns(d=>d!=='2026-03-09')),/latest-date-regressed/);
  await assert.rejects(nasdaq.next(orig,now,ns(d=>d!=='2026-02-27')),/incomplete-month-2026-02/);
});
test('FX retains daily closes from the primary source and rejects a wrong scale against FRED',async()=>{
  const file=await fx.next(null,now,rates());
  assert.equal(file.symbol,'KRW=X');
  assert.equal(file.currency,'KRW');
  assert.equal(file.daily['2020-12-31'],1350);
  assert.equal(file.daily['2026-03-09'],1350);
  assert.equal(file.daily['2026-03-10'],undefined);
  assert.equal(file.verified.at(-1).fred,1340);
  await assert.rejects(fx.next(null,now,rates(13)),/fx-reference-mismatch/);
  await assert.rejects(fx.next({...file,daily:{...file.daily,'2026-03-06':1350}},now,rates()),/missing-published-daily-point/);
});
test('new public collectors use read-only, unprivileged PR dry-runs and pinned actions',()=>{
  for(const [workflow,script,out] of [['nasdaq-tr','nasdaq','nasdaq100-tr'],['usdkrw','usdkrw','usdkrw']]){
    const text=readFileSync(`.github/workflows/${workflow}.yml`,'utf8');
    const check=text.split(/\n  collect:/)[0];
    assert.match(check,/permissions:\n  contents: read/);
    assert.match(check,/persist-credentials: false/);
    assert.match(check,new RegExp(`node scripts/collect-${script}\\.cjs --dry-run`));
    assert.doesNotMatch(check.replace(/^\s*#.*$/gm,""),/\b(?:write|secrets|git push)\b/i);
    const pins=[...text.matchAll(/uses: [\w/-]+@(\S+)/g)].map(m=>m[1]);
    assert.ok(pins.length&&pins.every(pin=>/^[a-f0-9]{40}$/.test(pin)));
    assert.match(text,new RegExp(`git add data/${out}\\.json`));
  }
});
