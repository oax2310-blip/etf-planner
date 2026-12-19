const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=['repo-security.js','price-collection.js'].map(n=>fs.readFileSync(path.join(__dirname,'../js',n),'utf8')).join('\n');
const ID='fake-request-1234',cfg={repo:'example/private-data',token:'fake-data-token'},collector='oax2310-blip/etf-planner-data';
const reply=(doc,status=200,etag='')=>new Response(status===204||status===304?null:JSON.stringify(doc),{status,headers:etag?{ETag:etag}:{}});
function setup(fetcher,initial={}){
  const requests=[],messages=[],timers=new Map(),cleared=[];
  const stored=new Map(Object.entries({'etf-planner-collection-request-token':'fake-issues-token','etf-planner-collection-data-repo':cfg.repo,...initial}));
  const context=vm.createContext({localStorage:{getItem:k=>stored.get(k)},AbortController,crypto:{randomUUID:()=>ID},setTimeout:(fn,ms)=>{if(ms===5000)queueMicrotask(fn);else timers.set(ms,fn);return ms;},clearTimeout:ms=>cleared.push(ms),fetch:async(url,options)=>{requests.push({url,options});return fetcher(url,options,requests.length);}});
  vm.runInContext(source,context);
  return {requests,messages,timers,cleared,stored,run:(same=()=>true,c=cfg)=>context.collectPricesNow(c,message=>messages.push(message),same)};
}
const normal=(url,options)=>url.endsWith('/issues')?reply({number:123},201):url.endsWith('/issues/123')?reply({state:'open'}):reply({stocks:{AAA:{close:20}},collectionRequests:[{id:ID,failed:false}]},200,'"new"');

test('Issues 토큰은 요청·상태에만, 데이터 토큰은 데이터 조회에만 쓰며 투자정보는 요청에 포함하지 않는다',async()=>{
  const h=setup(normal),result=await h.run();
  assert.equal(h.requests.length,3);
  const [create,status,read]=h.requests;
  assert.equal(create.url,`https://api.github.com/repos/${collector}/issues`);
  assert.deepEqual(JSON.parse(create.options.body),{title:'ETF price collection',body:JSON.stringify({version:1,request_id:ID})});
  assert.equal(create.options.headers.Authorization,'Bearer fake-issues-token');
  assert.equal(status.options.headers.Authorization,'Bearer fake-issues-token');
  assert.equal(read.options.headers.Authorization,'Bearer fake-data-token');
  assert.ok(read.url.startsWith('https://api.github.com/repos/'+cfg.repo+'/contents/'));
  assert.ok(h.requests.every(r=>r.options.redirect==='error'&&r.options.cache==='no-store'));
  assert.equal(result.doc.stocks.AAA.close,20);assert.equal(result.etag,'"new"');
});
test('실패·토큰 누락·같은 토큰·옛 수집 저장소에 dispatch나 추가 권한으로 우회하지 않는다',async()=>{
  for(const status of [401,403,404,422]){const h=setup(()=>reply(null,status));await assert.rejects(h.run());assert.equal(h.requests.length,1);}
  for(const initial of [{'etf-planner-collection-request-token':''},{'etf-planner-collection-request-token':cfg.token},{'etf-planner-collection-data-repo':'different/data'}]){
    const h=setup(normal,initial);await assert.rejects(h.run());assert.equal(h.requests.length,0);
  }
  for(const repo of [collector,collector.toUpperCase(),collector+'.git']){const h=setup(normal);await assert.rejects(h.run(()=>true,{...cfg,repo}));assert.equal(h.requests.length,0);}
});
test('다른 요청·이전 시세·304·404는 완료로 받지 않고 내 요청 영수증을 기다린다',async()=>{
  const docs=[reply({stocks:{},collectionRequests:[{id:'other-request'}]},200,'"old"'),reply(null,304),reply(null,404),normal('data',{})];
  const h=setup((u,o)=>u.includes('/issues')?normal(u,o):docs.shift());await h.run();
  const reads=h.requests.filter(r=>r.url.includes('/contents/'));assert.equal(reads.length,4);
  assert.equal(reads[1].options.headers['If-None-Match'],'"old"');
});
test('작업 거부·실패는 마지막 시세를 유지하고 반복 요청하지 않는다',async()=>{
  for(const status of ['failed','rate-limited','duplicate-request']){
    const h=setup((u,o)=>u.endsWith('/123')?reply({state:'closed',body:JSON.stringify({request_id:ID,status})}):normal(u,o));
    await assert.rejects(h.run());assert.equal(h.requests.length,2);
  }
});
test('일부 조회 실패는 완료 결과에 경고로 전달한다',async()=>{
  const h=setup((u,o)=>u.includes('/issues')?normal(u,o):reply({stocks:{},collectionRequests:[{id:ID,failed:true}]}));
  assert.match((await h.run()).message,/일부 조회 실패/);
});
test('요청 응답의 잘못된 issue 번호와 본문은 경로·코드로 실행하지 않는다',async()=>{
  for(const number of ['../actions/workflows',-1,1.5,null]){const h=setup(()=>reply({number},201));await assert.rejects(h.run());assert.equal(h.requests.length,1);}
});
test('요청이 멈추면 전체 제한으로 취소하고 타이머를 정리한다',async()=>{
  const h=setup((u,o)=>new Promise((resolve,reject)=>o.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true})));
  const task=h.run();h.timers.get(300000)();await assert.rejects(task,/완료를 아직/);assert.deepEqual(h.cleared,[300000]);
});
test('데이터 또는 요청 토큰 변경 후에는 이전 인증으로 후속 요청하지 않는다',async()=>{
  let same=true;const h=setup(()=>{same=false;return reply({number:123},201);});await assert.rejects(h.run(()=>same),/연결 설정/);assert.equal(h.requests.length,1);
  const h2=setup(()=>{h2.stored.set('etf-planner-collection-request-token','different-token');return reply({number:123},201);});await assert.rejects(h2.run(),/연결 설정/);assert.equal(h2.requests.length,1);
});

