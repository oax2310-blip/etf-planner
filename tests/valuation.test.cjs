const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const repoSecuritySource = fs.readFileSync(require('node:path').join(__dirname, '../js/repo-security.js'), 'utf8');
const moneyInputSource = fs.readFileSync(require('node:path').join(__dirname, '../js/money-input.js'), 'utf8');
const script = fs.readFileSync(require('node:path').join(__dirname, '../js/valuation.js'), 'utf8');
const start = script.indexOf('// 가정 저장:'), source = script.slice(start);
if (!source.includes('function applyAssumptions(')) throw Error('가정 저장 구현을 찾지 못했습니다.');

const CURRENT = 'etf-planner-valuation-current-v1';
const LIST = 'etf-planner-valuation-scenarios-v1';
const DELETED = 'etf-planner-valuation-deleted-v1';
const REPO = 'me/data';
const FILE = `/repos/${REPO}/contents/etf-planner-scenarios.json`;
const b64 = text => Buffer.from(text, 'utf8').toString('base64').replace(/(.{60})/g, '$1\n');
const reply = (status, body) => ({ok: status >= 200 && status < 300, status, async json() { return body; }, async text() { return typeof body === 'string' ? body : JSON.stringify(body); }});

// 가짜 GitHub API: 파일 sha가 다르면 409로 거절한다(실제 GitHub과 같은 동시 저장 보호).
function githubServer({remote = null, isPrivate = true, raw = null, staleStatus = 409} = {}) {
  let version = 1;
  const server = {file: remote || raw ? {sha: 'sha-1', text: raw ?? JSON.stringify(remote, null, 2)} : null, puts: [], requests: 0, beforePut: null,
    data() { return this.file && JSON.parse(this.file.text); }};
  server.fetch = async (url, options = {}) => {
    server.requests++;
    assert.equal(options.cache, 'no-store', '캐시된 응답을 쓰면 다른 기기 변경을 놓친다');
    assert.equal(options.headers?.Authorization, 'Bearer test-token');
    const path = new URL(url).pathname;
    if (path === `/repos/${REPO}`) return reply(200, {private: isPrivate});
    if (path !== FILE) throw Error(`예상하지 못한 요청: ${url}`);
    if (options.method === 'PUT') {
      if (server.beforePut) { const hook = server.beforePut; server.beforePut = null; hook(); }
      const body = JSON.parse(options.body);
      server.puts.push(body);
      (server.keepalives??=[]).push(options.keepalive===true);
      if ((server.file && body.sha !== server.file.sha) || (!server.file && body.sha)) return reply(staleStatus, {message: 'sha mismatch'});
      server.file = {sha: `sha-${++version}`, text: Buffer.from(body.content, 'base64').toString('utf8')};
      return reply(200, {content: {sha: server.file.sha}});
    }
    if (!server.file) return reply(404, {message: 'Not Found'});
    return reply(200, {sha: server.file.sha, encoding: 'base64', content: b64(server.file.text)});
  };
  return server;
}
const connectedStorage = (entries = {}) => new Map([['etf-planner-data-repo', REPO], ['etf-planner-github-token', 'test-token'], ...Object.entries(entries).map(([k, v]) => [k, JSON.stringify(v)])]);

// 계산기 입력칸 몇 개만 흉내 낸 가짜 DOM. 범위 입력은 브라우저처럼 min·max로 잘라 준다.
function control(id, {type = 'range', value, min = 0, max = 1000, step = 'any', money = false, options}) {
  if (type === 'select') {
    let current = options.find(o => o.selected).value;
    return {id, tagName: 'SELECT', options: options.map(o => ({value: o.value, defaultSelected: !!o.selected})), checkValidity: () => current !== '',
      get value() { return current; }, set value(v) { current = options.some(o => o.value === String(v)) ? String(v) : ''; }};
  }
  let current = String(value),message='';
  const attrs={'data-money-min':String(min),'data-money-max':String(max),'data-money-step':String(step)};
  return {id, tagName: 'INPUT', type, defaultValue: String(value),dataset:money?{money:''}:{},
    getAttribute:key=>money?attrs[key]??null:null,matches:selector=>money&&selector==='input[data-money]',setSelectionRange(){},
    setCustomValidity(value){message=value;},get validationMessage(){return message;},
    checkValidity: () => !message&&(type === 'text' || type === 'range' || (current !== '' && Number(current) >= min && Number(current) <= max)),
    get value() { return current; },
    set value(v) { current = type === 'range' ? String(Math.min(max, Math.max(min, Number(v)))) : String(v); }};
}

