const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=name=>fs.readFileSync(path.join(__dirname,'..','js',name),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));
const event=(id='event-1',extra={})=>({eventId:id,ticker:'TEST',ruleId:'trade:buy:one:round',line:'분할매수 25선 2차',name:'예제 ETF',price:101.2345,ma:100.1234,currency:'USD',condition:'up',trigger:'reach',observedAt:'2026-10-14T01:02:03Z',occurredAt:'2026-10-14T01:02:10Z',body:'분할매수 25선 2차 기준가 이상 도달',...extra});

test('가격·MA 없는 분할 반영 요청도 기존 내역으로 보존하고 32자 종목 코드를 자르지 않는다',()=>{
  const ticker='T'.repeat(32),raw={eventId:'a'.repeat(64),ticker,line:'1→3 액면분할 감지',name:'가상 ETF',body:'플래너에서 기록을 반영하면 매매 알림이 다시 켜집니다',observedAt:'2026-11-05T12:00:00Z',ruleId:`split-action:${ticker}:2026-11-05:1:3`};
  const store=load().ctx.store,record=store.record(raw);assert.equal(record.ticker,ticker);assert.equal(record.body,raw.body);assert.equal(record.ruleId,raw.ruleId);assert.equal(Object.hasOwn(record,'price'),false);assert.equal(Object.hasOwn(record,'ma'),false);
  assert.equal(store.merge({items:[record]}).items[0].ticker,ticker);
});
function load(initial={}){
  let saves=0;const storage=new Map(),nodes=new Map();
  const ctx=vm.createContext({state:plain(initial),Intl,Date,Set,Map,JSON,URLSearchParams,
    STORAGE_KEY:'test-state',save:()=>{saves++;storage.set('test-state',JSON.stringify(ctx.state));},
    localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},
    $:name=>{if(!nodes.has(name))nodes.set(name,{classList:{toggle(){}},setAttribute(){}});return nodes.get(name);},$$:()=>[],
    esc:value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]))});
  vm.runInContext(source('alert-history-store.js')+'\n;\n'+source('alert-history.js')+'\n;globalThis.store=alertHistoryStore',ctx);
  return {ctx,nodes,storage,saves:()=>saves};
}
test('화면·빈 수신함 조회는 옛 기록에 알림내역이나 과거 알림을 만들지 않는다',()=>{
  const h=load({plans:[],alerts:{rules:[]}}),before=JSON.stringify(h.ctx.state);
  h.ctx.renderAlertHistory();assert.equal(h.ctx.acceptAlertHistory([]),false);
  assert.equal(JSON.stringify(h.ctx.state),before);assert.equal(h.saves(),0);
  assert.match(h.nodes.get('alertHistoryList').innerHTML,/기능 적용 이후/);
});
test('당시 조건·소수 가격·기준값·발생 시각을 저장하고 최신순으로 표시한다',()=>{
  const h=load({plans:[{id:'original',ticker:'OTHER'}]});
  h.ctx.acceptAlertHistory([event('later',{occurredAt:'2026-10-14T01:03:00+00:00'}),event('earlier')]);
  const items=plain(h.ctx.state.alertHistory.items);assert.deepEqual(items.map(item=>item.id),['later','earlier']);
  assert.equal(items[1].occurredAt,'2026-10-14T01:02:10.000Z');assert.equal(items[1].observedAt,'2026-10-14T01:02:03.000Z');
  assert.equal(items[1].price,101.2345);assert.equal(items[1].ma,100.1234);assert.equal(items[1].name,'예제 ETF');
  assert.match(h.ctx.alertHistoryCondition(items[1]).text,/ · \$100\.1234 이상에 도달/);
  assert.deepEqual(plain(h.ctx.state.plans),[{id:'original',ticker:'OTHER'}]);
  const reopened=load(JSON.parse(h.storage.get('test-state')));assert.deepEqual(plain(reopened.ctx.state.alertHistory),plain(h.ctx.state.alertHistory));
});
test('발송 재시도·다른 기기 수신은 중복 저장하지 않고 바뀐 현재 기준으로 과거 가격을 덮어쓰지 않는다',()=>{
  const h=load();h.ctx.acceptAlertHistory([event()]);const saved=h.saves();
  assert.equal(h.ctx.acceptAlertHistory([event()]),false);assert.equal(h.saves(),saved);
  h.ctx.acceptAlertHistory([event('event-1',{price:999,ma:888,name:'나중 이름'})]);
  assert.equal(h.ctx.state.alertHistory.items.length,1);assert.equal(h.ctx.state.alertHistory.items[0].price,101.2345);assert.equal(h.ctx.state.alertHistory.items[0].name,'예제 ETF');
  h.ctx.acceptAlertHistory([event('event-2')]);assert.equal(h.ctx.state.alertHistory.items.length,2);
});
test('읽음·개별/전체 삭제는 재수신·기기 병합·백업 왕복 뒤에도 유지된다',()=>{
  const h=load();h.ctx.acceptAlertHistory([event('one'),event('two')]);h.ctx.markAlertHistoryRead('one');
  assert.ok(h.ctx.state.alertHistory.items.find(item=>item.id==='one').readAt);
  const other=h.ctx.store.merge({items:[event('one'),event('two')]},h.ctx.state.alertHistory);
  assert.ok(other.items.find(item=>item.id==='one').readAt);
  h.ctx.removeAlertHistory('one');h.ctx.acceptAlertHistory([event('one')]);
  assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(item=>item.id)),['two']);
  const allDeleted=h.ctx.store.merge(h.ctx.state.alertHistory,{deletedIds:['two']});
  const restored=h.ctx.store.merge(JSON.parse(JSON.stringify(allDeleted)),{items:[event('one'),event('two')]});
  assert.equal(restored.items.length,0);assert.deepEqual(plain(restored.deletedIds),['one','two']);
});
test('상세 조건은 이상·이하·미만·허용범위·상하 통과를 구분한다',()=>{
  const h=load();
  for(const [condition,text] of [['up','이상에 도달'],['down','이하에 도달'],['below','미만으로 이탈']])assert.match(h.ctx.alertHistoryCondition(h.ctx.store.record(event('one',{condition}))).text,new RegExp(text));
  const grouped=h.ctx.store.record(event('group',{currency:'KRW',ma:98610.9,body:'분할매수 · 2개 회차 · 현재 98,650원'}));
  assert.match(h.ctx.alertHistoryCondition(grouped).text,/ · 98,610원 이상에 도달 · 2개 회차$/);
  const near=h.ctx.store.record(event('near',{condition:undefined,trigger:'near',tolerancePct:.5}));assert.match(h.ctx.alertHistoryCondition(near).text,/±0.5% 범위에 진입/);
  const cross=h.ctx.store.record(event('cross',{condition:undefined,trigger:'cross',direction:'down'}));assert.match(h.ctx.alertHistoryCondition(cross).text,/기준선 \$100\.1234을 위에서 아래로 통과/);
  const cut=h.ctx.store.record(event('cut',{line:'재매수 신저점 이탈',condition:'below'}));assert.equal(cut.type,'손절');
});
test('임의 발생시간·허위 과거·토큰·구독·HTML을 저장하거나 실행하지 않는다',()=>{
  const h=load();assert.equal(h.ctx.store.record(event('bad',{occurredAt:undefined,observedAt:undefined})),null);
  assert.equal(h.ctx.store.record(event('bad',{ticker:'https://outside.test'})),null);
  const item=h.ctx.store.record(event('safe',{token:'secret',subscription:{endpoint:'secret'},name:'<img onerror="x">',price:true,ma:Infinity}));
  assert.equal(item.price,undefined);assert.equal(item.ma,undefined);assert.doesNotMatch(JSON.stringify(item),/secret|subscription|token/);
  assert.doesNotMatch(h.ctx.alertHistoryCard(item),/<img/);assert.match(h.ctx.alertHistoryCard(item),/&lt;img/);
});
test('알림내역만 병합하면 거래 차이는 그대로 남고 서로 다른 기기의 새 알림·읽음·삭제는 합쳐진다',()=>{
  const a=load();a.ctx.acceptAlertHistory([event('one')]);a.ctx.markAlertHistoryRead('one');
  const b=load();b.ctx.acceptAlertHistory([event('two'),event('deleted')]);b.ctx.removeAlertHistory('deleted');
  const local=JSON.stringify({plans:[{id:'local'}],alertHistory:a.ctx.state.alertHistory}),remote=JSON.stringify({plans:[{id:'remote'}],alertHistory:b.ctx.state.alertHistory});
  const out=a.ctx.alignAlertHistorySnapshots(local,remote,JSON.stringify({plans:[]}));
  const l=JSON.parse(out.local),r=JSON.parse(out.remote),base=JSON.parse(out.base);
  assert.deepEqual(l.plans,[{id:'local'}]);assert.deepEqual(r.plans,[{id:'remote'}]);assert.deepEqual(l.alertHistory,r.alertHistory);assert.deepEqual(l.alertHistory,base.alertHistory);
  assert.deepEqual(l.alertHistory.items.map(item=>item.id).sort(),['one','two']);assert.ok(l.alertHistory.items.find(item=>item.id==='one').readAt);
});
test('앱이 닫혔을 때 누른 알림은 뒤늦게 복원된 내역도 읽음으로 표시한다',()=>{
  const h=load();h.ctx.noteAlertHistoryRead('later');h.ctx.acceptAlertHistory([event('later')]);assert.ok(h.ctx.state.alertHistory.items[0].readAt);
});
// 미완료 매매 재알림(수집 저장소 trade_reminders.py): 같은 회차의 후속 알림은 alertKey=최초 알림 ID로 한 항목에 합친다.
const FIRST='a'.repeat(64),OTHER='b'.repeat(64);
const followUp=(id,count,occurredAt,extra={})=>event(id,{alertKey:FIRST,reminderCount:count,firstOccurredAt:'2026-10-14T01:02:10Z',occurredAt,price:99,tradeReminder:true,...extra});
test('묶음의 재알림 회차가 바뀌면 최근 회차·가격을 표시하고 첫 알림 기록은 보존한다',()=>{
  const h=load(),first=event(FIRST,{ruleId:'trade:buy:one:25주선:0',line:'분할매수 25주선 1차'});
  h.ctx.acceptAlertHistory([first]);
  const original=plain(h.ctx.state.alertHistory.items[0]);
  h.ctx.acceptAlertHistory([followUp('r'.repeat(64),10,'2026-10-16T00:45:00Z',{
    ruleId:'trade:buy:two:150일선:0',line:'분할매수 150일선 1차',price:110,ma:105
  })]);
  const item=plain(h.ctx.state.alertHistory.items[0]);
  assert.equal(item.latestAlert?.ruleId,'trade:buy:two:150일선:0');
  assert.deepEqual([item.line,item.ruleId,item.price,item.ma],[original.line,original.ruleId,original.price,original.ma]);
  const card=h.ctx.alertHistoryCard(item),main=card.slice(0,card.indexOf('<details'));
  assert.match(main,/최근 재알림 · 분할매수 150일선 1차/);assert.doesNotMatch(main,/25주선/);
  assert.match(card,/<details[^>]*>[\s\S]*처음 기록된 알림[\s\S]*25주선 1차/);
  assert.match(main,/알림가 <strong>\$110<\/strong>/);assert.match(main,/기준값 대비 \+4\.76%/);
  const firstView=card.slice(card.indexOf('<details'));
  assert.match(firstView,/알림가 <strong>\$101\.2345<\/strong>/);assert.match(firstView,/기준값 대비 \+1\.11%/);
  assert.doesNotMatch(card,/재알림 당시 가격|당시 가격|마지막 발송/);
  const reopened=load(JSON.parse(h.storage.get('test-state')));
  assert.deepEqual(plain(reopened.ctx.state.alertHistory),plain(h.ctx.state.alertHistory));
});