test('정기 수집 지연: 평일 10:20~15:20은 70분, 그 밖(저녁·밤·주말·휴장일)은 7시간 30분 넘게 수집이 없으면 지연으로 본다',()=>{
  const context=vm.createContext({});vm.runInContext(source,context);
  const btc={stocks:{'BTC-USD':{kind:'코인',close:1},'360750':{kind:'국내',close:1}}}; // 비트코인을 받는 동안: 주말 예약도 3시간마다
  const late=(updated,now,prices=btc)=>context.priceCollectionLate(updated,new Date(now),prices);
  const kst=s=>`${s}+09:00`;
  assert.equal(late(kst('2026-10-26T10:00:00'),kst('2026-10-26T11:05:00')),false,'월요일 장중 65분(한 번 빠짐)');
  assert.equal(late(kst('2026-10-26T09:50:00'),kst('2026-10-26T11:05:00')),true,'월요일 장중 75분 → 두 번 빠짐');
  assert.equal(late(kst('2026-10-26T03:23:00'),kst('2026-10-26T10:10:00')),false,'10:20 전은 밤 기준(06:40 예약 한 번 빠짐)');
  assert.equal(late(kst('2026-10-26T16:53:00'),kst('2026-10-26T23:53:00')),false,'16:40 뒤 저녁 예약이 모두 빠져도 7시간');
  assert.equal(late(kst('2026-10-26T15:00:00'),kst('2026-10-26T23:00:00')),true,'저녁 8시간 → 16:40 수집도 빠짐');
  assert.equal(late(kst('2026-10-25T09:00:00'),kst('2026-10-25T15:00:00')),false,'일요일 6시간(3시간 예약 한 번 빠짐)');
  assert.equal(late(kst('2026-10-25T07:00:00'),kst('2026-10-25T15:00:00')),true,'비트코인을 받는 일요일 8시간 → 두 번 빠짐');
  // 경계: 평일 장중은 10:20 이상 15:20 미만(분 단위), 지연은 기준 시간을 넘을 때만
  assert.equal(late(kst('2026-12-22T09:00:30'),kst('2026-12-22T10:20:30')),true,'10:20 장중 시작 → 80분이면 지연');
  assert.equal(late(kst('2026-12-22T09:00:30'),kst('2026-12-22T10:19:30')),false,'10:19는 밤 기준');
  assert.equal(late(kst('2026-12-22T14:00:30'),kst('2026-12-22T15:20:30')),false,'15:20부터는 밤 기준');
  assert.equal(late(kst('2026-12-22T14:00:30'),kst('2026-12-22T15:19:30')),true,'15:19는 장중 기준 → 79분이면 지연');
  assert.equal(late(kst('2026-12-19T09:00:00'),kst('2026-12-19T12:00:00')),false,'토요일 낮은 장중(70분) 기준이 아님');
  assert.equal(late(kst('2026-12-22T12:30:00'),kst('2026-12-22T20:00:00')),false,'정확히 450분은 아직 지연 아님');
  assert.equal(late(kst('2026-12-22T12:30:00'),'2026-12-22T11:00:00.001Z'),true,'450분을 1밀리초 넘으면 지연');
  for(const bad of ['', null, undefined, 'not-a-date'])assert.equal(late(bad,kst('2026-10-26T11:00:00')),false,`수집 시각 모름: ${bad}`);
});