function page({storage = new Map(), defaults = {}, confirmAnswer = true, brokenStorage = false, server = null, signalTimeout = ms => AbortSignal.timeout(ms)} = {}) {
  const controls = [
    control('robotM', {value: defaults.robotM ?? 80, max: 160}),
    control('evShare', {value: defaults.evShare ?? 5, max: 15}),
    control('batYear', {type: 'select', options: [{value: '2030'}, {value: '2035', selected: true}, {value: '2040'}]}),
    control('batCarM', {type: 'number', value: 80, min: 20, max: 150}),
    control('bc-lg-ev', {type: 'number', value: 8, max: 100}),
    control('riseBasePrice', {type:'text',money:true,value:11175,min:1,max:1000000,step:1}),
    control('chinaBasePrice', {type:'text',money:true,value:8335,min:1,max:1000000,step:1}),
    control('bc-lg-cap', {type:'text',money:true,value:82.25,min:.01,max:10000,step:.01}),
    control('bg-skon-cap', {type:'text',money:true,value:25.3,min:.01,max:10000,step:.01}),
    control('humnUnits', {value: 100, max: 120}),
    control('terPE', {value: 20, max: 40}),
    control('aiInference', {type: 'number', value: defaults.aiInference ?? 4000, max: 100000}),
    control('aiPaidRatio', {type: 'number', value: 100, min: 1, max: 100}),
    control('aiFixed', {type: 'number', value: 5, max: 100})
  ];
  const elements = new Map(controls.map(c => [c.id, c]));
  const listeners = {};
  const on = target => (type, fn) => { (target.listeners[type] ||= []).push(fn); };
  const generic = id => {
    const node = {id, textContent: '', value: '', hidden: false, open: false, listeners: {}, children: [], dataset: {}, attributes: {},
      showModal() { this.open = true; }, close() { this.open = false; }, focus() {},
      append(...kids) { this.children.push(...kids); }, replaceChildren(...kids) { this.children = kids; },
      setAttribute(k, v) { this.attributes[k] = v; }, closest() { return null; }};
    node.addEventListener = on(node);
    return node;
  };
  const el = id => { if (!elements.has(id)) elements.set(id, generic(id)); return elements.get(id); };
  const button = (attr, key) => {
    const b = {dataset: {[attr]: key}, active: key === 'base'};
    b.classList = {toggle: (name, on) => { b.active = on; }};
    return b;
  };
  const presetAttrs = {'[data-preset]': 'preset', '[data-battery-preset]': 'batteryPreset', '[data-humn-preset]': 'humnPreset', '[data-ai-preset]': 'aiPreset'};
  const presetButtons = Object.fromEntries(Object.entries(presetAttrs).map(([sel, attr]) => [sel, ['low', 'base', 'high'].map(k => button(attr, k))]));
  const confirms = [],leave=[],windowEvents={};
  const queueKey=(scope,repo)=>"pending:"+scope+":"+repo;
  let notifications=0;
  const timers = new Map();
  let timerId = 0;
  const renders = {count: 0};
  const context = vm.createContext({
    pageLeave:{register:handler=>leave.push(handler),notifySyncState:()=>{notifications++;},
      markPending:(scope,repo)=>{storage.set(queueKey(scope,repo),"1");},
      clearPending:(scope,repo)=>{storage.delete(queueKey(scope,repo));},
      hasPending:(scope,repo)=>storage.has(queueKey(scope,repo))},
    navigator:{onLine:true},
    el, ids: ['robotM', 'evShare'], batteryInputs: ['batYear', 'batCarM','riseBasePrice','chinaBasePrice'], companyInputIds: ['bc-lg-ev','bc-lg-cap'], groupInputIds: ['bg-skon-cap'], humnControlIds: ['humnUnits'], terControlIds: ['terPE'], aiControlIds: ['aiInference', 'aiPaidRatio', 'aiFixed'],
    sdiPresetLabels: {low: '보수적 시나리오', base: '기본 시나리오', high: '낙관적 시나리오'},
    batteryPresetLabels: {low: '보수적 가정', base: '기본 가정', high: '낙관적 가정'},
    humnPresetLabels: {low: '보수적 시나리오', base: '기본 시나리오', high: '낙관적 시나리오'},
    aiPresetLabels: {low: '고사용량 원가', base: '기준 원가', high: '효율화 원가'},
    render() { renders.count++; }, renderHumn() {}, renderBatteryEtfs() {}, renderAiSubscription() {},
    localStorage: {
      getItem: key => { if (brokenStorage) throw Error('blocked'); return storage.get(key) ?? null; },
      setItem: (key, value) => { if (brokenStorage) throw Error('blocked'); storage.set(key, String(value)); }
    },
    document: {
      hidden: false,
      addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
      querySelector: sel => { const base = sel.replace('.active', ''); return presetButtons[base]?.find(b => b.active) || null; },
      querySelectorAll: sel => sel==='input[data-money]'?controls.filter(c=>c.dataset?.money!==undefined):presetButtons[sel] || [],
      createElement: () => generic('')
    },
    window: {addEventListener(type,fn){(windowEvents[type]??=[]).push(fn);}},
    confirm: message => { confirms.push(message); return confirmAnswer; },
    crypto: {randomUUID: (() => { let n = 0; return () => `id-${++n}`; })()},
    setTimeout: (fn, ms) => { timers.set(++timerId, {fn, ms}); return timerId; }, clearTimeout: id => { timers.delete(id); }, setInterval() {},
    fetch: server ? server.fetch : async () => { throw Error('연결하지 않았는데 GitHub에 요청했다'); },
    AbortSignal: {timeout: signalTimeout}, Date, JSON, Number, String, Object, Array, Set, Map, Error, TextEncoder, TextDecoder, Uint8Array, btoa, atob, URL
  });
  vm.runInContext(repoSecuritySource+'\n'+moneyInputSource+'\n'+source, context);
  const fire = (type, target) => (listeners[type] || []).forEach(fn => fn({target, preventDefault() {}}));
  // 계산기 쪽 입력 처리처럼 프리셋 선택을 풀고 input 이벤트를 보낸다.
  const adjust = (id, value) => {
    el(id).value = value;
    const preset = ['robotM', 'evShare'].includes(id) ? '[data-preset]' : ['batYear', 'batCarM', 'bc-lg-ev'].includes(id) ? '[data-battery-preset]' : id === 'humnUnits' ? '[data-humn-preset]' : id.startsWith('ai') ? '[data-ai-preset]' : null;
    if (preset) presetButtons[preset].forEach(b => { b.active = false; });
    fire('input', el(id));
  };
  const clickPreset = (sel, key) => { presetButtons[sel].forEach(b => { b.active = b.dataset[presetAttrs[sel]] === key; }); fire('click', {closest: () => ({})}); };
  const submit = name => { el('scenarioName').value = name; el('scenarioForm').listeners.submit[0]({preventDefault() {}}); };
  const listAction = (action, index = 0) => {
    const row = el('scenarioList').children[index];
    const btn = row.children[1].children.find(b => b.dataset.scenarioAction === action);
    el('scenarioList').listeners.click[0]({target: {closest: () => btn}});
  };
  const saveFn = vm.runInContext('saveAssumptions', context);
  const settle = async () => { for (let i = 0; i < 100 && vm.runInContext('scenarioSync.busy', context); i++) await new Promise(r => setImmediate(r)); };
  return {context, el, storage, confirms, renders, adjust, clickPreset, submit, listAction, fire, presetButtons, timers, leave,
    // 자동 저장 대기만 실행한다. 동기화 예약은 pendingSync로 확인하고 sync()로 직접 돌린다.
    flush: () => { for (const [id, t] of timers) if (t.fn === saveFn) { timers.delete(id); t.fn(); } },
    windowEvent:type=>(windowEvents[type]||[]).forEach(fn=>fn({})),
    notified:()=>notifications, queued:()=>storage.has(queueKey("scenarios",REPO)), settle,
    pendingSync: () => [...timers.values()].some(t => t.fn !== saveFn),
    // 진행 중인 동기화(저장 창 열기 등)가 끝나기를 기다린 뒤 한 번 더 동기화한다.
    sync: async () => { await settle(); await vm.runInContext('syncScenarios()', context); await settle(); },
    ready: () => vm.runInContext('scenarioSyncReady', context),
    stored: key => JSON.parse(storage.get(key)),
    list: () => el('scenarioList').children.map(row => row.children[0].children[0].textContent)};
}

test('조정한 가정은 다시 열어도 복원되고 바꾸지 않은 값은 새 기본값을 따른다', () => {
  const first = page();
  first.adjust('robotM', 120);
  first.adjust('bc-lg-ev', 12);
  first.flush();
  first.el('batYear').value = '2040';
  first.fire('change', first.el('batYear'));
  assert.deepEqual({...first.stored(CURRENT).values}, {robotM: 120, 'bc-lg-ev': 12, batYear: 2040});
  assert.equal(first.el('saveState').textContent, '조정 3개 · 자동 저장됨');

  const reopened = page({storage: first.storage, defaults: {evShare: 6}});
  assert.equal(reopened.el('robotM').value, '120');
  assert.equal(reopened.el('batYear').value, '2040');
  assert.equal(reopened.el('bc-lg-ev').value, '12');
  assert.equal(reopened.el('evShare').value, '6', '저장하지 않은 입력은 페이지의 새 기본값을 따라야 한다');
  assert.equal(reopened.el('presetLabel').textContent, '직접 조정');
  assert.equal(reopened.el('batteryPresetLabel').textContent, '직접 조정');
  assert.ok(reopened.presetButtons['[data-preset]'].every(b => !b.active));
  assert.ok(reopened.renders.count > 0, '복원 후 다시 계산해야 한다');
});

test('프리셋을 누르면 선택한 프리셋 이름까지 복원한다', () => {
  const first = page();
  first.el('evShare').value = 8;
  first.clickPreset('[data-preset]', 'high');
  const reopened = page({storage: first.storage});
  assert.equal(reopened.el('presetLabel').textContent, '낙관적 시나리오');
  assert.equal(reopened.el('batteryPresetLabel').textContent, '기본 가정');
  assert.equal(reopened.el('evShare').value, '8');
  assert.ok(reopened.presetButtons['[data-preset]'].find(b => b.dataset.preset === 'high').active);
});