test('최근 재알림은 지연 수신·기기 병합 순서와 무관하며 횟수가 같아도 최신 발송을 고른다',()=>{
  const h=load(),first=h.ctx.store.record(event(FIRST));
  const old=h.ctx.store.received(followUp('r'.repeat(64),100000,'2026-10-15T00:45:00Z'));
  const last=h.ctx.store.received(followUp('s'.repeat(64),100000,'2026-10-16T00:45:00Z',{
    ruleId:'trade:buy:two:150일선:0',line:'분할매수 150일선 1차',price:110,ma:105
  }));
  const oldHistory=h.ctx.store.merge({items:[first,old]}),lastHistory=h.ctx.store.merge({items:[first,last]});
  const inputs=plain([oldHistory,lastHistory]),a=plain(h.ctx.store.merge(oldHistory,lastHistory)),b=plain(h.ctx.store.merge(lastHistory,oldHistory));
  assert.deepEqual(a,b);assert.equal(a.items[0].latestAlert.id,last.id);
  assert.equal(a.items[0].latestAlert.price,110);assert.equal(a.items[0].price,first.price);
  assert.deepEqual(plain(h.ctx.store.merge(a,oldHistory)),a);
  assert.deepEqual(plain([oldHistory,lastHistory]),inputs,'입력 기록을 바꾸지 않는다');
});

test('최근 회차 이동도 묶음 항목을 읽음 처리하고 최근 실제 계좌·회차로 이동한다',()=>{
  const h=load(),button={dataset:{openHistory:FIRST}};let routed;
  h.ctx.acceptAlertHistory([event(FIRST),followUp('s'.repeat(64),2,'2026-10-16T00:45:00Z',{
    ruleId:'trade:buy:two:150일선:0',line:'분할매수 150일선 1차'
  })]);
  h.ctx.$$=selector=>selector==='[data-open-history]'?[button]:[];
  h.ctx.pushAlertTarget=value=>{routed=plain(value);return value;};h.ctx.pushAlertDestination=()=>true;
  h.ctx.pushAlertHash=()=>'#latest';h.ctx.history={replaceState(){}};h.ctx.openPlannerLocation=()=>{};
  h.ctx.$('alertHistoryDialog').close=()=>{};
  h.ctx.renderAlertHistory();button.onclick();
  assert.deepEqual([routed.ruleId,routed.line,routed.eventId],['trade:buy:two:150일선:0','분할매수 150일선 1차',FIRST]);
  assert.equal(unreadOf(h)(h.ctx.state.alertHistory.items[0]),false);
});