test('정기 수집 지연: 비트코인을 받지 않으면 토요일 06:40~월요일 09:30(주말 예약 없음)은 지난 시간에서 뺀다',()=>{
  const context=vm.createContext({});vm.runInContext(source,context);
  const kst=s=>`${s}+09:00`, stocks={stocks:{'360750':{kind:'국내',close:1},SPY:{kind:'해외',close:1}}};
  for(const prices of [stocks,{stocks:{}},null,undefined,{stocks:'broken'}]){
    const late=(updated,now)=>context.priceCollectionLate(updated,new Date(now),prices);
    const label=JSON.stringify(prices)??'undefined';
    assert.equal(late(kst('2026-10-24T06:41:00'),kst('2026-10-25T20:00:00')),false,`${label}: 토요일 06:40 수집 뒤 일요일 저녁`);
    assert.equal(late(kst('2026-10-24T06:41:00'),kst('2026-10-26T10:15:00')),false,`${label}: 월요일 장중 판정 전(09:30→10:15)`);
    assert.equal(late(kst('2026-10-24T06:41:00'),kst('2026-10-26T10:39:00')),false,`${label}: 월요일 10:39 → 09:30부터 69분`);
    assert.equal(late(kst('2026-10-24T06:41:00'),kst('2026-10-26T10:41:00')),true,`${label}: 월요일 09:30·10:00 수집이 빠짐`);
    assert.equal(late(kst('2026-10-26T09:31:00'),kst('2026-10-26T10:30:00')),false,`${label}: 월요일 첫 수집 뒤`);
    assert.equal(late(kst('2026-10-23T22:00:00'),kst('2026-10-24T12:00:00')),true,`${label}: 금요일 밤~토요일 06:40 수집이 모두 빠짐(8시간 40분)`);
    assert.equal(late(kst('2026-10-23T23:50:00'),kst('2026-10-25T12:00:00')),true,`${label}: 450분 미만이어도 주말 직전 05:40·06:40 수집이 빠짐`);
    assert.equal(late(kst('2026-10-17T06:41:00'),kst('2026-10-25T12:00:00')),true,`${label}: 한 주 넘게 수집 없음`);
    assert.equal(late(kst('2026-09-01T06:41:00'),kst('2026-10-25T12:00:00')),true,`${label}: 5주 넘게 수집 없음`);
    assert.equal(late(kst('2026-10-26T16:53:00'),kst('2026-10-27T02:00:00')),true,`${label}: 평일 밤은 그대로`);
    assert.equal(late(kst('2026-12-17T22:40:40'),kst('2026-12-19T03:20:00')),true,`${label}: 목요일 밤~토요일 03:20, 아직 오지 않은 주말 쉬는 시간은 빼지 않음`);
  }
  const btc={stocks:{...stocks.stocks,'BTC-USD':{kind:'코인',close:1,stale:true}}};
  assert.equal(context.priceCollectionLate(kst('2026-10-24T06:41:00'),new Date(kst('2026-10-25T20:00:00')),btc),true,'비트코인을 받는데 주말 예약이 없으면 알린다');
  for(const [day,hint] of [['2026-12-18T12:00',false],['2026-12-19T12:00',true],['2026-12-20T12:00',true],['2026-12-21T12:00',false]]){ // 금·토·일·월
    assert.equal(context.priceCollectionWeekendHint(btc,new Date(kst(day))).includes('주말 비트코인 수집 예약'),hint,`비트코인 ${day}`);
    assert.equal(context.priceCollectionWeekendHint(stocks,new Date(kst(day))),'',`비트코인 없음 ${day}`);
  }
  for(const entry of [{error:'조회 실패'},{error:true},{}]) // 다시 추가한 비트코인의 첫 조회 실패: 종류 없이 키만 남은 항목도 비트코인 수집 중
    assert.equal(context.priceCollectionLate(kst('2026-10-24T06:41:00'),new Date(kst('2026-10-25T20:00:00')),{stocks:{...stocks.stocks,'BTC-USD':entry}}),true,JSON.stringify(entry));
});