test('AI 가정과 원가 프리셋을 저장·복원하고 기본값 갱신을 따른다', () => {
  const first = page();
  first.el('aiInference').value = 7000;
  first.clickPreset('[data-ai-preset]', 'low');
  const reopened = page({storage: first.storage});
  assert.equal(reopened.el('aiInference').value, '7000');
  assert.equal(reopened.el('aiPresetLabel').textContent, '고사용량 원가');
  reopened.adjust('aiPaidRatio', 80); reopened.flush();
  reopened.submit('AI 결제계정 80%');
  assert.deepEqual({...reopened.stored(LIST)[0].values}, {aiInference: 7000, aiPaidRatio: 80});
  const untouched = page({storage: new Map([[CURRENT, JSON.stringify({values: {robotM: 120}, presets: {sdi: '', battery: 'base'}})]]), defaults: {aiInference: 4500}});
  assert.equal(untouched.el('aiInference').value, '4500');
  assert.equal(untouched.el('aiPresetLabel').textContent, '기준 원가');
});

test('AI의 잘못된 입력은 저장하지 않고 옛 시나리오를 불러오면 AI는 기본값으로 돌아간다', () => {
  const h = page({storage: new Map([[LIST, JSON.stringify([{id: 'old', name: '옛 가정', values: {robotM: 100}, presets: {sdi: '', battery: 'base'}, savedAt: ''}])]])});
  h.adjust('aiInference', 7000); h.flush();
  h.adjust('aiInference', ''); h.flush();
  assert.equal(h.stored(CURRENT).values.aiInference, 7000);
  h.el('openSaves').listeners.click[0]();
  h.listAction('load');
  assert.equal(h.el('aiInference').value, '4000');
  assert.equal(h.el('aiPresetLabel').textContent, '기준 원가');
});

test('HUMN 프리셋도 선택한 이름을 복원하고, 직접 조정하면 선택이 풀린다', () => {
  const first = page();
  first.el('humnUnits').value = 120;
  first.clickPreset('[data-humn-preset]', 'high');
  assert.equal(first.stored(CURRENT).presets.humn, 'high');
  const reopened = page({storage: first.storage});
  assert.equal(reopened.el('humnPresetLabel').textContent, '낙관적 시나리오');
  assert.equal(reopened.el('presetLabel').textContent, '기본 시나리오');
  assert.equal(reopened.el('humnUnits').value, '120');
  assert.ok(reopened.presetButtons['[data-humn-preset]'].find(b => b.dataset.humnPreset === 'high').active);

  reopened.adjust('humnUnits', 60); reopened.flush();
  assert.equal(reopened.stored(CURRENT).presets.humn, '');
  assert.equal(page({storage: reopened.storage}).el('humnPresetLabel').textContent, '직접 조정');
});

test('HUMN 프리셋 이전 저장본은 HUMN 입력이 기본값일 때만 기본 시나리오로 연다', () => {
  const untouched = page({storage: new Map([[CURRENT, JSON.stringify({values: {robotM: 120}, presets: {sdi: '', battery: 'base'}, savedAt: '2026-09-01T00:00:00.000Z'})]])});
  assert.equal(untouched.el('humnPresetLabel').textContent, '기본 시나리오');
  assert.ok(untouched.presetButtons['[data-humn-preset]'].find(b => b.dataset.humnPreset === 'base').active);

  const adjusted = page({storage: new Map([[CURRENT, JSON.stringify({values: {humnUnits: 60}, presets: {sdi: '', battery: 'base'}, savedAt: '2026-09-01T00:00:00.000Z'})]])});
  assert.equal(adjusted.el('humnPresetLabel').textContent, '직접 조정');
  assert.ok(adjusted.presetButtons['[data-humn-preset]'].every(b => !b.active));
});

test('입력 중인 빈칸이나 범위 밖 값은 저장하지 않고 직전 값을 유지한다', () => {
  const h = page();
  h.adjust('batCarM', 90); h.flush();
  h.adjust('batCarM', ''); h.flush();
  assert.equal(h.stored(CURRENT).values.batCarM, 90);
  h.adjust('batCarM', 5); h.flush();
  assert.equal(h.stored(CURRENT).values.batCarM, 90);
  const reopened = page({storage: h.storage});
  assert.equal(reopened.el('batCarM').value, '90');
});

test('시나리오의 쉼표 금액은 숫자로 저장·동기화·복원하고 범위·간격 오류는 직전 값을 지킨다', async () => {
  const server=githubServer(),h=page({storage:connectedStorage(),server});await h.ready();
  assert.equal(h.el('riseBasePrice').value,'11,175');
  h.adjust('riseBasePrice','12,345');h.adjust('bc-lg-cap','1,234.56');h.adjust('bg-skon-cap','2,345.67');h.flush();
  const expected={riseBasePrice:12345,'bc-lg-cap':1234.56,'bg-skon-cap':2345.67};
  for(const [id,value] of Object.entries(expected))assert.equal(h.stored(CURRENT).values[id],value);
  h.submit('예시 금액');await h.sync();
  for(const [id,value] of Object.entries(expected)){
    assert.equal(h.stored(LIST)[0].values[id],value);
    assert.equal(server.data().current.values[id],value);
  }
  for(const raw of ['0','1,000,001','12,345.6','1e3','잘못된 금액']){
    h.el('riseBasePrice').value=raw;h.fire('change',h.el('riseBasePrice'));
    assert.equal(h.stored(CURRENT).values.riseBasePrice,12345,raw);
    assert.ok(h.el('riseBasePrice').validationMessage,raw);
  }
  const reopened=page({storage:h.storage});
  assert.equal(reopened.el('riseBasePrice').value,'12,345');
  assert.equal(reopened.el('bc-lg-cap').value,'1,234.56');
  assert.equal(reopened.el('bg-skon-cap').value,'2,345.67');
});

test('범위·간격을 벗어난 옛 금액은 기본값으로 복원하고 오류 상태를 지운다',()=>{
  const storage=new Map([[CURRENT,JSON.stringify({values:{riseBasePrice:1000001,'bc-lg-cap':-1,'bg-skon-cap':1.001}})]]);
  const h=page({storage});
  for(const [id,value] of [['riseBasePrice','11,175'],['bc-lg-cap','82.25'],['bg-skon-cap','25.3']]){
    assert.equal(h.el(id).value,value);assert.equal(h.el(id).validationMessage,'');
  }
});

test('저장된 값이 현재 입력 범위를 벗어나면 기본값으로 연다', () => {
  const storage = new Map([[CURRENT, JSON.stringify({values: {batCarM: 999, batYear: 2050, robotM: 'x'}, presets: {sdi: 'base', battery: 'base'}})]]);
  const h = page({storage});
  assert.equal(h.el('batCarM').value, '80');
  assert.equal(h.el('batYear').value, '2035');
  assert.equal(h.el('robotM').value, '80');
});