test('최근 스냅샷보다 마지막 발송이 새로우면 본문·이동은 기존 표시로 돌아가고 저장 값은 유지한다',()=>{
  const h=load(),button={dataset:{openHistory:FIRST}};let routed;
  h.ctx.acceptAlertHistory([event(FIRST),followUp('s'.repeat(64),2,'2026-10-16T00:45:00Z',{
    ruleId:'trade:buy:two:150일선:0',line:'분할매수 150일선 1차'
  })]);
  const item=h.ctx.state.alertHistory.items[0];item.lastSentAt='2026-10-17T00:45:00.000Z';
  const before=plain(item),card=h.ctx.alertHistoryCard(item);
  assert.doesNotMatch(card,/최근 재알림|150일선/);assert.match(card,/분할매수 25선 2차/);
  h.ctx.$$=selector=>selector==='[data-open-history]'?[button]:[];
  h.ctx.pushAlertTarget=value=>{routed=plain(value);return value;};h.ctx.pushAlertDestination=()=>true;
  h.ctx.pushAlertHash=()=>'#original';h.ctx.history={replaceState(){}};h.ctx.openPlannerLocation=()=>{};
  h.ctx.$('alertHistoryDialog').close=()=>{};h.ctx.renderAlertHistory();button.onclick();
  assert.equal(routed.ruleId,before.ruleId);assert.deepEqual(plain(item.latestAlert),before.latestAlert);
  assert.equal(item.lastSentAt,before.lastSentAt);
});

test('옛 알림 조회·병합은 최근 스냅샷을 만들지 않고 잘못된 스냅샷은 제거한다',()=>{
  const h=load(),legacy=h.ctx.store.record(followUp('r'.repeat(64),1,'2026-10-15T00:45:00Z'));
  const before=plain(legacy);
  assert.equal(Object.hasOwn(h.ctx.store.merge({items:[legacy]}).items[0],'latestAlert'),false);
  assert.deepEqual(plain(legacy),before);
  const child=event('s'.repeat(64),{occurredAt:'2026-10-15T00:45:00Z'});
  for(const extra of [{ticker:'OTHER'},{ruleId:'trade:plan:one:0'},{occurredAt:'2026-10-16T00:45:00Z'},{occurredAt:'invalid'}]){
    assert.equal(h.ctx.store.record({...legacy,latestAlert:{...child,...extra}}).latestAlert,undefined);
  }
  const cleaned=h.ctx.store.record({...legacy,latestAlert:{...child,latestAlert:child,token:'ignored',readAt:'2026-10-15T01:00:00Z'}});
  for(const key of ['latestAlert','token','readAt'])assert.equal(Object.hasOwn(cleaned.latestAlert,key),false);
  h.ctx.acceptAlertHistory([event(FIRST),followUp('t'.repeat(64),2,'2026-10-16T00:45:00Z',{
    name:'<img onerror="bad">',line:'분할매수 <svg onload="bad">'
  })]);
  const card=h.ctx.alertHistoryCard(h.ctx.state.alertHistory.items[0]);
  assert.doesNotMatch(card,/<img|<svg/);assert.match(card,/&lt;img/);assert.match(card,/&lt;svg/);
});