test('정기 수집 지연: 수집기 휴장 목록(collectionSkips)의 NAS가 요청하지 않는 시간은 주말처럼 뺀다',()=>{
  const context=vm.createContext({});vm.runInContext(source,context);
  const stocks={'360750':{kind:'국내',close:1},SPY:{kind:'해외',close:1}};
  // 실제 휴장(수집기 목록과 같은 모양): 2026-12-25 금 국내·미국, 12-31 목 국내만, 2027-01-01 금 국내·미국, 01-18 월 미국만, 03-26 금(성금요일) 미국만.
  const collectionSkips={KR:['2026-12-25','2026-12-31','2027-01-01'],US:['2026-12-25','2027-01-01','2027-01-18','2027-03-26']};
  const kst=s=>new Date(s+'+09:00');
  const late=(run,now,skips=collectionSkips,extra={})=>context.priceCollectionLate(kst(run).toISOString(),kst(now),
    {stocks,...extra,scheduledCollectionAt:kst(run).toISOString(),...(skips==='none'?{}:{collectionSkips:skips})});
  const cases=[
    // [마지막 정기 완료, 지금, 휴장 목록이 있을 때, 없을 때, 설명]
    ['2026-12-25T06:40:40','2026-12-25T15:00',false,true,'성탄절 금요일 낮: 국내 예약 없음'],
    ['2026-12-25T06:40:40','2026-12-26T12:00',false,true,'토요일 05:40·06:40(뉴욕 금요일 휴장)은 보내지 않음'],
    ['2026-12-25T06:40:40','2026-12-28T10:15',false,true,'월요일 장중 판정 전'],
    ['2026-12-25T06:40:40','2026-12-28T10:41',true,true,'월요일 09:30·10:00이 빠지면 지연'],
    ['2026-12-31T06:40:40','2026-12-31T22:00',false,true,'국내만 휴장: 22:50 미국 장중 예약 전'],
    ['2026-12-31T06:40:40','2027-01-01T06:30',true,true,'국내만 휴장: 그날 밤 미국 장중 예약이 모두 빠지면 지연(22:50부터 7시간 40분)'],
    ['2026-12-30T23:50:40','2026-12-31T06:39',false,false,'국내 휴장 전 미국 밤 예약 누락은 평소 밤 기준'],
    ['2026-12-30T23:50:40','2026-12-31T12:00',true,true,'국내 휴장일: 쉬는 시간 전 미국 밤·05:40·06:40 예약이 모두 빠지면 지연'],
    ['2027-01-01T06:40:40','2027-01-04T10:15',false,true,'새해 금요일부터 월요일까지'],
    ['2027-01-18T16:40:40','2027-01-19T09:00',false,true,'미국만 휴장: 국내 마감 후부터 다음 날 09:30 전'],
    ['2027-01-18T16:40:40','2027-01-19T10:25',false,true,'미국만 휴장: 다음 날 09:30부터 55분(장중 70분 기준)'],
    ['2027-01-18T16:40:40','2027-01-19T10:41',true,true,'미국만 휴장: 다음 날 09:30·10:00이 빠지면 지연'],
    ['2027-01-18T15:00:40','2027-01-18T17:10',false,false,'미국만 휴장: 15:15·16:40이 빠져도 30분 유예'],
    ['2027-01-18T15:00:40','2027-01-18T17:11',true,false,'미국만 휴장: 쉬는 시간 직전 15:15·16:40이 모두 빠지면 지연'],
    ['2027-01-18T15:15:40','2027-01-18T23:00',false,true,'미국만 휴장: 16:40 하나만 빠짐'],
    ['2026-12-31T05:00:40','2026-12-31T07:11',true,false,'국내만 휴장: 쉬는 시간 직전 05:40·06:40이 모두 빠지면 지연'],
    ['2026-12-31T05:40:40','2026-12-31T20:00',false,true,'국내만 휴장: 06:40 하나만 빠짐'],
    ['2027-03-26T16:40:40','2027-03-27T12:00',false,true,'성금요일: 저녁·미국 장중·토요일 마감 후 예약 없음'],
    ['2027-03-26T16:40:40','2027-03-29T10:15',false,true,'성금요일 뒤 주말까지 이어서 뺌'],
    ['2027-03-26T15:00:40','2027-03-27T12:00',true,true,'성금요일: 쉬는 시간 직전 15:15·16:40이 모두 빠지면 지연'],
    ['2027-03-26T15:15:40','2027-03-29T10:15',false,true,'성금요일: 16:40 하나만 빠지고 주말까지'],
    ['2026-12-17T22:40:40','2026-12-19T03:20',true,true,'휴장이 아닌 주(목요일 밤~토요일 새벽)는 그대로'],
  ];
  for(const [run,now,withSkips,without,label] of cases){
    assert.equal(late(run,now),withSkips,label);
    assert.equal(late(run,now,'none'),without,'목록 없음: '+label);
  }
  for(const bad of [null,'2026-12-25',[],{KR:collectionSkips.KR},{KR:collectionSkips.KR,US:collectionSkips.US,X:[]},
    {KR:['2026-12-32'],US:[]},{KR:[],US:['2026-02-30']},{KR:['2026-12-25T00:00'],US:[]},{KR:[20261225],US:[]},{KR:Array(49).fill('2026-12-25'),US:[]}]){
    assert.equal(context.priceCollectionSkips(bad),null,JSON.stringify(bad));
    assert.equal(late('2026-12-25T06:40:40','2026-12-25T15:00',bad),true,'틀린 목록은 쓰지 않음: '+JSON.stringify(bad));
  }
  assert.deepEqual(JSON.parse(JSON.stringify(context.priceCollectionSkips(collectionSkips))),collectionSkips);
  assert.equal(late('2026-12-25T06:40:40','2026-12-26T12:00',collectionSkips,{stocks:{...stocks,'BTC-USD':{kind:'코인',close:1}}}),true,'비트코인을 받는 동안에는 빼지 않음');
});

