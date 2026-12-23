// 세 HTML과 push-sw.js의 로컬 자산 버전을 확인하고 함께 +1 한다.
// 사용: node scripts/bump-asset-version.cjs [--check] [--root <폴더>]
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const files = ['index.html', 'assets.html', 'valuation.html', 'push-sw.js'];

// 검사 대상은 정해진 문법(htmlRefs)과 JS 해석기(workerRefs)로 찾고, 알 수 없는 구조는 건너뛰지 않고 오류로 멈춘다.
// 참조는 정해진 형식으로만 적는다. 브라우저의 주소 해석을 흉내 내 로컬인지 추측하지 않고, 모르는 표기는 빼지 않고 오류로 멈춘다(놓친 참조는 옛 캐시로 남는다).
// 1. 로컬 css·js: src="js/이름.js?v=숫자", href="css/이름.css?v=숫자" (서비스 워커는 "js/이름.js?v=숫자")
// 2. 외부 출처: https://호스트/…, http://호스트/…, //호스트/… (호스트는 소문자 그대로, 배포 호스트는 제외)
// 3. link의 아이콘·매니페스트: 로컬 .svg·.png·.ico·.webmanifest
const siteHost = 'oax2310-blip.github.io';
const local = {src: /^(js(?:\/[\w-][\w.-]*)*\/[\w-][\w.-]*\.js\?v=)(\d+)$/, href: /^(css(?:\/[\w-][\w.-]*)*\/[\w-][\w.-]*\.css\?v=)(\d+)$/};
const asset = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:svg|png|ico|webmanifest)(?:\?v=\w+)?$/;
const external = value => {
  const host = /^(?:https?:)?\/\/([a-z\d-]+(?:\.[a-z\d-]+)+)(?:[\/?#][^\s"\\]*)?$/.exec(value)?.[1];
  return !!host && host !== siteHost;
};
// 주소 하나를 판정한다. at은 value의 원문 위치. 로컬이면 version과 숫자의 위치, 외부·아이콘이면 null, 그 밖에는 version이 없는 항목(오류)을 돌려준다.
function refOf(attr, value, at, source, icons) {
  const match = local[attr].exec(value);
  if (match) return {source, version: match[2], start: at + match[1].length, end: at + value.length};
  return external(value) || icons && asset.test(value) ? null : {source};
}

// HTML은 모든 <가 아래 문법에 맞아야 한다. 맞지 않는 자리는 건너뛰지 않고 오류로 멈춘다(건너뛴 자리에 실제 참조가 숨을 수 있다). 공백은 HTML처럼 ASCII만 인정한다.
const sp = '[ \\t\\r\\n]';
const token = new RegExp(`<!--(?!-?>)[^]*?--!?>|<!doctype html>|<(/?)([a-z][a-z\\d-]*)((?:${sp}+[a-z_:@][\\w:.@-]*(?:="[^"]*"|='[^']*')?)*)${sp}*/?>`, 'iy');
const attribute = /([a-z_:@][\w:.@-]*)(?:="[^"]*"|='[^']*')?/gi;
const text = new Set(['script', 'title', 'textarea', 'noscript']); // 안의 글자를 태그로 읽지 않는 요소
const only = {svg: /^(?:path|g|circle|ellipse|line|polyline|polygon|rect)$/, select: /^(?:option|optgroup|hr)$/}; // 안에서 다른 요소를 다르게 읽는 요소와, 안에 둘 수 있는 요소
const banned = new Set(['base', 'math', 'style', 'iframe', 'object', 'embed', 'frameset', 'frame', 'noframes', 'noembed', 'xmp', 'plaintext']); // 주소의 뜻을 바꾸거나, 다른 문서·스타일을 불러오거나, 뒤의 태그를 다르게 읽게 하는 요소
// 브라우저가 불러오는 script·link 주소. 주석, template, 글자 요소 안은 불러오지 않으므로 뺀다.
function htmlRefs(html) {
  const refs = [];
  let templates = 0, box = '';
  const stop = (at, why) => [...refs, {source: `${html.slice(0, at).split('\n').length}행 ${html.slice(at, at + 120).replace(/\s+/g, ' ')} (${why})`}];
  for (let at = html.indexOf('<'); at >= 0; at = html.indexOf('<', token.lastIndex)) {
    token.lastIndex = at;
    const tag = token.exec(html);
    if (!tag) return stop(at, '허용한 태그 모양이 아닙니다');
    if (!tag[2]) continue;
    const name = tag[2].toLowerCase(), closing = !!tag[1];
    if (banned.has(name)) return stop(at, '쓸 수 없는 요소입니다');
    if (box) {
      if (closing && name === box) box = '';
      else if (!only[box].test(name)) return stop(at, `${box} 안에 둘 수 없는 요소입니다`);
      continue;
    }
    if (closing) {
      if (name === 'template' && --templates < 0) return stop(at, '여는 template이 없습니다');
      continue;
    }
    if (name in only) box = name;
    const attrs = [...tag[3].matchAll(attribute)].map(found => ({name: found[1].toLowerCase(), source: found[0], at: at + 1 + tag[2].length + found.index}));
    if (name === 'template') {
      if (attrs.some(attr => attr.name === 'shadowrootmode')) return stop(at, '바로 화면에 붙는 template입니다');
      templates++;
    }
    const wanted = {script: 'src', link: 'href'}[name];
    if (wanted && !templates) {
      const urls = attrs.filter(attr => attr.name === wanted);
      if (urls.length !== 1) return stop(at, `${wanted}가 하나만 있어야 합니다`);
      const [{source, at: start}] = urls;
      const value = new RegExp(`^${wanted}="([^"]*)"$`).exec(source)?.[1];
      const ref = value === undefined ? {source} : refOf(wanted, value, start + wanted.length + 2, source, name === 'link');
      if (ref) refs.push(ref);
    }
    if (text.has(name)) {
      const end = new RegExp(`(?:(?!</${name})[^])*`, 'iy');
      end.lastIndex = token.lastIndex;
      const inside = end.exec(html)[0];
      // 브라우저가 글자로 읽지 않을 수 있는 자리에서는 안에 태그 모양이 없어야 어느 쪽으로 읽어도 같다.
      if (inside.includes('<') && (templates || name === 'script' || name === 'noscript')) return stop(at, '안에 < 를 쓸 수 없습니다');
      token.lastIndex = end.lastIndex;
      const close = token.exec(html);
      if (!close || !close[1] || close[2].toLowerCase() !== name) return stop(at, '닫는 태그가 허용한 모양이 아닙니다');
    }
  }
  return templates || box ? stop(html.length, `닫지 않은 ${box || 'template'}이 있습니다`) : refs;
}

// 이름을 이스케이프(\u0053, \x53, \123, \S)나 줄 이음과 섞어 적은 것까지 찾는 정규식. \r·\t는 다른 글자라 뺀다.
const spelled = name => {
  const join = '(?:\\\\(?:\\r\\n|[\\r\\n\\u2028\\u2029]))*';
  return join + [...name].map(char => {
    const hex = char.charCodeAt(0).toString(16).replace(/[a-f]/, digit => `[${digit}${digit.toUpperCase()}]`), octal = char.charCodeAt(0).toString(8);
    return `(?:${char}|\\\\(?:${/[rt]/.test(char) ? '' : `${char}|`}x${hex}|u00${hex}|u\\{0*${hex}\\}|${octal}))${join}`;
  }).join('');
};
const loaderName = new RegExp(`${spelled('importScripts')}|\\beval\\b|\\bFunction\\b`, 'g'); // eval·Function은 글자를 호출로 바꾸므로 코드에 쓸 수 없다
// 서비스 워커의 importScripts("…", "…"). 코드·문자열·주석을 직접 나누지 않고 JS 해석기에 맡긴다: 그 자리를 ##로 바꾸면 코드에서만, 잘못된 이스케이프로 바꾸면 코드와 문자열에서 문법 오류가 된다.
// 호출은 정해진 모양만 인정하고, 이름만 든 문자열(self["importScripts"])은 오류다. 글자로 찾을 수 없는 호출은 hiddenCall이 시험 실행으로 찾는다.
function workerRefs(source) {
  const refs = [];
  let visible = source; // 정해진 모양의 호출을 뺀 코드
  const parses = code => { try { new vm.Script(code); return true; } catch { return false; } };
  if (!parses(source)) return [{source: 'JS 문법 오류'}];
  for (const {0: word, index} of source.matchAll(loaderName)) {
    const rest = source.slice(index), end = index + word.length;
    const as = text => parses(source.slice(0, index) + text + source.slice(end));
    const isCode = !as('##');
    const isName = /["'`]/.test(source[end] || '') && source[index - 1] === source[end] && !/^(?:eval|Function)$/.test(word) && !as('\\xZZ');
    if (!isCode && !isName) continue;
    const call = isCode && /^importScripts\(\s*("[^"\\\r\n]*"(?:\s*,\s*"[^"\\\r\n]*")*)\s*\)/.exec(rest);
    if (!call || /[\w$.]/.test(source[index - 1] || '')) {
      refs.push({source: rest.split(/[\r\n]/)[0].slice(0, 120)});
      continue;
    }
    visible = visible.slice(0, index) + 'loadedAsUsual' + visible.slice(end); // 같은 길이
    const from = index + call[0].indexOf(call[1]);
    for (const part of call[1].matchAll(/"([^"]*)"/g)) {
      const ref = refOf('src', part[1], from + part.index + 1, part[0], false);
      if (ref) refs.push(ref);
    }
  }
  const hidden = refs.some(ref => !ref.version) ? '' : hiddenCall(visible);
  return hidden ? [...refs, {source: hidden}] : refs;
}

// 정해진 모양의 호출을 뺀 코드를 분리된 문맥에서 돌려, 이름을 조립하는 등 어떤 방법으로든 importScripts에 닿으면 그 자리를 알려 준다.
// 최상위 코드, 타이머, 등록한 이벤트 처리기를 돌린다. 네트워크·저장소 같은 기능은 무엇을 불러도 자기 자신을 돌려주는 빈 값(any)이다. 빈 값으로 만든 이름으로 전역에 접근하면 무엇인지 알 수 없으므로 닿은 것으로 본다. 조건이 맞지 않아 지나가지 않은 분기는 볼 수 없다.
function hiddenCall(code) {
  const context = vm.createContext({}, {microtaskMode: 'afterEvaluate'});
  const run = (text, filename = 'trial') => vm.runInContext(text, context, {timeout: 1000, filename});
  process.on('unhandledRejection', () => {}); // 빈 값으로 돌린 처리기의 실패는 결과와 관계없다
  try {
    run(`{
      const jobs = [], found = [], global = globalThis;
      const any = new Proxy(function () {}, {
        get: (_, key) => key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '(모름)' : key === Symbol.iterator ? () => [][Symbol.iterator]() : any,
        apply: () => any, construct: () => any});
      const later = (job, ...args) => { jobs.push(() => typeof job === 'function' ? job(...args) : (0, eval)(String(job))); return any; };
      const reach = () => { found.push(new Error().stack); return any; };
      Object.defineProperty(global, 'importScripts', {get: reach, set: reach, enumerable: true});
      const outer = new Proxy(global, {get: (_, key) => key in global ? global[key] : String(key).includes('(모름)') ? reach() : any});
      Object.assign(global, {
        self: outer, globalThis: outer,
        addEventListener: (type, listener) => later(event => typeof listener === 'function' ? listener.call(outer, event) : listener.handleEvent(event), any),
        setTimeout: (job, wait, ...args) => later(job, ...args), setInterval: (job, wait, ...args) => later(job, ...args), queueMicrotask: job => later(job)});
      Object.defineProperty(global, 'trial', {value: {found,
        scope: new Proxy({}, {has: (_, key) => typeof key === 'string' && !(key in global), get: (_, key) => key === Symbol.unscopables ? undefined : any, set: (_, key, value) => { global[key] = value; return true; }}),
        handlers: () => { for (const key of Object.keys(global)) if (/^on/.test(key) && typeof global[key] === 'function') later(global[key], any); },
        step: () => { for (const job of jobs.splice(0)) try { Promise.resolve(job()).catch(() => {}); } catch {} return jobs.length; }}});
    }`);
    run(`with (trial.scope) (function () {${code}\n}).call(self)`, 'push-sw.js');
    run('trial.handlers()');
    for (let round = 0; round < 20; round++) if (!run('trial.step()') && !run('trial.step()')) break;
  } catch (error) {
    if (!run('trial.found.length')) return `시험 실행 실패: ${error?.message}`;
  }
  const [stack] = run('trial.found');
  if (!stack) return '';
  const line = Number(/push-sw\.js:(\d+)/.exec(stack.split('\n').slice(2).join('\n'))?.[1]);
  return `${line ? `${line}행 ${(code.split('\n')[line - 1] || '').trim().slice(0, 120)} ` : ''}(정해진 모양이 아닌 importScripts 호출이거나 이름을 알 수 없는 전역 접근)`;
}

// 검사와 갱신이 이 목록 하나를 함께 쓴다. version이 없는 항목은 형식 오류다.
const localRefs = (name, text) => name === 'push-sw.js' ? workerRefs(text) : htmlRefs(text);

function main(args) {
  let root = path.resolve(__dirname, '..');
  let check = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--check') check = true;
    else if (args[i] === '--root' && args[i + 1] && !args[i + 1].startsWith('--')) root = path.resolve(args[++i]);
    else throw Error('사용법: node scripts/bump-asset-version.cjs [--check] [--root <폴더>]');
  }

  // 모든 파일을 읽고 검증한 뒤에만 쓴다. 형식이 다르거나 버전이 섞이거나 참조가 없으면 아무것도 바꾸지 않는다.
  const snapshots = files.map(name => {
    const file = path.join(root, name);
    const text = fs.readFileSync(file, 'utf8');
    const refs = localRefs(name, text);
    const invalid = refs.filter(ref => !ref.version);
    if (invalid.length) throw Error(`${name}: ?v=숫자가 없거나 정해진 형식이 아닌 참조가 있습니다(허용 형식은 이 스크립트의 머리 주석): ${invalid.map(ref => ref.source).join(', ')}`);
    if (!refs.length) throw Error(`${name}: 로컬 ?v= 참조가 없습니다.`);
    return {name, file, text, refs, versions: [...new Set(refs.map(ref => ref.version))]};
  });
  const versions = [...new Set(snapshots.flatMap(snapshot => snapshot.versions))];
  if (versions.length !== 1) {
    throw Error(`버전 불일치: ${snapshots.map(({name, versions}) => `${name}=${versions.join(', ')}`).join('; ')}`);
  }

  const current = versions[0];
  if (check) {
    console.log(`${current} (일치)`);
    return;
  }
  const next = String(BigInt(current) + 1n);
  for (const {file, text, refs} of snapshots) {
    let out = '', at = 0;
    for (const {start, end} of refs) { out += text.slice(at, start) + next; at = end; }
    fs.writeFileSync(file, out + text.slice(at));
  }
  console.log(`${current} → ${next}`);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