test('같은 매매 회차 알림이 세 번 와도 항목 하나에 재알림 횟수·마지막 발송 시각만 더하고 읽음·당시 가격을 유지한다',()=>{
  const h=load();h.ctx.acceptAlertHistory([event(FIRST)]);h.ctx.markAlertHistoryRead(FIRST);
  const readAt=h.ctx.state.alertHistory.items[0].readAt;
  h.ctx.acceptAlertHistory([followUp('r'.repeat(64),1,'2026-10-15T00:45:00Z')]);
  h.ctx.acceptAlertHistory([followUp('s'.repeat(64),2,'2026-10-16T00:45:00Z'),followUp('r'.repeat(64),1,'2026-10-15T00:45:00Z')]);
  const items=plain(h.ctx.state.alertHistory.items);assert.equal(items.length,1);
  assert.deepEqual([items[0].id,items[0].reminderCount,items[0].lastSentAt,items[0].readAt,items[0].price],[FIRST,2,'2026-10-16T00:45:00.000Z',readAt,101.2345]);
  assert.equal(items[0].occurredAt,'2026-10-14T01:02:10.000Z');
  for(const field of ['alertKey','tradeReminder','firstOccurredAt'])assert.equal(items[0][field],undefined);
  assert.deepEqual(plain(h.ctx.state.alertHistory.deletedIds),[]);
  const card=h.ctx.alertHistoryCard(items[0]);
  assert.match(card,/재알림 2회/);assert.match(card,/최근 발송/);assert.match(card,/data-open-history="a{64}"/);
  const reopened=load(JSON.parse(h.storage.get('test-state')));assert.deepEqual(plain(reopened.ctx.state.alertHistory),plain(h.ctx.state.alertHistory));
});
test('여러 기기·수신함·발송 이력의 재알림은 순서와 중복에 관계없이 같은 한 항목이 된다',()=>{
  const first=event(FIRST),one=followUp('r'.repeat(64),1,'2026-10-15T00:45:00Z'),two=followUp('s'.repeat(64),2,'2026-10-16T05:10:00Z');
  const h=load(),results=[[{items:[first,one]},{items:[two]}],[{items:[two]},{items:[one,first]}],[{items:[two,two,first,one,one]}]].map(groups=>plain(h.ctx.store.merge(...groups)));
  assert.deepEqual(results[0],results[1]);assert.deepEqual(results[0],results[2]);
  assert.deepEqual(results[0].items.map(item=>[item.id,item.reminderCount]),[[FIRST,2]]);
  const again=plain(h.ctx.store.merge(results[0],{items:[one]}));assert.deepEqual(again,results[0]);
  const deleted=plain(h.ctx.store.merge(results[0],{deletedIds:h.ctx.store.removal(results[0].items[0])},{items:[one,two]}));
  assert.deepEqual(deleted.items,[]);assert.deepEqual(deleted.deletedIds,[FIRST,`${FIRST}:2`]);
});
test('회차 항목을 지운 뒤 온 재알림은 새 항목으로 보이고, 지울 때까지 받은 재알림은 다시 나타나지 않는다',()=>{
  const h=load(),isUnread=unreadOf(h),one=followUp('r'.repeat(64),1,'2026-10-15T00:45:00Z'),SECOND='s'.repeat(64),THIRD='t'.repeat(64);
  h.ctx.acceptAlertHistory([event(FIRST),one]);assert.equal(h.ctx.removeAlertHistory(FIRST),true);
  const deletedHistory=plain(h.ctx.state.alertHistory);assert.deepEqual(deletedHistory.items,[]);assert.deepEqual(deletedHistory.deletedIds,[FIRST,`${FIRST}:1`]);assert.deepEqual(Object.keys(deletedHistory.deletedAt).sort(),[FIRST,`${FIRST}:1`]);for(const value of Object.values(deletedHistory.deletedAt)){assert.equal(typeof value,'string');assert.match(value,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/);assert.ok(Number.isFinite(Date.parse(value)));}
  h.ctx.acceptAlertHistory([one]);assert.deepEqual(plain(h.ctx.state.alertHistory.items),[],'다른 기기 수신함·발송 이력의 지운 재알림');
  const two=followUp(SECOND,2,'2099-01-01T00:45:00Z',{price:98,receivedAt:'2099-01-01T00:45:05Z'});
  h.ctx.acceptAlertHistory([two]);
  let items=plain(h.ctx.state.alertHistory.items);assert.equal(items.length,1);
  assert.deepEqual([items[0].id,items[0].alertKey,items[0].reminderCount,items[0].occurredAt,items[0].lastSentAt,items[0].price],[SECOND,FIRST,2,'2099-01-01T00:45:00.000Z','2099-01-01T00:45:00.000Z',98]);
  assert.equal(isUnread(h.ctx.state.alertHistory.items[0]),true);
  const card=h.ctx.alertHistoryCard(items[0]);
  assert.match(card,/data-open-history="s{64}"/);assert.match(card,/재알림 2회/);assert.match(card,new RegExp(`최초 알림 ${h.ctx.alertHistoryTime('2026-10-14T01:02:10Z')}`));
  h.ctx.noteAlertHistoryRead(FIRST); // 재알림 푸시는 최초 알림 ID로 연다.
  assert.equal(isUnread(h.ctx.state.alertHistory.items[0]),false);
  assert.deepEqual(plain(h.ctx.store.merge(h.ctx.state.alertHistory)),plain(h.ctx.state.alertHistory),'다시 합쳐도 같은 항목');
  const reopened=load(JSON.parse(h.storage.get('test-state')));assert.deepEqual(plain(reopened.ctx.state.alertHistory),plain(h.ctx.state.alertHistory));
  const three=followUp(THIRD,3,'2099-01-02T00:45:00Z');h.ctx.acceptAlertHistory([three,two]);
  items=plain(h.ctx.state.alertHistory.items);
  assert.deepEqual(items.map(item=>[item.id,item.reminderCount,item.lastSentAt,item.price]),[[SECOND,3,'2099-01-02T00:45:00.000Z',98]]);
  assert.equal(isUnread(h.ctx.state.alertHistory.items[0]),true,'읽은 뒤 온 재알림');
  const raw=[{deletedIds:[FIRST,`${FIRST}:1`]},{items:[one]},{items:[three]},{items:[two]}];
  assert.deepEqual(plain(h.ctx.store.merge(...raw)),plain(h.ctx.store.merge(...raw.reverse())),'기기·순서와 관계없이 같은 항목');
  assert.equal(h.ctx.removeAlertHistory(SECOND),true);
  assert.deepEqual(plain(h.ctx.state.alertHistory.deletedIds),[FIRST,`${FIRST}:1`,`${FIRST}:3`,SECOND]);
  h.ctx.acceptAlertHistory([two,three]);assert.deepEqual(plain(h.ctx.state.alertHistory.items),[]);
  h.ctx.acceptAlertHistory([followUp('u'.repeat(64),4,'2099-01-03T00:45:00Z')]);
  assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(item=>[item.id,item.reminderCount])),[['u'.repeat(64),4]]);
  // 표시 없이 지운 옛 삭제 ID는 0회까지 덮는다. 지금 기기에 남은 기록처럼 최초 항목만 지운 회차도 새 재알림을 보인다.
  const legacy=plain(h.ctx.store.merge({deletedIds:[FIRST]},{items:[followUp(THIRD,3,'2026-10-17T00:45:00Z')]}));
  assert.deepEqual(legacy.items.map(item=>[item.id,item.reminderCount]),[[THIRD,3]]);assert.deepEqual(legacy.deletedIds,[FIRST]);
  assert.deepEqual(plain(h.ctx.store.removal(h.ctx.store.record(event('plain')))),['plain']);
});
test('최초 알림이 없는 기기는 재알림으로 한 항목을 만들고 서로 다른 회차·매수매도는 따로 둔다',()=>{
  const h=load();
  h.ctx.acceptAlertHistory([followUp('r'.repeat(64),1,'2026-10-15T00:45:00Z'),event(OTHER,{ruleId:'trade:buy:one:round:2',line:'분할매수 25선 3차'}),
    event('c'.repeat(64),{ruleId:'trade:plan:demo:0',line:'분할매도 첫 매도',condition:'down'}),
    followUp('u'.repeat(64),1,'2026-10-15T01:00:00Z',{alertKey:OTHER,ruleId:'trade:buy:one:round:2',line:'분할매수 25선 3차'})]);
  const items=plain(h.ctx.state.alertHistory.items);
  assert.deepEqual(items.map(item=>[item.id,item.reminderCount||0]).sort(),[[FIRST,1],[OTHER,1],['c'.repeat(64),0]]);
  const placeholder=items.find(item=>item.id===FIRST);assert.equal(placeholder.occurredAt,'2026-10-14T01:02:10.000Z');assert.equal(placeholder.readAt,undefined);
  h.ctx.acceptAlertHistory([event(FIRST)]);assert.equal(h.ctx.state.alertHistory.items.filter(item=>item.id===FIRST).length,1);
});
test('예전 수신함이 alertKey 없이 저장한 재알림은 합치고 다시 나타나지 않는다',()=>{
  const h=load(),reminder='r'.repeat(64);
  h.ctx.acceptAlertHistory([event(FIRST),event(reminder,{occurredAt:'2026-10-15T00:45:00Z'})]);h.ctx.markAlertHistoryRead(reminder);
  assert.equal(h.ctx.state.alertHistory.items.length,2);
  h.ctx.acceptAlertHistory([followUp(reminder,1,'2026-10-15T00:45:00Z')]);
  const items=plain(h.ctx.state.alertHistory.items);assert.deepEqual(items.map(item=>item.id),[FIRST]);assert.ok(items[0].readAt);
  assert.deepEqual(plain(h.ctx.state.alertHistory.deletedIds),[reminder]);
  h.ctx.acceptAlertHistory([event(reminder,{occurredAt:'2026-10-15T00:45:00Z'})]);assert.equal(h.ctx.state.alertHistory.items.length,1);
});
test('잘못된 재알림 필드는 합치지 않고 일반 알림으로만 저장하며 최근 발송 순으로 정렬한다',()=>{
  const h=load();
  for(const extra of [{alertKey:'../x'},{alertKey:FIRST,reminderCount:0},{alertKey:FIRST,reminderCount:1.5},{alertKey:FIRST,reminderCount:true}]){
    const item=h.ctx.store.record(event('x'.repeat(64),extra));assert.equal(item.alertKey,undefined);
  }
  assert.equal(h.ctx.store.record(event(FIRST,{alertKey:FIRST,reminderCount:1})).alertKey,undefined);
  h.ctx.acceptAlertHistory([event(FIRST),event('newer',{occurredAt:'2026-10-15T00:00:00Z'}),followUp('r'.repeat(64),1,'2026-10-16T00:45:00Z')]);
  assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(item=>item.id)),[FIRST,'newer']);
});
test('원화는 절삭하고, 달러선물과 USD는 기존 정밀도를 유지한다',()=>{
  const h=load();vm.runInContext(source('stock-names.js'),h.ctx);
  const future=event('future',{ticker:'202612',ruleId:'trade:future:0:2',line:'달러선물 25일선 2차',name:'',price:1371.6666666666667,ma:1371.6666666666667,currency:'KRW',condition:'below'});
  const won=event('won',{price:98650.1,ma:98610.9,currency:'KRW'});
  h.ctx.acceptAlertHistory([future,event('etf'),won]);
  const items=plain(h.ctx.state.alertHistory.items),card=id=>h.ctx.alertHistoryCard(items.find(item=>item.id===id));
  assert.match(card('future'),/알림가 <strong>1,371\.7원<\/strong>/);
  assert.match(card('future'),/1,371\.7원 미만으로 이탈/);
  assert.match(card('etf'),/알림가 <strong>\$101\.2345<\/strong>/);
  assert.match(card('etf'),/\$100\.1234 이상에 도달/);
  assert.match(card('won'),/ · 98,610원 이상에 도달/);
  assert.match(card('won'),/알림가 <strong>98,650원<\/strong>/);
  assert.doesNotMatch(card('won'),/98,611원|현재가가 기준값/);
  assert.equal(h.ctx.alertHistoryPrice(-98610.9,won),'-98,610원');
  assert.equal(items.find(item=>item.id==='future').ma,1371.6666666666667,'저장된 가격은 그대로');
  assert.equal(items.find(item=>item.id==='won').ma,98610.9);
});
test('기준 대비 비율은 원래 값으로 계산하고 반올림한 부호와 0.00%를 표시한다',()=>{
  const h=load();
  for(const [price,ma,want] of [[98650,98610.1438,'+0.04%'],[998.767,1000,'−0.12%'],[1000,1000,'0.00%'],[999.99,1000,'0.00%'],[1000.9,1000.01,'+0.09%']]){
    const item=h.ctx.store.record(event('ratio',{price,ma,currency:'KRW'})),before=plain(item),card=h.ctx.alertHistoryCard(item);
    assert.ok(card.includes('기준값 대비 '+want),want);
    assert.deepEqual(plain(item),before);
  }
});
test('금액이 없거나 기준값이 0 이하면 비율을 생략한다',()=>{
  const h=load(),base=h.ctx.store.record(event('ratio',{price:98650,ma:98610,currency:'KRW'}));
  for(const extra of [{price:undefined},{ma:undefined},{ma:0},{ma:-1},{ma:'98610'},{price:'98650'},{price:Infinity}]){
    const sample={...base,...extra},card=h.ctx.alertHistoryCard(sample);
    assert.doesNotMatch(card,/alert-history-relative|기준값 대비|NaN|Infinity/);
    assert.match(card,Number.isFinite(sample.price)?/알림가 <strong>98,650원<\/strong>/:/알림가 <strong>확인 불가<\/strong>/);
  }
});
test('교차·근접은 조건 금액을 유지하고 조건이 없는 옛 기록은 가격 줄에 기준값을 남긴다',()=>{
  const h=load(),legacy=h.ctx.store.record(event('legacy',{trigger:undefined,condition:undefined,price:98650,ma:98610.9,currency:'KRW',body:'이전 알림'}));
  const show=x=>h.ctx.alertHistoryCard(x);
  assert.match(show(legacy),/이전 알림[\s\S]*기준값 98,610원 \(\+0\.04%\)/);
  assert.match(show({...legacy,price:undefined}),/알림가 <strong>확인 불가<\/strong>[\s\S]*기준값 98,610원/);
  assert.doesNotMatch(show({...legacy,price:undefined}),/\(\+0\.04%\)/);
  const cross={...legacy,trigger:'cross',direction:'up'};
  assert.match(show(cross),/기준선 98,610원을 아래에서 위로 통과[\s\S]*기준값 대비 \+0\.04%/);
  assert.match(show({...cross,ma:undefined}),/기준선을 아래에서 위로 통과/);
  assert.doesNotMatch(show({...cross,ma:undefined}),/기준값 대비|기준선 확인 불가/);
  assert.match(show({...legacy,trigger:'near',tolerancePct:.5}),/기준선 98,610원의 ±0.5% 범위에 진입/);
});
// 읽지 않음 판단(alert-history.js의 const 함수)은 vm 전역 속성이 아니라 이름으로 꺼낸다.
const unreadOf=h=>vm.runInContext('alertHistoryUnread',h.ctx);
test('읽은 뒤 같은 회차 재알림이 또 오면 다시 읽지 않음·배지로 보이고, 읽으면 기기 시계가 늦어도 읽음이 된다',()=>{
  const h=load(),isUnread=unreadOf(h);h.ctx.acceptAlertHistory([event(FIRST)]);h.ctx.markAlertHistoryRead(FIRST);
  const readAt=h.ctx.state.alertHistory.items[0].readAt,unread=()=>h.ctx.state.alertHistory.items.filter(isUnread).length;
  assert.equal(unread(),0);
  h.ctx.acceptAlertHistory([followUp('r'.repeat(64),1,'2099-01-01T00:45:00Z')]); // 읽은 뒤에 보낸 재알림
  const item=h.ctx.state.alertHistory.items[0];
  assert.equal(item.readAt,readAt,'저장된 읽음 시각은 그대로');assert.equal(unread(),1);
  h.ctx.renderAlertHistory();assert.equal(h.nodes.get('alertsUnreadBadge').textContent,1);assert.equal(h.nodes.get('alertsUnreadBadge').hidden,false);
  assert.match(h.ctx.alertHistoryCard(item),/읽지 않음/);assert.match(h.ctx.alertHistoryCard(item),/data-read-history/);
  assert.equal(h.ctx.markAlertHistoryRead(FIRST),true);
  assert.equal(h.ctx.state.alertHistory.items[0].readAt,'2099-01-01T00:45:00.000Z','발송 시각보다 이르지 않게');assert.equal(unread(),0);
  assert.equal(h.ctx.markAlertHistoryRead(FIRST),false);
  // 다른 기기가 그 뒤에 읽은 기록과 합치면 읽음, 그보다 앞선 읽음만 있으면 읽지 않음이다.
  const stored=plain(h.ctx.state.alertHistory.items[0]),later={items:[{...stored,readAt:'2099-01-01T01:00:00Z'}]},earlier={items:[{...stored,readAt}]};
  assert.equal(isUnread(h.ctx.store.merge(earlier).items[0]),true);
  assert.equal(isUnread(h.ctx.store.merge(earlier,later).items[0]),false);
});
test('푸시로 연 재알림은 뒤늦게 들어와도 읽음, 누른 뒤 다음 시간대에 온 재알림은 읽지 않음으로 남는다',()=>{
  const h=load(),isUnread=unreadOf(h);h.ctx.acceptAlertHistory([event(FIRST)]);h.ctx.markAlertHistoryRead(FIRST);
  h.ctx.noteAlertHistoryRead(FIRST); // 재알림 푸시를 누르면 최초 알림 ID(alertKey)로 읽음 처리한다(alert-target.js)
  h.ctx.acceptAlertHistory([followUp('r'.repeat(64),1,new Date(Date.now()-60e3).toISOString())]);
  assert.equal(isUnread(h.ctx.state.alertHistory.items[0]),false);
  h.ctx.acceptAlertHistory([followUp('s'.repeat(64),2,'2099-01-01T05:00:00Z')]);
  assert.equal(isUnread(h.ctx.state.alertHistory.items[0]),true);
});
test('모두 읽음은 재알림으로 다시 읽지 않음이 된 항목도 읽음으로 바꾼다',()=>{
  const h=load(),isUnread=unreadOf(h);h.ctx.acceptAlertHistory([event(FIRST),event(OTHER,{occurredAt:'2026-10-14T02:00:00Z'})]);
  for(const id of [FIRST,OTHER])h.ctx.markAlertHistoryRead(id);
  h.ctx.acceptAlertHistory([followUp('r'.repeat(64),1,'2099-01-01T00:45:00Z')]);
  assert.deepEqual(plain(h.ctx.state.alertHistory.items.filter(isUnread).map(item=>item.id)),[FIRST]);
  Object.assign(h.ctx,{navigator:{},document:{addEventListener(){}},addEventListener(){}});h.ctx.initializeAlertHistory();
  h.nodes.get('readAllHistory').onclick();
  assert.deepEqual(plain(h.ctx.state.alertHistory.items.filter(isUnread).map(item=>item.id)),[]);
});
test('읽은 알림이 없으면 "읽은 알림 삭제" 버튼을 누를 수 없고 전체·읽지않음 필터 모두 같은 기준으로 동작한다',()=>{
  const h=load();
  Object.assign(h.ctx,{navigator:{},document:{addEventListener(){}},addEventListener(){}});h.ctx.initializeAlertHistory();
  assert.equal(h.nodes.get('clearReadAlertHistory').disabled,true);
  h.ctx.acceptAlertHistory([event('one'),event('two')]);
  assert.equal(h.nodes.get('clearReadAlertHistory').disabled,true);
  h.ctx.alertHistoryFilter='unread';h.ctx.renderAlertHistory();
  assert.equal(h.nodes.get('clearReadAlertHistory').disabled,true);
  h.ctx.markAlertHistoryRead('one');
  assert.equal(h.nodes.get('clearReadAlertHistory').disabled,false);
  h.ctx.alertHistoryFilter='all';h.ctx.renderAlertHistory();
  assert.equal(h.nodes.get('clearReadAlertHistory').disabled,false);
});
test('"읽은 알림 삭제"는 확인 창(읽은 알림 N개)을 띄우고 읽음 알림만 지우며 읽지 않은 알림은 남긴다',()=>{
  const h=load(),isUnread=unreadOf(h);
  let confirmedMessage=null,confirmReturn=true;
  h.ctx.confirm=msg=>{confirmedMessage=msg;return confirmReturn;};
  Object.assign(h.ctx,{navigator:{},document:{addEventListener(){}},addEventListener(){}});h.ctx.initializeAlertHistory();
  h.ctx.acceptAlertHistory([event('one'),event('two'),event('three')]);
  h.ctx.markAlertHistoryRead('one');
  h.ctx.markAlertHistoryRead('three');
  confirmReturn=false;
  h.nodes.get('clearReadAlertHistory').onclick();
  assert.equal(confirmedMessage,'읽은 알림 2개를 삭제할까요?');
  assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(item=>item.id)),['one','three','two']);
  confirmReturn=true;
  h.nodes.get('clearReadAlertHistory').onclick();
  assert.equal(confirmedMessage,'읽은 알림 2개를 삭제할까요?');
  assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(item=>item.id)),['two']);
  assert.equal(isUnread(h.ctx.state.alertHistory.items[0]),true,'남은 항목은 읽지 않음 유지');
  assert.equal(h.nodes.get('clearReadAlertHistory').disabled,true);
});
test('"읽은 알림 삭제"로 지운 알림은 새로고침·동기화·수신함 재유입 뒤에도 다시 나타나지 않는다',()=>{
  const h=load();
  h.ctx.confirm=()=>true;
  Object.assign(h.ctx,{navigator:{},document:{addEventListener(){}},addEventListener(){}});h.ctx.initializeAlertHistory();
  h.ctx.acceptAlertHistory([event('one'),event('two')]);
  h.ctx.markAlertHistoryRead('one');
  h.nodes.get('clearReadAlertHistory').onclick();
  assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(item=>item.id)),['two']);
  assert.ok(h.ctx.state.alertHistory.deletedIds.includes('one'));
  const reopened=load(JSON.parse(h.storage.get('test-state')));
  assert.deepEqual(plain(reopened.ctx.state.alertHistory.items.map(item=>item.id)),['two']);
  const otherDevice=load();otherDevice.ctx.acceptAlertHistory([event('one'),event('two')]);
  const out=h.ctx.alignAlertHistorySnapshots(h.storage.get('test-state'),JSON.stringify({alertHistory:otherDevice.ctx.state.alertHistory}),JSON.stringify({}));
  const merged=JSON.parse(out.local).alertHistory;
  assert.deepEqual(merged.items.map(item=>item.id),['two']);
  assert.equal(h.ctx.acceptAlertHistory([event('one')]),false);
  assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(item=>item.id)),['two']);
});
test("읽은 뒤 같은 회차 재알림이 와서 다시 읽지 않음이 된 알림은 '읽은 알림 삭제'로 지우지 않는다",()=>{
  const h=load(),isUnread=unreadOf(h);
  let confirmedMessage=null;
  h.ctx.confirm=msg=>{confirmedMessage=msg;return true;};
  Object.assign(h.ctx,{navigator:{},document:{addEventListener(){}},addEventListener(){}});h.ctx.initializeAlertHistory();
  h.ctx.acceptAlertHistory([event(FIRST),event('regular',{occurredAt:'2026-10-14T02:00:00Z'})]);
  h.ctx.markAlertHistoryRead(FIRST);
  h.ctx.markAlertHistoryRead('regular');
  h.ctx.acceptAlertHistory([followUp('r'.repeat(64),1,'2099-01-01T00:45:00Z')]);
  assert.equal(isUnread(h.ctx.state.alertHistory.items.find(item=>item.id===FIRST)),true);
  assert.equal(isUnread(h.ctx.state.alertHistory.items.find(item=>item.id==='regular')),false);
  h.nodes.get('clearReadAlertHistory').onclick();
  assert.equal(confirmedMessage,'읽은 알림 1개를 삭제할까요?');
  assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(item=>item.id)),[FIRST]);
  assert.equal(isUnread(h.ctx.state.alertHistory.items[0]),true);
});