test('정기 수집 완료 시각: 휴장에 시세 파일이 그대로여도 실제 예약을 마쳤다면 지연이 아니다',()=>{
  const context=vm.createContext({});vm.runInContext(source,context);
  const stocks={'360750':{kind:'국내',close:1},SPY:{kind:'해외',close:1}};
  const kst=s=>new Date(s+'+09:00'), late=(old,run,now,extra={})=>
    context.priceCollectionLate(kst(old).toISOString(),kst(now),{stocks,scheduledCollectionAt:kst(run).toISOString(),...extra});
  for(const [old,run,days] of [
    ['2026-12-25T06:40:40','2026-12-26T06:40:40',['2026-12-26T12:00','2026-12-27T20:00']],
    ['2027-01-01T06:40:40','2027-01-02T06:40:40',['2027-01-02T12:00']],
    ['2027-03-26T16:40:40','2027-03-27T06:40:40',['2027-03-27T12:00','2027-03-28T20:00']],
    ['2027-01-18T16:40:40','2027-01-19T01:00:40',['2027-01-19T02:00']],
  ])for(const now of days)assert.equal(late(old,run,now),false,now);
  for(const now of ['2026-12-19T12:00','2026-12-20T20:00']){
    assert.equal(late('2026-12-18T23:50:26','2026-12-18T23:50:26',now),true,'정상 금요일 새벽 예약 누락');
    assert.equal(late('2026-12-18T23:50:26','2026-12-19T05:40:40',now),false,'06:40 하나만 누락');
  }
  assert.equal(late('2026-12-19T05:40:00','2026-12-19T05:40:00','2026-12-19T08:00'),false,'토요일 05:40 예약을 마쳤으면 06:40 하나만 누락');
  assert.equal(late('2026-12-19T05:39:59.999','2026-12-19T05:39:59.999','2026-12-19T08:00'),true,'05:40 직전 완료는 05:40·06:40 둘 다 누락');
  assert.equal(late('2026-12-22T06:40:40','2026-12-22T20:00:00','2026-12-22T20:00'),false,'완료 시각이 지금과 같으면 완료 시각 기준');
  assert.equal(context.priceCollectionLate(kst('2026-12-22T06:40:40').toISOString(),new Date('2026-12-22T11:00:00.000Z'),{stocks,scheduledCollectionAt:'2026-12-22T11:00:00.001Z'}),true,'1밀리초라도 미래인 완료 시각은 시세 시각 기준');
  assert.equal(late('2026-12-18T23:50:26','2026-12-18T23:50:26','2026-12-19T07:10:00'),false,'마감 예약 유예 30분');
  assert.equal(late('2026-12-18T23:50:26','2026-12-18T23:50:26','2026-12-19T07:11:00'),true,'유예 종료');
  assert.equal(late('2026-12-25T06:40:40','2026-12-26T06:40:40','2026-12-28T10:41'),true,'월요일 09:30·10:00 둘 다 누락');
  assert.equal(late('2026-12-25T06:40:40','2026-12-28T09:30:10','2026-12-28T10:41'),true,'09:30 이후 70분 초과');
  assert.equal(late('2026-12-25T06:40:40','2026-12-28T10:00:10','2026-12-28T10:41'),false,'월요일 완료 뒤 경고 해제');
  for(const bad of [null,42,'2026-02-30T06:00:00Z','2026-12-31T06:00:00Z','2026-12-26']){
    assert.equal(late('2026-12-18T23:50:26','2026-12-19T06:40:40','2026-12-20T20:00',{scheduledCollectionAt:bad}),true,'잘못된/미래 시각은 이전 방식');
  }
  assert.equal(context.priceCollectionLate(kst('2026-12-18T23:50:26').toISOString(),kst('2026-12-20T20:00'),{stocks,scheduledCollectionAt:'2026-12-19T24:00:00Z'}),true,'24:00처럼 다른 날로 넘어가는 표기는 완료 시각으로 쓰지 않음');
  for(const bad of ['2026-02-30T10:00:00Z','2027-02-29T10:00:00+00:00','2026-12-19T24:00:00Z','2026-12-19T23:60:00Z','2026-12-19T06:40:40+09:00','2026-12-19 06:40:40Z'])
    assert.equal(context.priceScheduleStamp(bad),null,`없는 날짜·형식 오류: ${bad}`);
  for(const ok of ['2026-12-19T06:40:40Z','2026-12-19T06:40:40+00:00','2026-12-19T06:40:40.123Z','2024-02-29T06:40:40Z'])
    assert.equal(context.priceScheduleStamp(ok),ok,`정상 UTC 시각: ${ok}`);
  for(const btc of [{kind:'코인',close:1},{error:true}]){
    assert.equal(late('2026-12-19T06:40:40','2026-12-20T19:40:40','2026-12-20T20:00',{stocks:{...stocks,'BTC-USD':btc}}),true,'비트코인 전용 예약은 기존 시세 파일 기준');
  }
});