test('이름을 붙여 저장하고 불러오고 덮어쓰고 삭제한다', () => {
  const h = page();
  h.submit('   ');
  assert.equal(h.el('savesStatus').textContent, '저장할 이름을 입력하세요.');
  assert.equal(h.storage.get(LIST), undefined);

  h.adjust('robotM', 150); h.adjust('humnUnits', 60); h.flush();
  h.submit('로봇 낙관');
  assert.deepEqual(h.list(), ['로봇 낙관']);
  assert.deepEqual({...h.stored(LIST)[0].values}, {robotM: 150, humnUnits: 60});

  h.adjust('robotM', 40); h.adjust('humnUnits', 100); h.flush();
  h.submit('로봇 보수');
  assert.deepEqual(h.list(), ['로봇 보수', '로봇 낙관']);
  assert.deepEqual({...h.stored(LIST)[0].values}, {robotM: 40});

  h.adjust('robotM', 70); h.flush();
  h.submit('로봇 낙관');
  assert.equal(h.confirms.length, 1, '같은 이름은 덮어쓰기 전에 묻는다');
  assert.deepEqual(h.list(), ['로봇 낙관', '로봇 보수']);
  assert.deepEqual({...h.stored(LIST)[0].values}, {robotM: 70});
  assert.equal(h.stored(LIST)[0].id, 'id-1', '덮어써도 같은 저장본으로 남는다');

  h.adjust('humnUnits', 30); h.flush();
  h.listAction('load', 1);
  assert.equal(h.confirms.length, 2, '저장본에 없는 조정값이 있으면 불러오기 전에 묻는다');
  assert.equal(h.el('robotM').value, '40');
  assert.equal(h.el('humnUnits').value, '100');
  assert.deepEqual({...h.stored(CURRENT).values}, {robotM: 40});
  assert.equal(h.el('savesDialog').open, false);

  h.listAction('delete', 1);
  assert.deepEqual(h.list(), ['로봇 낙관']);
  assert.equal(h.stored(LIST).length, 1);
});

test('저장 목록에 없는 조정값을 바꾸기 전에 묻고, 취소하면 그대로 둔다', () => {
  const storage = new Map([[LIST, JSON.stringify([{id: 'a', name: '저장본', savedAt: '', values: {robotM: 10}, presets: {sdi: '', battery: 'base'}}])]]);
  const h = page({storage, confirmAnswer: false});
  h.el('openSaves').listeners.click[0]();
  h.adjust('robotM', 120); h.flush();
  h.listAction('load');
  assert.equal(h.confirms.length, 1);
  assert.equal(h.el('robotM').value, '120');
  h.el('resetAssumptions').listeners.click[0]();
  assert.equal(h.el('robotM').value, '120');
});

test('기본값으로 되돌리면 모든 조정과 프리셋 표시가 처음으로 돌아간다', () => {
  const h = page();
  h.adjust('robotM', 120); h.adjust('batYear', '2030'); h.flush();
  h.submit('보관');
  h.el('resetAssumptions').listeners.click[0]();
  assert.equal(h.confirms.length, 0, '저장본에 있는 조정값이면 묻지 않는다');
  assert.equal(h.el('robotM').value, '80');
  assert.equal(h.el('batYear').value, '2035');
  assert.equal(h.el('presetLabel').textContent, '기본 시나리오');
  assert.equal(h.el('batteryPresetLabel').textContent, '기본 가정');
  assert.equal(h.el('humnPresetLabel').textContent, '기본 시나리오');
  assert.deepEqual({...h.stored(CURRENT).values}, {});
  assert.equal(h.el('saveState').textContent, '기본값');
});

test('저장 기록이 깨졌거나 저장소를 쓸 수 없어도 기본값으로 연다', () => {
  const broken = page({storage: new Map([[CURRENT, '{bad'], [LIST, '"x"']])});
  assert.equal(broken.el('robotM').value, '80');
  assert.equal(broken.el('saveState').textContent, '기본값');

  const blocked = page({brokenStorage: true});
  blocked.adjust('robotM', 120); blocked.flush();
  assert.equal(blocked.el('saveState').textContent, '이 기기에 저장 안 됨');
  assert.match(blocked.el('currentSummary').textContent, /저장할 수 없습니다/);
});

// ── 기기 간 동기화 (메인 플래너에서 연결한 비공개 데이터 저장소의 etf-planner-scenarios.json) ──
const T1 = '2026-09-01T00:00:00.000Z', T2 = '2026-09-02T00:00:00.000Z', T3 = '2026-09-03T00:00:00.000Z';
const saved = (values, savedAt, presets = {sdi: '', battery: 'base'}) => ({values, presets, savedAt});
const scenario = (id, name, savedAt, values = {robotM: 10}) => ({id, name, savedAt, values, presets: {sdi: '', battery: 'base'}});
const remoteFile = ({current = null, scenarios = [], deleted = {}} = {}) => ({version: 1, current, scenarios, deleted});
const TIMEOUT_MESSAGE = 'GitHub 응답이 늦어 동기화를 멈췄습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.';
function fakeDeadlines() {
  const controllers = [];
  return {timeout(ms) { assert.equal(ms, 30000); const controller = new AbortController(); controllers.push(controller); return controller.signal; },
    expire(name = 'TimeoutError') { controllers.at(-1).abort(new DOMException('가상 요청 중단', name)); }};
}
const untilAborted = signal => new Promise((resolve, reject) => {
  if (signal.aborted) reject(signal.reason);
  else signal.addEventListener('abort', () => reject(signal.reason), {once: true});
});

test('끝나지 않는 시나리오 요청은 30초 제한으로 busy를 풀고 다음 동기화를 허용한다', async () => {
  const deadlines = fakeDeadlines(), server = githubServer(), fetch = server.fetch;
  server.fetch = (url, options) => untilAborted(options.signal);
  const h = page({server, storage: connectedStorage(), signalTimeout: deadlines.timeout});
  assert.equal(vm.runInContext('scenarioSync.busy', h.context), true);
  deadlines.expire();
  await h.ready();
  assert.equal(h.el('scenarioSyncError').textContent, TIMEOUT_MESSAGE);
  assert.equal(vm.runInContext('scenarioSync.busy', h.context), false);
  server.fetch = fetch; h.context.fetch = server.fetch;
  await h.sync();
  assert.ok(server.requests > 0);
  assert.match(h.el('scenarioSyncStatus').textContent, /^동기화 완료/);
});

test('시나리오 fetch와 본문의 TypeError는 원문 대신 네트워크 안내만 표시한다', async () => {
  for (const phase of ['fetch', 'json', 'text']) {
    const server = githubServer(), original = server.fetch;
    server.fetch = async (url, options) => {
      const fail = () => { throw new TypeError('가상 비밀 synthetic-secret /repos/me/data'); };
      if (phase === 'fetch') return fail();
      if (phase === 'json') return {...reply(200, null), json: fail};
      if (options.headers.Accept === 'application/vnd.github.raw+json') return {...reply(200, ''), text: fail};
      if (new URL(url).pathname === FILE) return reply(200, {sha: 'sha-1'});
      return original(url, options);
    };
    const h = page({server, storage: connectedStorage()});
    await h.ready();
    assert.equal(h.el('scenarioSyncError').textContent, '네트워크 연결을 확인해 주세요.', phase);
    assert.equal(vm.runInContext('scenarioSync.busy', h.context), false, phase);
  }
});

