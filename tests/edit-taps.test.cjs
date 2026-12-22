// 분할매도·재매수·달러선물에서 입력 칸을 고치던 중 누른 체크·버튼(core.js bindEditTaps, 저장 대기는 page-leave.js localSaved).
// 실제 bindEditTaps·pageLeave에 최소 DOM만 연결한다. 합성 값만 쓴다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=f=>fs.readFileSync(path.join(__dirname,'../js',f),'utf8');
const source=read('core.js').match(/function bindEditTaps\([\s\S]*?\n\}\n/)[0];
const tick=()=>new Promise(resolve=>setTimeout(resolve,2));

// 회차 줄 두 개(수량 칸·체크)와 단추. 수량 칸은 초점이 빠지며 change가 나고, 저장이 끝나면 새 요소로 다시 그린다.
function screen({tab='plans',names={qty:'saleFilled',box:'stage',partial:'salePartial'},max=10,async:slow=false}={}){
  const handlers={},log=[],state={tab},record={id:'p1',ticker:'111111'},rows=[0,0],pending=[];
  let nodes=[],dialog=null,active=null;
  const doc={get activeElement(){return active;},querySelector:s=>s==='dialog[open]'?dialog:null,
    addEventListener:(type,fn)=>(handlers[type]??=[]).push(fn)};
  const root={contains:x=>nodes.includes(x)||nodes.some(n=>n===x?.parent),querySelectorAll:tag=>nodes.filter(n=>n.tagName===tag)};
  const leave=vm.createContext({localStorage:{getItem:()=>null},addEventListener(){},document:{addEventListener(){},querySelector:()=>null},setTimeout,clearTimeout});
  vm.runInContext(read('page-leave.js')+';globalThis.leave=pageLeave;',leave);
  function node(tagName,dataset,extra){
    const el={tagName,id:'',dataset,disabled:false,...extra,
      matches:()=>tagName==='INPUT'&&extra.type!=='checkbox',
      closest:s=>s==='label'?(extra.type==='checkbox'?label(el):null):extra.type==='checkbox'||tagName==='BUTTON'?el:null,
      blur(){if(active!==el)return;active=null;if(el.value!==el.drawn)el.onchange();},click(){return tap(el);}};
    return el;
  }
  const label=el=>({parent:el,closest:s=>s==='label'?{querySelector:()=>el}:null});
  function draw(){nodes=rows.flatMap((qty,i)=>{
    const input=node('INPUT',{[names.qty]:String(i)},{type:'number',value:String(qty),drawn:String(qty)}),part=qty>0&&qty<10;
    input.onchange=()=>save(()=>{const n=Number(input.value);log.push(`저장 ${i}:${input.value}`);if(n>=0&&n<=max)rows[i]=n;});
    const box=node('INPUT',{[names.box]:String(i),...(part&&names.partial?{[names.partial]:'true'}:{})},{type:'checkbox',checked:qty===10});
    box.onchange=()=>save(()=>{log.push(`체크 ${i}:${box.checked}`);rows[i]=box.checked?10:0;});return [input,box];
  }).concat(node('BUTTON',{},{id:'edit',onclick:()=>log.push('수정 창')}));}
  function save(change){
    if(!slow){change();return draw();}
    leave.leave.trackLocalSave(new Promise(resolve=>pending.push(resolve)).then(()=>{change();return true;})).then(draw);
  }
  draw();
  const ctx=vm.createContext({document:doc,$:id=>id==='planMain'?root:null,pageLeave:leave.leave,setTimeout,state,selected:()=>record,rebuyPick:()=>record});
  vm.runInContext(source,ctx);ctx.bindEditTaps(['planMain','rebuyMain']);
  const fire=(type,event)=>{let stopped=false,prevented=false;Object.assign(event,{type,preventDefault(){prevented=true;},stopImmediatePropagation(){stopped=true;}});for(const fn of handlers[type]||[]){fn(event);if(stopped)break;}return {prevented,stopped};};
  // 브라우저와 같이 체크 칸을 직접 누르면 먼저 바뀌고, 취소하면 처리가 끝난 뒤 되돌린다.
  function tap(el,viaLabel=false){
    const box=el.type==='checkbox',was=el.checked;if(box&&!viaLabel)el.checked=!was;
    const {prevented}=fire('click',{target:viaLabel?label(el):el});
    if(prevented){if(box)el.checked=was;return;}
    if(box){if(viaLabel)el.checked=!was;el.onchange();}else el.onclick();
  }
  const get=(name,i)=>nodes.find(n=>n.dataset[name]===String(i));
  return {log,rows,state,record,names,get,edit:()=>nodes.find(n=>n.id==='edit'),
    type(i,value){const x=get(names.qty,i);active=x;x.value=String(value);return x;},
    down(el,button=0){const {prevented}=fire('pointerdown',{target:el,button});if(!prevented)active?.blur();return prevented;},key(){fire('keydown',{target:root});},
    tap,open(){dialog={};},async saved(){pending.splice(0).forEach(done=>done());await tick();await tick();},pending};
}
const press=async(s,el,viaLabel)=>{s.down(el);s.tap(el,viaLabel);await tick();};