const turn=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function loadWithPageLeave(initial={}){
  const h=load(initial),events=new Map(),timers=new Map();
  let timerId=0,now=0;
  function element(tagName){
    const map=new Map();
    const node={tagName,children:[],attributes:{},className:'',textContent:'',dataset:{},
      setAttribute(k,v){this.attributes[k]=String(v);},getAttribute(k){return this.attributes[k]??null;},
      removeAttribute(k){delete this.attributes[k];},get open(){return Object.hasOwn(this.attributes,'open');},
      addEventListener(type,fn){if(!map.has(type))map.set(type,new Set());map.get(type).add(fn);},
      removeEventListener(type,fn){map.get(type)?.delete(fn);},
      emit(type,extra={}){for(const fn of [...(map.get(type)||[])])fn({type,target:this,...extra});},
      append(...children){for(const child of children){child.parentElement=this;this.children.push(child);}},
      remove(){const p=this.parentElement;if(p)p.children.splice(p.children.indexOf(this),1);this.parentElement=null;},
      closest(sel){if(sel==='dialog[open]'&&this.tagName==='dialog'&&Object.hasOwn(this.attributes,'open'))return this;return this.parentElement?.closest(sel)||null;},
      showPopover(){this.popoverOpen=true;}};
    return node;
  }
  const body=element('body'),dialog=element('dialog');
  dialog.setAttribute('open','');body.append(dialog);
  const clearReadBtn=element('button'),clearAllBtn=element('button'),deleteBtn=element('button'),list=element('div');
  dialog.append(clearReadBtn,clearAllBtn,list);list.append(deleteBtn);
  h.nodes.set('alertHistoryDialog',dialog);
  h.nodes.set('alertHistoryList',list);
  h.nodes.set('clearReadAlertHistory',clearReadBtn);
  h.nodes.set('clearAlertHistory',clearAllBtn);
  h.nodes.set('conflictDialog',element('dialog'));
  const doc={body,createElement:element,addEventListener:(type,fn)=>events.set(type,fn)};
  Object.assign(h.ctx,{document:doc,navigator:{},URL,location:{href:'https://example.test/index.html',origin:'https://example.test',assign(){}},
    console:{error(){}},addEventListener:(type,fn)=>events.set(type,fn),
    setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,at:now+ms});return timerId;},clearTimeout:id=>timers.delete(id),
    sync:{busy:false,running:null,blocked:false}});
  vm.runInContext(source('page-leave.js')+'\n;globalThis.pageLeave=pageLeave;\n'+source('alerts.js'),h.ctx);
  const findWaiting=node=>node.className==='page-leave'?node:node.children.map(findWaiting).find(Boolean);
  async function advance(ms){
    now+=ms;
    for(const [id,timer] of [...timers])if(timer.at<=now){timers.delete(id);timer.fn();}
    await turn();await turn();
  }
  return {...h,body,dialog,list,events,clearReadBtn,clearAllBtn,deleteBtn,timers,advance,waiting:()=>findWaiting(body)};
}