test('휴장 날짜·UTC 판단 시각은 수집기 계약과 일치하고 잘못된 구간을 부분 채택하지 않는다',()=>{
  const now=Date.parse('2027-01-02T00:00:00Z'),context=vm.createContext({});
  vm.runInContext(source,context);
  const validate=context.priceCollectionSkips;
  for(const good of [{KR:[],US:[]},{KR:['0001-01-01','2024-02-29','9999-12-31'],US:Array(48).fill('2026-12-25')}])
    assert.deepEqual(JSON.parse(JSON.stringify(validate(good))),good);
  for(const bad of [{KR:['2026-12-25','2026-02-30'],US:[]},{KR:['0000-01-01'],US:[]},
    {KR:['２０２６-12-25'],US:[]},{KR:['2025-02-29'],US:[]},{KR:[20261225],US:[]},{KR:[],US:[],XX:[]},{KR:[],US:Array(49).fill('2026-12-25')}])
    assert.equal(validate(bad),null,JSON.stringify(bad));
  const stamp=v=>context.priceCollectionDecisionStamp(v,now);
  for(const good of ['2026-12-25T06:40:00.001Z','2027-01-02T00:00:00.000+00:00','0001-01-01T00:00:00.000Z'])
    assert.equal(stamp(good),good);
  for(const bad of [null,undefined,'',20261225,'0000-01-01T00:00:00.000Z','2026-02-30T00:00:00.000Z','2026-12-25T24:00:00.000Z',
    '2027-01-02T00:00:00.001Z','2027-01-02T09:00:00.000+09:00','2027-01-02T00:00:00Z','2027-01-02T00:00:00.000Z\n'])
    assert.equal(stamp(bad),null,String(bad));
});

