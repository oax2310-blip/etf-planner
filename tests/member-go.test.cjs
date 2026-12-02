const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 자산 배분에서 온 이동을 화면 없이 실행하며 상태·브라우저 의존성은 모두 가짜 값으로 넣는다.
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const load = vm.runInThisContext(`(function(location, history, state, openTab, assetStore, purchasePlanner){
${['ma-ladder','rebuy','member-link','member-go'].map(name=>read(`js/${name}.js`)).join('\n;\n')}
return {memberLink, memberGo, rebuyPick};})`);
function setup(tab, id, rebuy={items:[{id:'r0'},{id:'r1'}]}) {
  const location = {hash: ''}, tabs = [], replacements = [], purchases = [];
  const state = {tab: 'buys', plans: [{id: 'p0'}, {id: 'p1'}], rebuy, selectedPlan: 'keep-plan', selectedRebuy: 'keep-rebuy'};
  const assetStore = {doc: {allocation: {groups: [{items: [{id: 'b0', buyPlan: {}}]}]}}};
  const {memberLink, memberGo, rebuyPick} = load(location, {replaceState: (...args) => replacements.push(args)}, state,
    t => {tabs.push(t);state.tab = t;}, assetStore, {select: id => purchases.push(id)});
  location.hash = new URL(memberLink.href(tab, id), 'https://example.test/').hash;
  return {memberGo, rebuyPick, state, tabs, replacements, purchases};
}

for (const [tab, field, ids] of [['plans', 'selectedPlan', ['p0', 'p1']], ['rebuy', 'selectedRebuy', ['r0', 'r1']]]) {
  test(`${tab}: 정상 id는 해당 항목을 선택한다`, () => {
    for (const id of ids) {
      const {memberGo, state, tabs, replacements, purchases} = setup(tab, id);
      assert.equal(memberGo.open(), true, id);
      assert.equal(state[field], id);
      assert.equal(state[tab === 'plans' ? 'selectedRebuy' : 'selectedPlan'], tab === 'plans' ? 'keep-rebuy' : 'keep-plan');
      assert.deepEqual(tabs, [tab]);
      assert.deepEqual(replacements, []);
      assert.deepEqual(purchases, []);
    }
  });

  for (const id of ['#', '#0', '#1', '#01', '#1.5', '#-1', '#abc', '# 1', '#0x1', '#2', '#99', '#9007199254740993', 'missing']) {
    test(`${tab}: ${JSON.stringify(id)}는 다른 항목을 선택하지 않는다`, () => {
      const {memberGo, state, tabs, replacements, purchases} = setup(tab, id);
      const before = structuredClone(state);
      assert.doesNotThrow(() => assert.equal(memberGo.open(), true));
      assert.deepEqual(state, before);
      assert.deepEqual(tabs, []);
      assert.deepEqual(replacements, [[null, '', `#${before.tab}`]]);
      assert.deepEqual(purchases, []);
    });
  }
}

test('분할매수의 정상 id는 기존처럼 purchasePlanner로 선택한다', () => {
  const {memberGo, state, tabs, replacements, purchases} = setup('buys', 'b0');
  assert.equal(memberGo.open(), true);
  assert.equal(state.selectedPlan, 'keep-plan');
  assert.equal(state.selectedRebuy, 'keep-rebuy');
  assert.deepEqual(tabs, ['buys']);
  assert.deepEqual(replacements, []);
  assert.deepEqual(purchases, ['b0']);
});

test('재매수 편입 링크는 중복 ID와 익명 목록의 순번을 보류하고 옛 단일 기록은 연다',()=>{
  for(const [id,items] of [
    ['second',[{id:'second',ticker:'111111'},{id:'second',ticker:'069500'}]],
    ['#1',[{ticker:'111111'},{ticker:'069500'}]],
    ['#0',[{ticker:'069500'}]],
  ]){
    const p=setup('rebuy',id,{items});
    assert.equal(p.memberGo.open(),true);
    assert.equal(p.state.tab,'buys');
    assert.equal(p.state.selectedRebuy,'keep-rebuy');
  }
  const p=setup('rebuy','#0',{ticker:'069500'});
  assert.equal(p.memberGo.open(),true);
  assert.equal(p.state.tab,'rebuy');
  assert.equal(p.rebuyPick().ticker,'069500');
});

test('분할매수 편입 링크도 중복 ID·순번 ID·없는 ID는 기존 탭과 선택을 유지한다', () => {
  for (const id of ['same', '#0', 'missing']) {
    const location = {hash: ''}, tabs = [], replacements = [], purchases = [];
    const state = {tab: 'plans', plans: [{id: 'p0'}], rebuy: {items: []}, selectedPlan: 'p0', selectedRebuy: null};
    const assetStore = {doc: {allocation: {groups: [{items: [
      {id: 'same', ticker: '111111', buyPlan: {}},
      {id: 'same', ticker: '069500', buyPlan: {}},
      {id: '#0', ticker: '222222', buyPlan: {}},
    ]}]}}};
    const {memberLink, memberGo} = load(location, {replaceState: (...args) => replacements.push(args)}, state,
      t => {tabs.push(t); state.tab = t;}, assetStore, {select: x => purchases.push(x)});
    location.hash = new URL(memberLink.href('buys', id), 'https://example.test/').hash;
    assert.equal(memberGo.open(), true, id);
    assert.equal(state.tab, 'plans');
    assert.deepEqual(tabs, []);
    assert.deepEqual(purchases, []);
    assert.deepEqual(replacements, [[null, '', '#plans']]);
  }
});