test('동기화 중 개별 알림 삭제를 누르면 진행 중 화면을 띄우고 동기화 완료 후 삭제한다',async()=>{
  const h=loadWithPageLeave(),syncRun=deferred();
  h.ctx.acceptAlertHistory([event('one'),event('two')]);
  h.deleteBtn.dataset.deleteHistory='one';
  h.ctx.$$=sel=>sel==='[data-delete-history]'?[h.deleteBtn]:[];
  h.ctx.renderAlertHistory();
  h.ctx.sync.busy=true;h.ctx.sync.running=syncRun.promise;
  h.deleteBtn.onclick();
  const overlay=h.waiting();
  assert.ok(overlay,'동기화 중 삭제 클릭 시 진행 중 화면이 즉시 보여야 한다');
  assert.equal(overlay.parentElement,h.dialog,'알림내역 창 안에 표시해야 한다');
  assert.equal(overlay.children[0].children[1].textContent,'동기화 진행 중…');
  assert.equal(overlay.children[1].textContent,'동기화 진행 중… 최대 4초까지 기다린 뒤 삭제를 진행합니다.');
  // 마이크로태스크를 비워도 동기화가 끝나기 전에는 진행 중 화면을 유지하고 삭제하지 않는다.
  await turn();await turn();
  assert.equal(h.waiting(),overlay,'동기화 진행 중에는 마이크로태스크 이후에도 진행 중 화면을 유지해야 한다');
  assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(i=>i.id)),['one','two'],'동기화 완료 전에는 삭제하지 않는다');
  // 중복 클릭은 무시된다.
  h.deleteBtn.onclick();
  assert.equal(h.dialog.children.filter(c=>c.className==='page-leave').length,1);
  // 동기화 중 새 알림이 도착해도 완료 뒤 원래 누른 항목만 삭제한다.
  h.ctx.acceptAlertHistory([event('three',{occurredAt:'2026-10-14T02:00:00Z'})]);
  h.ctx.sync.running=null;h.ctx.sync.busy=false;syncRun.resolve();
  await turn();
  assert.equal(h.waiting(),undefined,'동기화 완료 뒤 진행 중 화면을 닫는다');
  assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(i=>i.id)),['three','two']);
});