test('시나리오 JSON·raw 본문을 읽는 중에도 제한 신호와 시간 초과 문구를 유지한다', async () => {
  for (const method of ['json', 'text']) {
    const deadlines = fakeDeadlines(), server = githubServer(), original = server.fetch;
    let reading;
    const started = new Promise(resolve => { reading = resolve; });
    server.fetch = async (url, options) => {
      const body = () => { reading(); return untilAborted(options.signal); };
      if (method === 'json') return {...reply(200, null), json: body};
      if (options.headers.Accept === 'application/vnd.github.raw+json') return {...reply(200, ''), text: body};
      if (new URL(url).pathname === FILE) return reply(200, {sha: 'sha-1'});
      return original(url, options);
    };
    const h = page({server, storage: connectedStorage(), signalTimeout: deadlines.timeout});
    await started;
    assert.equal(vm.runInContext('scenarioSync.busy', h.context), true);
    deadlines.expire(method === 'json' ? 'AbortError' : 'TimeoutError');
    await h.ready();
    assert.equal(h.el('scenarioSyncError').textContent, TIMEOUT_MESSAGE, method);
    assert.equal(vm.runInContext('scenarioSync.busy', h.context), false, method);
  }
});

test('시나리오 요청은 호출자의 신호·헤더를 보존하고 redirect를 추가하지 않는다', async () => {
  const controller = new AbortController(), server = githubServer();
  let received;
  server.fetch = async (url, options) => { received = options; return reply(200, {private: true}); };
  const h = page({server, signalTimeout: () => assert.fail('호출자 신호가 있으면 기본 제한을 만들지 않는다')});
  await h.ready();
  h.context.callerSignal = controller.signal;
  const response = await vm.runInContext(`scenarioGh({repo:'me/data',token:'test-token'},'/repos/me/data',{signal:callerSignal,headers:{Accept:'application/custom'}})`, h.context);
  assert.equal(received.signal, controller.signal);
  assert.equal(received.headers.Accept, 'application/custom');
  assert.equal(received.headers.Authorization, 'Bearer test-token');
  assert.equal(received.headers['X-GitHub-Api-Version'], '2022-11-28');
  assert.equal(received.cache, 'no-store');
  assert.equal(Object.hasOwn(received, 'redirect'), false);
  assert.deepEqual(await response.json(), {private: true});
});

test('시나리오 PUT 반영 후 응답이 멈춰도 다음 동기화의 409·422를 재병합해 회복한다', async () => {
  for (const staleStatus of [409, 422]) {
    const deadlines = fakeDeadlines(), server = githubServer({remote: remoteFile({scenarios: [scenario('b', '보수', T1)]}), staleStatus}), original = server.fetch;
    let committed;
    const written = new Promise(resolve => { committed = resolve; });
    let hang = true;
    server.fetch = async (url, options) => {
      const response = await original(url, options);
      if (options.method === 'PUT' && hang) { hang = false; committed(); return untilAborted(options.signal); }
      return response;
    };
    const h = page({server, storage: connectedStorage({[LIST]: [scenario('a', '낙관', T2)]}), signalTimeout: deadlines.timeout});
    await written;
    assert.deepEqual(server.data().scenarios.map(s => s.id), ['a', 'b']);
    deadlines.expire();
    await h.ready();
    assert.equal(h.el('scenarioSyncError').textContent, TIMEOUT_MESSAGE);
    assert.equal(vm.runInContext('scenarioSync.busy', h.context), false);
    h.adjust('robotM', 120); h.flush();
    server.beforePut = () => { server.file = {sha: 'sha-other', text: JSON.stringify({...server.data(), scenarios: [scenario('c', '다른 기기', T3), ...server.data().scenarios]})}; };
    await h.sync();
    assert.equal(server.puts.length, 3);
    assert.equal(server.puts[1].sha, 'sha-2');
    assert.equal(server.puts[2].sha, 'sha-other');
    assert.deepEqual(server.data().scenarios.map(s => s.id), ['c', 'a', 'b']);
    assert.equal(server.data().current.values.robotM, 120);
    assert.equal(vm.runInContext('scenarioSync.busy', h.context), false);
    assert.match(h.el('scenarioSyncStatus').textContent, /^동기화 완료/);
  }
});

test('연결하지 않은 기기는 GitHub에 요청하지 않고 연결 방법을 안내한다', async () => {
  const h = page();
  await h.ready();
  h.adjust('robotM', 120); h.flush();
  assert.equal(h.pendingSync(), false);
  assert.equal(h.el('scenarioSyncStatus').textContent, '연결 안 됨');
  assert.equal(h.el('scenarioSyncOff').hidden, false);
  assert.equal(h.el('scenarioSyncNow').hidden, true);
  assert.equal(h.el('saveState').textContent, '조정 1개 · 자동 저장됨');
});

test('처음 연결하면 이 기기의 현재 조정값과 저장본을 저장소에 새로 올린다', async () => {
  const server = githubServer();
  const h = page({server, storage: connectedStorage({[CURRENT]: saved({robotM: 120}, T1), [LIST]: [scenario('a', '낙관', T1)]})});
  await h.ready();
  assert.equal(server.puts.length, 1);
  assert.equal(server.puts[0].sha, undefined);
  // HUMN 프리셋 이전 조정값은 HUMN 입력이 기본값이면 기본 시나리오로 올린다. 저장본은 받은 그대로 둔다.
  assert.deepEqual(server.data(), remoteFile({current: saved({robotM: 120}, T1, {sdi: '', battery: 'base', humn: 'base', ai: 'base'}), scenarios: [scenario('a', '낙관', T1)]}));
  assert.match(h.el('scenarioSyncStatus').textContent, /^동기화 완료/);
  assert.equal(h.el('saveState').textContent, '조정 1개 · 동기화됨');
  assert.equal(h.el('scenarioSyncRepo').textContent, REPO);
});

test('다른 기기에서 나중에 바꾼 조정값을 화면에 가져오고 저장본은 합친다', async () => {
  const server = githubServer({remote: remoteFile({current: saved({robotM: 40, humnUnits: 60}, T2, {sdi: 'high', battery: 'base'}), scenarios: [scenario('b', '보수', T2)]})});
  const h = page({server, storage: connectedStorage({[CURRENT]: saved({robotM: 120}, T1), [LIST]: [scenario('a', '낙관', T1)]})});
  await h.ready();
  assert.equal(h.el('robotM').value, '40');
  assert.equal(h.el('humnUnits').value, '60');
  assert.equal(h.el('presetLabel').textContent, '낙관적 시나리오');
  assert.equal(h.stored(CURRENT).savedAt, T2, '가져온 조정값은 다른 기기의 변경 시각을 유지한다');
  assert.deepEqual(h.stored(LIST).map(s => s.name), ['보수', '낙관']);
  assert.deepEqual(server.data().scenarios.map(s => s.id), ['b', 'a']);
  assert.deepEqual(server.data().current.values, {humnUnits: 60, robotM: 40});
});

test('숫자 칸을 입력하는 중이면 다른 기기의 새 조정값은 칸에서 나올 때까지 적용하지 않는다', async () => {
  // 이미 직접 조정 중(프리셋 선택 없음)이라 칸을 비워도 바뀐 것이 없다. 프리셋이 선택돼 있었다면 선택이 풀리며 이 기기가 더 새 값이 된다.
  const direct = {sdi: '', battery: ''};
  const server = githubServer({remote: remoteFile({current: saved({batCarM: 90}, T1, direct)})});
  const h = page({server, storage: connectedStorage({[CURRENT]: saved({batCarM: 90}, T1, direct)})});
  await h.ready();
  const doc = vm.runInContext('document', h.context);
  doc.activeElement = h.el('batCarM'); h.adjust('batCarM', ''); h.flush();
  assert.equal(h.stored(CURRENT).savedAt, T1, '빈칸은 저장하지 않아 이 기기 변경 시각이 그대로다');
  server.file = {sha: 'sha-other', text: JSON.stringify(remoteFile({current: saved({batCarM: 120}, T2, direct)}))};
  await h.sync();
  assert.equal(h.el('batCarM').value, '', '입력 중인 칸을 다른 기기 값으로 다시 채우지 않는다');
  assert.equal(h.el('scenarioSyncStatus').textContent, '입력 중 · 끝나면 동기화');
  assert.equal(h.stored(CURRENT).values.batCarM, 90);assert.equal(server.puts.length, 0);
  doc.activeElement = h.el('robotM'); h.fire('focusout', h.el('batCarM'));
  assert.ok(h.pendingSync(), '슬라이더로 옮기면 입력이 끝난 것으로 보고 이어서 동기화한다');
  await h.sync();
  assert.equal(h.el('batCarM').value, '120');assert.equal(h.stored(CURRENT).savedAt, T2);
  assert.match(h.el('scenarioSyncStatus').textContent, /^동기화 완료/);
});