for(const names of [{qty:'saleFilled',box:'stage',partial:'salePartial'},{qty:'cutQty',box:'cut',partial:null},{qty:'fcutQty',box:'fcut',partial:'fcutPartial'},{qty:'fbuyQty',box:'fbuy',partial:'fbuyPartial'}])for(const viaLabel of [false,true])
test(`${names.box}: 수량을 고치던 중 체크${viaLabel?' 이름을':'를'} 누르면 수량을 저장한 뒤 새로 그린 체크를 한 번 누른다`,async()=>{
  for(const tab of ['plans','rebuy','futures']){
    const s=screen({tab,names});s.type(0,4);await press(s,s.get(names.box,0),viaLabel);
    assert.deepEqual(s.log,['저장 0:4','체크 0:true']);assert.deepEqual(s.rows,[10,0]);
  }
  const other=screen({names});other.type(0,4);await press(other,other.get(names.box,1),viaLabel);
  assert.deepEqual(other.log,['저장 0:4','체크 1:true'],'다른 줄도 같다');assert.deepEqual(other.rows,[4,10]);
  const same=screen({names});same.type(0,0);await press(same,same.get(names.box,0),viaLabel);
  assert.deepEqual(same.log,['체크 0:true'],'고친 것이 없으면 체크만 한다');assert.equal(same.get(names.box,0).checked,true);
});

test('저장 중에는 기다렸다가 끝난 뒤 누르고, 기다리는 동안 다른 곳을 누르거나 키를 누르면 버린다',async()=>{
  for(const away of [null,'down','key']){
    const s=screen({async:true});s.type(0,4);await press(s,s.get('stage',0));assert.deepEqual(s.log,[],'저장이 끝나기 전에는 누르지 않는다');
    if(away==='down')s.down({closest:()=>null});if(away==='key')s.key();
    await s.saved();assert.deepEqual(s.log,['저장 0:4']);assert.equal(s.pending.length,away?0:1,String(away));
    await s.saved();assert.deepEqual(s.rows,away?[4,0]:[10,0]);
  }
});

test('거부된 값·창이 열린 경우·탭이나 고른 기록이 바뀐 경우에는 누르지 않는다',async()=>{
  const over=screen();over.type(0,99);await press(over,over.get('stage',0));assert.deepEqual(over.rows,[0,0]);assert.deepEqual(over.log,['저장 0:99']);
  for(const [name,change] of [['창',s=>s.open()],['탭',s=>{s.state.tab='futures';}],['id',s=>{s.record.id='p2';}],['종목',s=>{s.record.ticker='222222';}]]){
    const s=screen({async:true});s.type(0,4);await press(s,s.get('stage',0));change(s);await s.saved();await s.saved();assert.deepEqual(s.rows,[4,0],name);
  }
  const old=screen({async:true});delete old.record.id;old.type(0,4);await press(old,old.get('stage',0));old.record.id='new';await old.saved();await old.saved();
  assert.deepEqual(old.rows,[10,0],'옛 기록은 저장하며 id가 생겨도 같은 기록이다');
});

test('완료 회차의 수량을 줄이던 중 체크를 해제하면 고친 수량을 지키고, 전량을 입력하고 체크하면 도로 풀지 않는다',async()=>{
  const s=screen();s.rows[0]=10;s.type(1,0);await press(s,s.get('stage',1));s.type(1,4);
  const box=s.get('stage',1);assert.equal(box.checked,true);await press(s,box);assert.equal(s.rows[1],4);
  const full=screen();full.type(0,10);await press(full,full.get('stage',0));assert.deepEqual(full.log,['저장 0:10']);assert.equal(full.rows[0],10);
});

test('단추도 저장 뒤 한 번 누르고, 고치는 칸이 없으면 끼어들지 않는다',async()=>{
  const s=screen();s.type(0,4);await press(s,s.edit());assert.deepEqual(s.log,['저장 0:4','수정 창']);
  const idle=screen();assert.equal(idle.down(idle.get('stage',0)),false);idle.tap(idle.get('stage',0));assert.deepEqual(idle.log,['체크 0:true'],'바로 실행');
  const right=screen();right.type(0,4);assert.equal(right.down(right.get('stage',0),2),false,'오른쪽 단추는 그대로');
  const off=screen();off.type(0,4);off.get('stage',0).disabled=true;assert.equal(off.down(off.get('stage',0)),false,'막힌 체크는 그대로');
});

test('index.html은 세 화면에 한 번 연결하고, 화면의 실제 뿌리 요소를 가리킨다',()=>{
  const roots=JSON.parse(read('start.js').match(/bindEditTaps\((\[[^\]]*\])\)/)[1]),html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  assert.deepEqual(roots,['planMain','rebuyMain','futuresView']);for(const id of roots)assert.ok(html.includes(`id="${id}"`),id);
});