test('동기화 중 읽은 알림 삭제·전체 삭제는 동기화 완료 후 최신 개수로 확인 창을 띄운다',async t=>{
  await t.test('읽은 알림 삭제',async()=>{
    const h=loadWithPageLeave(),calls=[],firstRun=deferred();
    h.ctx.confirm=msg=>{calls.push({msg,waiting:!!h.waiting()});return true;};
    h.ctx.initializeAlertHistory();
    h.ctx.acceptAlertHistory([event('one'),event('two')]);
    h.ctx.markAlertHistoryRead('one');
    h.ctx.sync.busy=true;h.ctx.sync.running=firstRun.promise;
    h.clearReadBtn.onclick();
    assert.ok(h.waiting(),'읽은 알림 삭제 클릭 직후 동기화 진행 중 화면이 보여야 한다');
    await turn();await turn();
    assert.ok(h.waiting(),'읽은 알림 삭제는 동기화가 끝나기 전까지 대기 화면을 유지해야 한다');
    assert.equal(calls.length,0,'동기화가 끝나기 전에는 confirm 창을 띄우지 않는다');
    assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(i=>i.id)),['one','two']);
    h.ctx.markAlertHistoryRead('two'); // 동기화로 다른 기기 읽음이 합쳐진 상황
    h.ctx.sync.running=null;h.ctx.sync.busy=false;firstRun.resolve();
    await turn();
    assert.equal(h.waiting(),undefined);
    assert.deepEqual(calls,[{msg:'읽은 알림 2개를 삭제할까요?',waiting:false}]);
    assert.deepEqual(plain(h.ctx.state.alertHistory.items),[]);
  });

  await t.test('전체 삭제',async()=>{
    const h=loadWithPageLeave(),calls=[],secondRun=deferred();
    h.ctx.confirm=msg=>{calls.push({msg,waiting:!!h.waiting()});return true;};
    h.ctx.initializeAlertHistory();
    h.ctx.acceptAlertHistory([event('three')]);
    h.ctx.sync.busy=true;h.ctx.sync.running=secondRun.promise;
    h.clearAllBtn.onclick();
    assert.ok(h.waiting(),'전체 삭제 클릭 직후 동기화 진행 중 화면이 보여야 한다');
    await turn();await turn();
    assert.ok(h.waiting(),'전체 삭제는 동기화가 끝나기 전까지 대기 화면을 유지해야 한다');
    assert.equal(calls.length,0,'동기화가 끝나기 전에는 전체 삭제 confirm 창을 띄우지 않는다');
    assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(i=>i.id)),['three']);
    h.ctx.sync.running=null;h.ctx.sync.busy=false;secondRun.resolve();
    await turn();
    assert.equal(h.waiting(),undefined);
    assert.deepEqual(calls,[{msg:'알림내역 1개를 모두 삭제할까요?',waiting:false}]);
    assert.deepEqual(plain(h.ctx.state.alertHistory.items),[]);
  });
});

test('동기화가 4초 넘게 끝나지 않으면 대기 화면을 닫고 삭제를 진행하되 충돌 상태면 취소한다',async t=>{
  await t.test('4초 경과 후 개별·전체 삭제 진행',async()=>{
    const h=loadWithPageLeave(),syncRun=deferred(),calls=[];
    h.ctx.confirm=msg=>{calls.push(msg);return true;};
    h.ctx.initializeAlertHistory();
    h.ctx.acceptAlertHistory([event('one'),event('two')]);
    h.deleteBtn.dataset.deleteHistory='one';
    h.ctx.$$=sel=>sel==='[data-delete-history]'?[h.deleteBtn]:[];
    h.ctx.renderAlertHistory();
    h.ctx.sync.busy=true;h.ctx.sync.running=syncRun.promise;
    h.deleteBtn.onclick();
    await h.advance(3999);
    assert.ok(h.waiting(),'4초 전에는 대기 화면을 유지한다');
    assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(i=>i.id)),['one','two']);
    await h.advance(1);
    assert.equal(h.waiting(),undefined,'4초 경과 후 대기 화면을 닫는다');
    assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(i=>i.id)),['two'],'4초 경과 후 삭제를 진행한다');

    h.clearAllBtn.onclick();
    await h.advance(3999);
    assert.ok(h.waiting());assert.equal(calls.length,0);
    await h.advance(1);
    assert.equal(h.waiting(),undefined);
    assert.deepEqual(calls,['알림내역 1개를 모두 삭제할까요?']);
    assert.deepEqual(plain(h.ctx.state.alertHistory.items),[]);
  });

  for(const reason of ['sync.blocked','conflictDialog 열림'])await t.test(`4초 경과 시 ${reason}이면 삭제 취소`,async()=>{
    const h=loadWithPageLeave(),syncRun=deferred();
    let confirmCalls=0;
    h.ctx.confirm=()=>{confirmCalls++;return true;};
    h.ctx.initializeAlertHistory();
    h.ctx.acceptAlertHistory([event('one')]);
    h.ctx.sync.busy=true;h.ctx.sync.running=syncRun.promise;
    h.clearAllBtn.onclick();
    assert.ok(h.waiting());
    if(reason==='sync.blocked')h.ctx.sync.blocked=true;
    else h.nodes.get('conflictDialog').setAttribute('open','');
    await h.advance(4000);
    assert.equal(h.waiting(),undefined);
    assert.equal(confirmCalls,0);
    assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(i=>i.id)),['one']);
  });
});