test('이 기기에서 나중에 바꾼 조정값은 저장소에 올리고 다른 기기의 저장본은 지우지 않는다', async () => {
  const server = githubServer({remote: remoteFile({current: saved({robotM: 40}, T1), scenarios: [scenario('b', '보수', T1)]})});
  const h = page({server, storage: connectedStorage({[CURRENT]: saved({robotM: 120}, T2)})});
  await h.ready();
  assert.equal(h.el('robotM').value, '120');
  assert.deepEqual(server.data().current, saved({robotM: 120}, T2, {sdi: '', battery: 'base', humn: 'base', ai: 'base'}));
  assert.deepEqual(server.data().scenarios.map(s => s.id), ['b']);
  assert.deepEqual(h.stored(LIST).map(s => s.id), ['b']);
});

test('열어 보기만 한 기기는 다른 기기의 조정값을 기본값으로 덮어쓰지 않는다', async () => {
  const server = githubServer({remote: remoteFile({current: saved({robotM: 40}, T1)})});
  const h = page({server, storage: connectedStorage()});
  h.el('openSaves').listeners.click[0]();  // 첫 동기화가 끝나기 전에 저장 창을 연다
  h.clickPreset('[data-preset]', 'base');
  await h.ready();
  assert.equal(h.el('robotM').value, '40');
  assert.equal(server.puts.length, 0);
  assert.equal(h.stored(CURRENT).savedAt, T1);
});

test('조정값을 바꾸면 잠시 뒤 동기화하고, 바뀐 것이 없으면 다시 쓰지 않는다', async () => {
  const server = githubServer({remote: remoteFile()});
  const h = page({server, storage: connectedStorage()});
  await h.ready();
  assert.equal(server.puts.length, 0);
  h.adjust('robotM', 120); h.flush();
  assert.equal(h.pendingSync(), true);
  assert.equal(h.el('saveState').textContent, '조정 1개 · 동기화 대기', '올리기 전에는 동기화됨으로 보이지 않는다');
  assert.equal([...h.timers.values()].find(t => t.ms >= 1000)?.ms, 5000, '슬라이더를 움직이는 동안 커밋이 쌓이지 않게 모아서 올린다');
  await h.sync();
  assert.equal(server.puts.length, 1);
  assert.deepEqual(server.data().current.values, {robotM: 120});
  assert.equal(h.el('saveState').textContent, '조정 1개 · 동기화됨');
  await h.sync();
  assert.equal(server.puts.length, 1);
});

test('이름 붙인 저장본과 삭제가 다른 기기로 전파되고 삭제한 저장본은 되살아나지 않는다', async () => {
  const server = githubServer({remote: remoteFile({scenarios: [scenario('a', '낙관', T1)]})});
  const phone = page({server, storage: connectedStorage()});
  await phone.ready();
  phone.adjust('robotM', 150); phone.flush();
  phone.submit('로봇 1.5억');
  assert.equal(phone.pendingSync(), true);
  await phone.sync();
  assert.deepEqual(server.data().scenarios.map(s => s.name), ['로봇 1.5억', '낙관']);

  // PC는 예전 목록(낙관)을 들고 있다가 휴대폰에서 지운 기록을 받는다.
  const pc = page({server, storage: connectedStorage({[LIST]: [scenario('a', '낙관', T1)]})});
  await pc.ready();
  pc.el('openSaves').listeners.click[0]();
  await pc.ready();
  pc.listAction('delete', pc.list().indexOf('낙관'));
  assert.ok(pc.stored(DELETED).a);
  await pc.sync();
  assert.deepEqual(server.data().scenarios.map(s => s.name), ['로봇 1.5억']);
  assert.ok(server.data().deleted.a);

  await phone.sync();
  assert.deepEqual(phone.stored(LIST).map(s => s.name), ['로봇 1.5억'], '휴대폰에서도 지워진다');
  assert.equal(server.puts.length, 2, '지운 저장본을 다시 올리지 않는다');
});

test('올리는 사이 다른 기기가 먼저 저장하면(409) 다시 읽어 합친 뒤 올린다', async () => {
  const server = githubServer({remote: remoteFile({scenarios: [scenario('b', '보수', T1)]})});
  server.beforePut = () => {
    server.file = {sha: 'sha-other', text: JSON.stringify(remoteFile({scenarios: [scenario('c', '다른 기기', T3), scenario('b', '보수', T1)]}))};
  };
  const h = page({server, storage: connectedStorage({[LIST]: [scenario('a', '낙관', T2)]})});
  await h.ready();
  assert.equal(server.puts.length, 2);
  assert.equal(server.puts[1].sha, 'sha-other');
  assert.deepEqual(server.data().scenarios.map(s => s.id), ['c', 'a', 'b']);
  assert.match(h.el('scenarioSyncStatus').textContent, /^동기화 완료/);
});

test('공개 저장소나 알 수 없는 파일에는 올리지 않고 이 기기 기록을 지킨다', async () => {
  const pub = githubServer({isPrivate: false});
  const a = page({server: pub, storage: connectedStorage({[LIST]: [scenario('a', '낙관', T1)]})});
  await a.ready();
  assert.equal(pub.puts.length, 0);
  assert.equal(a.el('scenarioSyncStatus').textContent, '동기화 오류 · 이 기기에는 저장됨');
  assert.match(a.el('scenarioSyncError').textContent, /공개 저장소/);
  assert.equal(a.el('saveState').textContent, '기본값 · 동기화 오류');

  const broken = githubServer({raw: 'not json'});
  const b = page({server: broken, storage: connectedStorage({[LIST]: [scenario('a', '낙관', T1)]})});
  await b.ready();
  assert.equal(broken.puts.length, 0);
  assert.match(b.el('scenarioSyncError').textContent, /덮어쓰지 않았습니다/);
  assert.deepEqual(b.stored(LIST).map(s => s.id), ['a']);
});

test('한글 이름이 저장소를 거쳐도 그대로 돌아온다', async () => {
  const server = githubServer();
  const a = page({server, storage: connectedStorage()});
  await a.ready();
  a.adjust('robotM', 150); a.flush();
  a.submit('로봇 1억 대 · 낙관 🚀');
  await a.sync();
  const b = page({server, storage: connectedStorage()});
  await b.ready();
  assert.deepEqual(b.stored(LIST).map(s => s.name), ['로봇 1억 대 · 낙관 🚀']);
  assert.equal(b.el('robotM').value, '150');
});