test('같은 휴장 판단 시각이 충돌하면 철회를 우선하고 확인 순서도 같으면 수집 지연을 가리지 않는다',()=>{
  const context=vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/futures-holdings.js'),'utf8')+'\n'+source,context);
  const holiday=(skips,poll)=>({collectionSkips:skips,collectionSkipsAt:'2020-01-01T09:30:00.000+00:00',futuresRead:poll,futuresPoll:poll});
  const a={KR:['2020-01-01'],US:[]},b={KR:[],US:['2020-01-01']},empty={KR:[],US:[]};
  const select=(p,read,previous)=>JSON.parse(JSON.stringify(context.priceCollectionForCache(p,read,true,previous))).collectionSkips;
  assert.deepEqual(select(holiday(a,5),5,[holiday(empty,4)]),empty,'순서가 늦어도 같은 시각의 철회 우선');
  assert.deepEqual(select(holiday(a,5),5,[holiday(b,6)]),b,'확인한 최신 파일의 구체적인 순서');
  assert.equal(select(holiday(a,5),5,[holiday(b,5)]),null,'같은 확인 순서도 모순될 때 추정 안 함');
});

test('휴장 2차: 304 순서는 원래 판단의 순서가 아니며 수동 투영은 폐기 경계가 아니다',()=>{
  const context=vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/futures-holdings.js'),'utf8')+'\n'+source,context);
  const dated='2020-01-01T09:30:00.000Z';
  const a={KR:['2020-01-01'],US:[]},b={KR:[],US:['2020-01-01']};
  const one={collectionSkips:a,collectionSkipsAt:dated,futuresRead:5,futuresPoll:90},two={collectionSkips:b,collectionSkipsAt:dated,futuresRead:6,futuresPoll:6};
  const pick=(...sources)=>JSON.parse(JSON.stringify(context.priceHolidayReconcile(sources)));
  assert.deepEqual(pick(one,two).collectionSkips,b);
  const projected={collectionSkips:a,collectionSkipsAt:null,collectionSkipsRead:7,collectionSkipsUnconfirmed:true,futuresRead:8,futuresPoll:8};
  assert.deepEqual(pick(two,projected).collectionSkips,b);
  assert.deepEqual(pick(two,{...projected,collectionSkipsUnconfirmed:false,collectionSkipsReset:7}).collectionSkips,a);
});