test('동기화 대기 중 알림내역 창을 닫거나 충돌 창이 열리면 삭제를 실행하지 않는다',async t=>{
  for(const reason of ['창 닫기','sync.blocked','conflictDialog 열림'])await t.test(reason,async()=>{
    const h=loadWithPageLeave(),syncRun=deferred();
    let confirmCalls=0;
    h.ctx.confirm=()=>{confirmCalls++;return true;};
    h.ctx.initializeAlertHistory();
    h.ctx.acceptAlertHistory([event('one')]);
    h.deleteBtn.dataset.deleteHistory='one';
    h.ctx.$$=sel=>sel==='[data-delete-history]'?[h.deleteBtn]:[];
    h.ctx.renderAlertHistory();
    h.ctx.sync.busy=true;h.ctx.sync.running=syncRun.promise;
    if(reason==='창 닫기'){
      h.deleteBtn.onclick();assert.ok(h.waiting());
      h.dialog.removeAttribute('open');h.dialog.emit('close');
      assert.equal(h.waiting(),undefined);
    }else{
      h.clearAllBtn.onclick();assert.ok(h.waiting());
      if(reason==='sync.blocked')h.ctx.sync.blocked=true;
      else h.nodes.get('conflictDialog').setAttribute('open','');
    }
    h.ctx.sync.running=null;h.ctx.sync.busy=false;syncRun.resolve();
    await turn();
    assert.equal(h.waiting(),undefined);
    assert.equal(confirmCalls,0);
    assert.deepEqual(plain(h.ctx.state.alertHistory.items.map(i=>i.id)),['one']);
  });
});

test('동기화 중이 아닐 때는 알림 삭제가 대기 화면 없이 즉시 실행된다',()=>{
  const h=loadWithPageLeave();
  h.ctx.acceptAlertHistory([event('one')]);
  h.deleteBtn.dataset.deleteHistory='one';
  h.ctx.$$=sel=>sel==='[data-delete-history]'?[h.deleteBtn]:[];
  h.ctx.renderAlertHistory();
  h.deleteBtn.onclick();
  assert.equal(h.waiting(),undefined);
  assert.deepEqual(plain(h.ctx.state.alertHistory.items),[]);
});

test('목록 내용이 같으면 renderAlertHistory가 DOM innerHTML을 불필요하게 교체하지 않아 탭을 끊지 않는다',()=>{
  const h=load();
  let writes=0,markup='';
  const list={
    querySelector(){return null;},
    get firstChild(){return markup?{}:null;},
    get innerHTML(){return markup;},
    set innerHTML(v){writes++;markup=v;}
  };
  h.nodes.set('alertHistoryList',list);
  h.ctx.acceptAlertHistory([event('one')]);
  assert.equal(writes,1);
  h.ctx.renderAlertHistory();
  assert.equal(writes,1,'동일한 마크업으로 다시 그릴 때 DOM을 갈아엎지 않아야 한다');
  h.ctx.markAlertHistoryRead('one');
  assert.equal(writes,2,'항목 상태가 바뀌면 마크업을 갱신해야 한다');
});

test('알림내역을 누르는 동안 목록·상태 갱신을 보류하고 원래 버튼의 클릭 뒤 최신 상태를 그린다',async()=>{
  const h=loadWithPageLeave(),status=h.ctx.$('alertHistoryStatus');
  h.ctx.collectAlertInbox=()=>{};
  h.deleteBtn.dataset.deleteHistory='one';
  h.ctx.$$=selector=>selector==='[data-delete-history]'?[h.deleteBtn]:[];
  h.ctx.initializeAlertHistory();
  h.ctx.acceptAlertHistory([event('one')]);
  const before=h.list.innerHTML;

  h.list.emit('pointerdown',{button:0,pointerId:1,target:h.deleteBtn});
  h.ctx.acceptAlertHistory([event('new',{occurredAt:'2026-10-14T02:00:00Z'})]);
  vm.runInContext('alertHistoryMessage="발송 이력 오류";renderAlertHistory()',h.ctx);
  assert.deepEqual(JSON.parse(h.storage.get('test-state')).alertHistory.items.map(i=>i.id),['new','one']);
  assert.equal(h.list.innerHTML,before,'누르는 동안 새 알림을 화면에 삽입하지 않는다');
  assert.equal(status.textContent,'','누르는 동안 상태 문구를 표시하지 않는다');

  h.events.get('pointerup')({pointerId:1,pointerType:'touch'});
  await h.advance(0);
  assert.equal(h.list.innerHTML,before,'pointerup과 click 사이에도 기존 버튼을 유지한다');
  h.events.get('click')({pointerId:1,detail:1});
  h.deleteBtn.onclick();
  assert.deepEqual(plain(h.ctx.state.alertHistory.deletedIds),['one']);
  assert.equal(h.list.innerHTML,before,'click 처리 뒤 예약된 렌더링에서 갱신한다');
  await h.advance(0);
  assert.match(h.list.innerHTML,/data-delete-history="new"/);
  assert.doesNotMatch(h.list.innerHTML,/data-delete-history="one"/);
  assert.equal(status.textContent,'발송 이력 오류');
});

test('알림내역의 마지막 포인터가 취소되면 클릭 없이 보류한 목록과 상태를 갱신한다',()=>{
  const h=loadWithPageLeave(),status=h.ctx.$('alertHistoryStatus');
  h.ctx.collectAlertInbox=()=>{};
  h.ctx.initializeAlertHistory();
  h.ctx.acceptAlertHistory([event('one')]);
  const before=h.list.innerHTML;
  for(const pointerId of [1,2])h.list.emit('pointerdown',{button:0,pointerId});
  h.ctx.acceptAlertHistory([event('new')]);
  vm.runInContext('alertHistoryMessage="수신함 오류";renderAlertHistory()',h.ctx);

  h.events.get('pointercancel')({pointerId:1});
  assert.equal(h.list.innerHTML,before,'다른 포인터가 누르는 동안 그대로 둔다');
  assert.equal(status.textContent,'');
  h.events.get('pointercancel')({pointerId:2});
  assert.match(h.list.innerHTML,/data-delete-history="new"/);
  assert.equal(status.textContent,'수신함 오류');
  assert.deepEqual(plain(h.ctx.state.alertHistory.deletedIds),[]);
});

test('알림내역 터치를 뗀 뒤 관련 클릭이 오지 않아도 보류한 갱신을 반영한다',async()=>{
  const h=loadWithPageLeave();
  h.ctx.collectAlertInbox=()=>{};
  h.ctx.initializeAlertHistory();
  h.ctx.acceptAlertHistory([event('one')]);
  const before=h.list.innerHTML;
  h.list.emit('pointerdown',{button:0,pointerId:1});
  h.ctx.acceptAlertHistory([event('new')]);
  h.events.get('pointerup')({pointerId:1,pointerType:'touch'});
  h.events.get('click')({pointerId:2,detail:1});
  await h.advance(300);
  assert.equal(h.list.innerHTML,before,'다른 포인터의 클릭으로 터치 대기를 끝내지 않는다');
  await h.advance(50);
  assert.match(h.list.innerHTML,/data-delete-history="new"/);
});