test('시나리오는 자동 저장 타이머를 확정한 뒤 기존 동기화로 올리며 입력 칸을 강제 확정하지 않는다',async()=>{
  const server=githubServer(),h=page({server,storage:connectedStorage()});await h.ready();
  assert.equal(h.leave.length,1);const [handler]=h.leave;assert.equal(handler.pending(),false);
  h.adjust('aiInference',6000);h.context.document.activeElement=h.el('aiInference');
  h.el('aiInference').blur=()=>assert.fail('이동 대기는 blur하지 않는다');
  assert.equal(handler.pending(),true);assert.equal(h.storage.has(CURRENT),false);
  await handler.flush();
  assert.equal(h.stored(CURRENT).values.aiInference,6000);assert.equal(server.data().current.values.aiInference,6000);
  assert.equal(server.puts.length,1);assert.equal(handler.pending(),false);assert.equal(h.confirms.length,0);
});

test('연결하지 않은 시나리오도 이동 전에 자동 저장 타이머의 기기 기록은 저장한다',async()=>{
  const h=page();await h.ready();h.adjust('robotM',120);
  assert.equal(h.leave[0].pending(),true);await h.leave[0].flush();
  assert.equal(h.stored(CURRENT).values.robotM,120);assert.equal(h.leave[0].pending(),false);
});

test('시나리오의 동기화 예약·진행 중 요청을 기다리고 중복 업로드하지 않는다',async()=>{
  const server=githubServer(),request=server.fetch;let hold=false,release;
  server.fetch=async(url,options)=>{
    if(hold&&options?.method==='PUT'){hold=false;await new Promise(resolve=>release=resolve);}return request(url,options);
  };
  const h=page({server,storage:connectedStorage()});await h.ready();h.adjust('robotM',120);h.flush();
  assert.equal(h.leave[0].pending(),true);hold=true;const work=vm.runInContext('syncScenarios()',h.context);
  for(let i=0;i<100&&!release;i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(release);
  let finished=false;const leaving=h.leave[0].flush().then(()=>finished=true);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false);
  release();await work;await leaving;
  assert.equal(server.puts.length,1);assert.equal(server.data().current.values.robotM,120);assert.equal(h.leave[0].pending(),false);
});

test('시나리오의 입력 중 적용 대기·오류는 타이머·busy가 있어도 이동을 기다리지 않는다',async()=>{
  for(const state of ['typing','error']){
    const h=page();await h.ready();h.adjust('robotM',120);
    vm.runInContext(`scenarioSync.state='${state}';scenarioSync.waitTyping=${state==='typing'};scenarioSync.timer=999;scenarioSync.busy=true`,h.context);
    assert.equal(h.leave[0].pending(),false,state);
  }
});

