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

// 서비스 워커는 실행하지 않고 읽기만 한다(vm.Script는 문법만 해석한다. 검사 대상의 코드를 돌리는 vm·eval 함수는 쓰지 않는다).
// 참조는 importScripts("…", "…")에 적힌 것만 인정한다. 이름을 적지 않고 그 함수에 닿거나 글자를 코드로 바꿀 수 있는 문법은 워커에서 쓸 수 없으므로, 여기서 찾지 못한 호출은 없다:
// 1. 아래 이름은 코드에도, 이름만 든 문자열(속성 이름으로 쓸 수 있다)에도 쓸 수 없다. 타이머는 글자를 코드로 실행할 수 있다.
const forbidden = ['eval', 'Function', 'constructor', 'Object', 'Reflect', 'prototype', '__proto__', 'setTimeout', 'setInterval'];
// 2. 계산한 이름으로 속성을 꺼내는 x[k]·{[k]: v}는 쓸 수 없다. 배열과 숫자 위치(x[0])는 된다.
// 이름은 이스케이프(\u0053, \x53, \123, \S)나 줄 이음을 섞어 적은 것까지 찾는다. \n·\t처럼 다른 글자가 되는 것은 뺀다.
const spelled = name => {
  const join = '(?:\\\\(?:\\r\\n|[\\r\\n\\u2028\\u2029]))*';
  return join + [...name].map(char => {
    const hex = char.charCodeAt(0).toString(16).replace(/[a-f]/, digit => `[${digit}${digit.toUpperCase()}]`), octal = char.charCodeAt(0).toString(8);
    return `(?:${char}|\\\\(?:${/[bfnrtv]/.test(char) ? '' : `${char}|`}x${hex}|u00${hex}|u\\{0*${hex}\\}|${octal}))${join}`;
  }).join('');
};
const suspect = new RegExp(`(${spelled('importScripts')})|(?<![\\w$])(?:${forbidden.map(spelled).join('|')})(?![\\w$])|\\[(?!\\d+\\])`, 'g');
function workerRefs(source) {
  const refs = [];
  const parses = code => { try { new vm.Script(code); return true; } catch { return false; } };
  if (!parses(source)) return [{source: 'JS 문법 오류'}];
  for (const {0: word, 1: loader, index} of source.matchAll(suspect)) {
    const end = index + word.length;
    // 코드·문자열·주석을 직접 나누지 않고, 그 자리를 바꿔도 문법에 맞는지로 가른다: ##는 코드에서만, 잘못된 이스케이프는 코드와 문자열에서 문법 오류가 된다.
    const as = text => parses(source.slice(0, index) + text + source.slice(end));
    const refuse = why => refs.push({source: `${source.slice(0, index).split('\n').length}행 ${source.slice(index).split(/[\r\n]/)[0].slice(0, 120)} (${why})`});
    if (word === '[') {
      if (!as('[,')) refuse('계산한 이름의 속성 접근은 쓸 수 없습니다'); // 배열은 빈 칸이 되지만 속성 접근은 문법 오류가 된다
      continue;
    }
    const isCode = !as('##');
    if (!isCode && !(/["'`]/.test(source[end] || '') && source[index - 1] === source[end] && !as('\\xZZ'))) continue;
    const call = isCode && loader && /^importScripts\(\s*("[^"\\\r\n]*"(?:\s*,\s*"[^"\\\r\n]*")*)\s*\)/.exec(source.slice(index));
    if (!call || /[\w$.]/.test(source[index - 1] || '')) {
      refuse(loader ? 'importScripts("…")의 정해진 모양이 아닙니다' : '워커에서 쓸 수 없는 이름입니다');
      continue;
    }
    const from = index + call[0].indexOf(call[1]);
    for (const part of call[1].matchAll(/"([^"]*)"/g)) {
      const ref = refOf('src', part[1], from + part.index + 1, part[0], false);
      if (ref) refs.push(ref);
    }
  }
  return refs;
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