test('진행 중인 시나리오 동기화가 오류·입력 대기로 끝나면 이동 flush가 다시 요청하지 않는다',async()=>{
  for(const state of ['error','typing']){
    const server=githubServer(),request=server.fetch;let hold=false,release;
    server.fetch=async(url,options)=>{
      if(hold&&new URL(url).pathname===FILE){hold=false;await new Promise(resolve=>release=resolve);
        if(state==='error')return reply(500,{message:'synthetic failure'});
      }
      return request(url,options);
    };
    const h=page({server,storage:connectedStorage()});await h.ready();h.adjust('robotM',120);h.flush();
    if(state==='typing'){
      server.file={sha:'remote-newer',text:JSON.stringify({version:1,current:{values:{robotM:140},presets:{},savedAt:'2099-01-01T00:00:00Z'},scenarios:[],deleted:{}})};
      h.context.document.activeElement=h.el('aiInference');
    }
    hold=true;const work=vm.runInContext('syncScenarios()',h.context);
    for(let i=0;i<100&&!release;i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(release);
    const leaving=h.leave[0].flush();release();await work;await leaving;
    assert.equal(vm.runInContext('scenarioSync.state',h.context),state);
    assert.equal(server.puts.length,0);assert.equal(h.leave[0].pending(),false);
  }
});

test('시나리오 화면 숨김은 입력을 즉시 기기에 저장하고 pagehide와 한 번만 keepalive로 올린다',async()=>{
  const server=githubServer(),h=page({server,storage:connectedStorage()}); await h.ready();
  h.adjust('robotM',120);
  assert.equal(h.leave[0].dirty(),true);assert.equal(h.storage.has(CURRENT),false);
  h.context.document.hidden=true;h.fire('visibilitychange');h.windowEvent('pagehide');
  assert.equal(h.stored(CURRENT).values.robotM,120);assert.equal(h.queued(),true);
  assert.equal(h.leave[0].syncing(),true);
  await h.settle();h.windowEvent('pagehide');await h.settle();
  assert.deepEqual(server.keepalives,[true]);assert.equal(h.queued(),false);
  assert.equal(h.leave[0].dirty(),false);assert.equal(h.leave[0].syncing(),false);assert.ok(h.notified()>0);
});

test('시나리오 종료 전 업로드가 실패하면 재방문·온라인에서 기존 경로로 재개한다',async()=>{
  const server=githubServer(),request=server.fetch;
  let fail=true;
  server.fetch=(url,options)=>fail&&options?.method==='PUT'?reply(500,{}):request(url,options);
  const h=page({server,storage:connectedStorage()});await h.ready();
  h.adjust('robotM',120);h.windowEvent('pagehide');await h.settle();
  assert.equal(h.stored(CURRENT).values.robotM,120);assert.equal(h.queued(),true);
  assert.equal(h.leave[0].dirty(),false);assert.equal(h.leave[0].syncing(),false);
  fail=false;h.windowEvent('online');await h.settle();
  assert.equal(server.data().current.values.robotM,120);assert.deepEqual(server.keepalives,[false]);assert.equal(h.queued(),false);
  fail=true;h.adjust('robotM',140);h.windowEvent('pagehide');await h.settle();
  assert.equal(h.queued(),true);
  fail=false;const next=page({server,storage:h.storage});await next.ready();
  assert.equal(next.queued(),false);assert.equal(server.data().current.values.robotM,140);
});

test('시나리오 새 가정은 이전 요청이 성공해도 대기 표시를 지우지 않는다',async()=>{
  const server=githubServer(),request=server.fetch;let release;
  server.fetch=async(url,options)=>{
    if(options?.method==='PUT'&&!release)await new Promise(resolve=>release=resolve);
    return request(url,options);
  };
  const h=page({server,storage:connectedStorage()});await h.ready();
  h.context.Date=class extends Date{static now(){return Date.parse('2026-12-14T12:00:00.000Z');}};
  h.adjust('robotM',120);h.windowEvent('pagehide');
  for(let i=0;i<100&&!release;i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(release);
  h.adjust('robotM',140);h.flush();release();await h.settle();
  assert.equal(server.data().current.values.robotM,120);assert.equal(h.queued(),true);
  await h.sync();assert.equal(server.data().current.values.robotM,140);assert.equal(h.queued(),false);
});

test('시나리오 연결이 끊기면 숨김·온라인 이벤트도 이전 설정으로 요청하지 않는다',async()=>{
  const server=githubServer(),h=page({server,storage:connectedStorage()});await h.ready();
  h.adjust('robotM',120);
  h.storage.delete('etf-planner-github-token');
  h.windowEvent('pagehide');h.windowEvent('online');await h.settle();
  assert.equal(h.stored(CURRENT).values.robotM,120);assert.equal(server.puts.length,0);
  assert.equal(h.leave[0].dirty(),false);assert.equal(h.leave[0].syncing(),false);
});

test('시나리오 오프라인 종료는 기기 저장만 하며 연결 복구 시 대기 건을 올린다',async()=>{
  const server=githubServer(),h=page({server,storage:connectedStorage()});await h.ready();
  h.adjust('robotM',120);h.context.navigator.onLine=false;
  h.context.document.hidden=true;h.fire('visibilitychange');h.windowEvent('pagehide');await h.settle();
  assert.equal(h.stored(CURRENT).values.robotM,120);assert.equal(h.queued(),true);
  assert.equal(server.puts.length,0);assert.equal(h.leave[0].dirty(),false);assert.equal(h.leave[0].syncing(),false);
  h.context.navigator.onLine=true;h.windowEvent('online');await h.settle();
  assert.equal(h.queued(),false);assert.equal(server.data().current.values.robotM,120);
});

test('가정 조회 응답보다 먼저 다른 탭이 저장한 최신 로컬 값은 게시·복원까지 유지된다',async()=>{
  const saved=(robotM,savedAt)=>({values:{robotM},presets:{},savedAt});
  const old=saved(100,'2026-01-01T00:00:00.000Z'), remote=saved(105,'2026-01-02T00:00:00.000Z');
  const server=githubServer({remote:{version:1,current:remote,scenarios:[],deleted:{}}}),request=server.fetch;
  let release;
  server.fetch=async(url,options)=>{
    const response=await request(url,options);
    if(!release&&new URL(url).pathname===FILE&&options?.method!=='PUT')await new Promise(resolve=>release=resolve);
    return response;
  };
  const storage=connectedStorage({[CURRENT]:old}),a=page({server,storage});
  for(let i=0;i<100&&!release;i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(release);
  const b=page({storage});b.adjust('robotM',125);b.flush();
  assert.equal(a.stored(CURRENT).values.robotM,125);assert.ok(a.queued());
  release();await a.ready();
  assert.equal(a.stored(CURRENT).values.robotM,125);
  assert.equal(a.el('robotM').value,'125');
  assert.equal(server.data().current.values.robotM,125);
  assert.equal(a.queued(),false);
  assert.equal(page({storage}).el('robotM').value,'125');
});

test('전송 도중 최신 가정을 저장하고 숨겼다 복귀하면 완료 전에 후속 전송을 예약한다',async()=>{
  const server=githubServer(),request=server.fetch;let release;
  server.fetch=async(url,options)=>{
    if(options?.method==='PUT'&&!release)await new Promise(resolve=>release=resolve);
    return request(url,options);
  };
  const h=page({server,storage:connectedStorage()});await h.ready();
  h.adjust('robotM',110);h.flush();
  const sending=vm.runInContext('syncScenarios()',h.context);
  for(let i=0;i<100&&!release;i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(release);
  h.adjust('robotM',125);
  h.context.document.hidden=true;h.fire('visibilitychange');
  h.context.document.hidden=false;h.fire('visibilitychange');
  release();await sending;
  assert.equal(server.data().current.values.robotM,110);
  assert.equal(h.stored(CURRENT).values.robotM,125);
  assert.equal(h.queued(),true);assert.equal(h.pendingSync(),true);
  assert.doesNotMatch(h.el('scenarioSyncStatus').textContent,/완료/);
  for(const [id,t] of [...h.timers]){h.timers.delete(id);t.fn();}
  await h.settle();
  assert.equal(server.puts.length,2);
  assert.equal(server.data().current.values.robotM,125);
  assert.equal(h.queued(),false);assert.match(h.el('scenarioSyncStatus').textContent,/완료/);
});

test('이전 가정 전송이 503으로 끝나도 복귀 때 잡아 둔 최신 변경을 한 번 이어 보낸다',async t=>{
  for(const resume of ['visible','online'])await t.test(resume,async()=>{
    const server=githubServer(),request=server.fetch;
    let release,attempts=0;
    server.fetch=async(url,options)=>{
      if(options?.method==='PUT'&&++attempts===1){
        await new Promise(resolve=>release=resolve);
        return reply(503,{});
      }
      return request(url,options);
    };
    const h=page({server,storage:connectedStorage()});await h.ready();
    h.adjust('robotM',110);h.flush();const sending=vm.runInContext('syncScenarios()',h.context);
    for(let i=0;i<100&&!release;i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(release);
    h.adjust('robotM',125);h.context.document.hidden=true;h.fire('visibilitychange');
    if(resume==='visible'){h.context.document.hidden=false;h.fire('visibilitychange');}
    else h.windowEvent('online');
    release();await sending;
    assert.equal(h.stored(CURRENT).values.robotM,125);assert.ok(h.queued());
    assert.equal(h.pendingSync(),true);assert.doesNotMatch(h.el('scenarioSyncStatus').textContent,/완료/);
    for(const [id,timer] of [...h.timers]){h.timers.delete(id);timer.fn();}
    await h.settle();
    assert.equal(attempts,2);assert.equal(server.data().current.values.robotM,125);assert.equal(h.queued(),false);
  });
});

test('로컬·원격 저장 실패를 따로 표시하고 둘 다 실패한 입력만 메모리 보호로 남긴다',async t=>{
  for(const [device,remote] of [[false,true],[true,true],[true,false]])await t.test(`device=${device}, remote=${remote}`,async()=>{
    const server=githubServer(),request=server.fetch;
    let fail=false;
    server.fetch=(url,options)=>remote&&fail&&options?.method==='PUT'?reply(503,{}):request(url,options);
    const h=page({server,storage:connectedStorage()});await h.ready();
    h.adjust('robotM',95);h.flush();await h.sync();fail=true;
    if(device){
      const put=h.context.localStorage.setItem;
      h.context.localStorage.setItem=(key,value)=>{if(key===CURRENT)throw Error('QuotaExceededError');return put(key,value);};
    }
    h.adjust('robotM',120);h.flush();await h.sync();
    assert.equal(h.stored(CURRENT).values.robotM,device?95:120);
    assert.equal(server.data().current.values.robotM,remote?95:120);
    const status=h.el('scenarioSyncStatus').textContent;
    if(device)assert.doesNotMatch(status,/이 기기에는 저장됨/);
    if(device&&!remote)assert.match(h.el('saveState').textContent,/원격 동기화 완료.*이 기기에 저장 안 됨/);
    if(device&&remote){assert.match(status,/이 기기에 저장 안 됨/);assert.equal(h.leave[0].dirty(),true);}
    else assert.equal(h.leave[0].dirty(),false);
  });
});

test('가정 저장 목록 또는 삭제 표식만 기기에 못 쓴 원격 성공도 두 위치에 알린다',async t=>{
  for(const key of [LIST,DELETED])await t.test(key,async()=>{
    const server=githubServer(),h=page({server,storage:connectedStorage()});await h.ready();
    const set=h.context.localStorage.setItem;
    h.context.localStorage.setItem=(k,v)=>{if(k===key)throw Error('QuotaExceededError');return set(k,v);};
    h.adjust('robotM',120);h.flush();await h.sync();
    assert.equal(h.stored(CURRENT).values.robotM,120);assert.equal(server.data().current.values.robotM,120);
    const text=h.el('scenarioSyncStatus').textContent;
    assert.match(text,/원격 동기화 완료.*이 기기에 저장 안 됨/);
    assert.equal(h.el('saveState').textContent,text);
    assert.equal(h.leave[0].dirty(),false);
  });
});
