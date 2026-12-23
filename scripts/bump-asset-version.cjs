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
// 서비스 워커(push-sw.js)는 실행하지 않고 읽기만 하므로, importScripts("…", "…")에 그대로 적은 것만 참조로 인정한다. 이름을 적지 않고 그 함수에 닿거나 글자를 코드로 바꿀 수 있는 아래 문법은 쓸 수 없다(js/ 파일에는 적용하지 않는다).
// 4. 쓸 수 없는 이름: eval, Function, constructor, Object, Reflect, Proxy, prototype, __proto__, __lookupGetter__, __lookupSetter__, __defineGetter__, __defineSetter__, WebAssembly, setTimeout, setInterval(타이머는 글자를 코드로 실행할 수 있다).
//    코드(정규식의 그룹 이름 포함)에도, 이름만 든 문자열("Object")에도 쓸 수 없다. 주석과, 다른 글자가 함께 든 문자열에는 쓸 수 있다.
// 5. 쓸 수 없는 접근: 계산한 이름으로 속성을 꺼내는 x[k], {[k]: v}. 배열 [a, b]는 된다.
//    숫자 위치는 x[0], x[12], {[0]: v}처럼 대괄호 안에 숫자 0~9만 붙여 적은 것만 된다. 공백·줄바꿈·주석·부호·소수점·밑줄·16진수가 들어간 x[ 0 ], x[/* 첫째 */0], x[-1], x[0x1]은 쓸 수 없다.
// 이 제한은 실수로 빠뜨린 참조를 찾기 위한 것이다. 이름을 막는 방식이므로 일부러 숨긴 호출까지 모두 막는다고 보장하지 않는다.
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

// 줄 끝. HTML은 LF·CRLF·CR이고, JS는 U+2028·U+2029에서도 줄이 바뀐다.
const lines = {html: /\r\n?|\n/, js: /\r\n?|[\n\u2028\u2029]/};
// 오류에 적는 원문. from부터 어긋난 자리(at)가 있는 줄까지(to를 주면 거기까지) 보여 준다. 출력 한 줄이 원문 한 줄이고 앞에 그 줄 번호를 붙인다. 긴 줄과 많은 줄은 …로 줄이되 어긋난 자리는 남긴다.
function place(text, breaks, from, at = from, to = text.length) {
  const rows = text.slice(from, at).split(breaks), first = text.slice(0, from).split(breaks).length, before = rows.at(-1).length;
  rows.push(rows.pop() + text.slice(at, to).split(breaks)[0]);
  const last = rows.at(-1);
  if (before > 100) rows[rows.length - 1] = `${last.slice(0, 40)} … ${last.slice(before - 50)}`;
  const shown = rows.map((row, i) => `${first + i}행 ${row.trim().replace(/\s+/g, ' ').replace(/^(.{160}).+/, '$1 …')}`.trim());
  return (shown.length > 5 ? [shown[0], '…', ...shown.slice(-3)] : shown).join('\n');
}

// HTML은 모든 <가 아래 문법에 맞아야 한다. 맞지 않는 자리는 건너뛰지 않고 오류로 멈춘다(건너뛴 자리에 실제 참조가 숨을 수 있다). 공백은 HTML처럼 ASCII만 인정한다.
const sp = '[ \\t\\r\\n]';
const attrList = `(?:${sp}+[a-z_:@][\\w:.@-]*(?:="[^"]*"|='[^']*')?)*`;
const token = new RegExp(`<!--(?!-?>)[^]*?--!?>|<!doctype html>|<(/?)([a-z][a-z\\d-]*)(${attrList})${sp}*/?>`, 'iy');
// 오류에 적을 자리: 문법에 맞지 않는 태그에서 더는 맞지 않는 첫 글자. 다음 글자가 <이면 태그를 닫지 않은 것이므로 앞의 공백을 넘지 않는다.
const matched = new RegExp(`</?[a-z][a-z\\d-]*${attrList}(?:${sp}*(?=[^< \\t\\r\\n]))?`, 'iy');
const brokenAt = (html, at) => { matched.lastIndex = at; return matched.test(html) ? matched.lastIndex : at; };
const attribute = /([a-z_:@][\w:.@-]*)(?:="[^"]*"|='[^']*')?/gi;
const text = new Set(['script', 'title', 'textarea', 'noscript']); // 안의 글자를 태그로 읽지 않는 요소
const only = {svg: /^(?:path|g|circle|ellipse|line|polyline|polygon|rect)$/, select: /^(?:option|optgroup|hr)$/}; // 안에서 다른 요소를 다르게 읽는 요소와, 안에 둘 수 있는 요소
const banned = new Set(['base', 'math', 'style', 'iframe', 'object', 'embed', 'frameset', 'frame', 'noframes', 'noembed', 'xmp', 'plaintext']); // 주소의 뜻을 바꾸거나, 다른 문서·스타일을 불러오거나, 뒤의 태그를 다르게 읽게 하는 요소
// 브라우저가 불러오는 script·link 주소. 주석, template, 글자 요소 안은 불러오지 않으므로 뺀다.
function htmlRefs(html) {
  const refs = [];
  const templates = []; // 아직 닫지 않은 template. 여는 태그의 이름과 원문 위치(at~end)를 적는다.
  let box; // 아직 닫지 않은 svg·select. 적는 내용은 같다.
  // from은 태그의 시작, at은 어긋난 자리(없으면 from). 열린 요소(open) 안이라서 난 오류는 닫는 태그를 빠뜨린 것일 수도 있어 여는 태그를 앞에 함께 보여 준다.
  const stop = (from, why, at, open) => [...refs, {source: `${open ? `${place(html, lines.html, open.at, open.end, open.end)} (여기서 연 ${open.name})\n` : ''}${place(html, lines.html, from, at)} (${why})`}];
  const unclosedBox = () => stop(box.at, `닫지 않은 ${box.name}이 있습니다`);
  for (let at = html.indexOf('<'); at >= 0; at = html.indexOf('<', token.lastIndex)) {
    token.lastIndex = at;
    const tag = token.exec(html);
    if (!tag) return stop(at, '허용한 태그 모양이 아닙니다', brokenAt(html, at));
    if (!tag[2]) continue;
    const name = tag[2].toLowerCase(), closing = !!tag[1];
    if (banned.has(name)) return stop(at, '쓸 수 없는 요소입니다');
    if (box) {
      if (closing && name === box.name) box = undefined;
      else if (closing && (name === 'body' || name === 'html')) return unclosedBox();
      else if (!only[box.name].test(name)) return stop(at, `${box.name} 안에 둘 수 없는 요소입니다`, at, box);
      continue;
    }
    if (closing) {
      if (name === 'template' && templates.pop() === undefined) return stop(at, '여는 template이 없습니다');
      continue;
    }
    const opened = {name, at, end: token.lastIndex};
    if (name in only) box = opened;
    const attrs = [...tag[3].matchAll(attribute)].map(found => ({name: found[1].toLowerCase(), source: found[0], at: at + 1 + tag[2].length + found.index}));
    if (name === 'template') {
      if (attrs.some(attr => attr.name === 'shadowrootmode')) return stop(at, '바로 화면에 붙는 template입니다', token.lastIndex);
      templates.push(opened);
    }
    const wanted = {script: 'src', link: 'href'}[name];
    if (wanted && !templates.length) {
      const urls = attrs.filter(attr => attr.name === wanted);
      if (urls.length !== 1) return stop(at, `${wanted}가 하나만 있어야 합니다`, token.lastIndex);
      const [{source, at: start}] = urls, shown = place(html, lines.html, start, start + source.length, start + source.length);
      const value = new RegExp(`^${wanted}="([^"]*)"$`).exec(source)?.[1];
      const ref = value === undefined ? {source: shown} : refOf(wanted, value, start + wanted.length + 2, shown, name === 'link');
      if (ref) refs.push(ref);
    }
    if (text.has(name)) {
      const end = new RegExp(`(?:(?!</${name})[^])*`, 'iy');
      end.lastIndex = token.lastIndex;
      const inside = end.exec(html)[0];
      if (end.lastIndex === html.length) return stop(at, '닫는 태그가 없습니다');
      // 브라우저가 글자로 읽지 않을 수 있는 자리에서는 안에 태그 모양이 없어야 어느 쪽으로 읽어도 같다.
      const always = name === 'script' || name === 'noscript';
      if (inside.includes('<') && (always || templates.length)) return stop(at, '안에 < 를 쓸 수 없습니다', token.lastIndex + inside.indexOf('<'), always ? undefined : templates.at(-1));
      token.lastIndex = end.lastIndex;
      const close = token.exec(html);
      if (!close || !close[1] || close[2].toLowerCase() !== name) return stop(at, '닫는 태그가 허용한 모양이 아닙니다', brokenAt(html, end.lastIndex));
    }
  }
  if (box) return unclosedBox();
  return templates.length ? stop(templates.at(-1).at, '닫지 않은 template이 있습니다') : refs;
}

// 서비스 워커의 참조. 제한과 그 한계는 머리 주석 4·5번(쓸 수 없는 이름은 push-sw.js 머리 주석에도 적는다).
// vm.Script는 문법만 해석한다. 검사 대상의 코드를 돌리는 vm·eval 함수는 쓰지 않는다.
const forbidden = ['eval', 'Function', 'constructor', 'Object', 'Reflect', 'Proxy', 'prototype', '__proto__', '__lookupGetter__', '__lookupSetter__', '__defineGetter__', '__defineSetter__', 'WebAssembly', 'setTimeout', 'setInterval'];
// 이름은 이스케이프(\u0053, \x53, \123, \S)나 줄 이음을 섞어 적은 것까지 찾는다. \n·\t처럼 다른 글자가 되는 것은 뺀다.
const join = '(?:\\\\(?:\\r\\n|[\\r\\n\\u2028\\u2029]))*';
const spelled = name => [...name].map(char => {
  const hex = char.charCodeAt(0).toString(16).replace(/[a-f]/, digit => `[${digit}${digit.toUpperCase()}]`), octal = char.charCodeAt(0).toString(8);
  return `(?:${char}|\\\\(?:${/[bfnrtv]/.test(char) ? '' : `${char}|`}x${hex}|u00${hex}|u\\{0*${hex}\\}|${octal}))`;
}).join(join);
const suspect = new RegExp(`(?<![\\w$])(?:(${spelled('importScripts')})|${forbidden.map(spelled).join('|')})(?![\\w$])|(?<!\\\\)\\[(?!\\^|\\d+\\])`, 'g'); // \[ 와 [^ 는 코드에 나올 수 없다
// 이름만 든 문자열의 앞뒤 따옴표. 따옴표 곁의 줄 이음은 주석 끝의 \일 수도 있어 이름에 넣지 않고 여기서 본다.
const opening = new RegExp(`(?<!\\\\)(["'\`])${join}$`), closing = new RegExp(`^${join}(["'\`])`);
const called = /importScripts(?:\s*\((?:\s*"[^"\\\r\n]*"(?:\s*,)?)*(?:\s*(?=\S))?)?/y; // 오류에 적을 자리: 정해진 모양에서 더는 맞지 않는 첫 글자
function workerRefs(source) {
  const refs = [];
  const parses = code => { try { new vm.Script(code); return true; } catch { return false; } };
  if (!parses(source)) return [{source: 'JS 문법 오류'}];
  for (const {0: word, 1: loader, index} of source.matchAll(suspect)) {
    const end = index + word.length;
    // 코드·문자열·주석·정규식을 직접 나누지 않고, 그 자리를 바꿔도 문법에 맞는지로 가른다. ' #0'은 코드에서만 문법 오류가 된다.
    const as = (text, from = index, to = end) => parses(source.slice(0, from) + text + source.slice(to));
    const refuse = (why, at = index, from = index) => refs.push({source: `${place(source, lines.js, from, at)} (${why})`});
    if (word === '[') {
      // '[,'는 배열이면 빈 칸이 되지만 속성 접근이면 오류다. 뒤의 둘은 코드에서 늘 오류이고, 쉼표를 넣을 수 없는 정규식 집합 연산([[a-z]--[b]])을 가려낸다.
      if (!['[,', '[^', ' #0['].some(text => as(text))) refuse('계산한 이름의 속성 접근은 쓸 수 없습니다. 숫자 위치는 x[0]처럼 숫자만 붙여 적습니다');
      continue;
    }
    const isCode = !as(' #0');
    // 이름만 든 문자열은 따옴표까지 바꾸면 코드 자리가 된다. 문자열·정규식 속에 따옴표로 적은 이름은 그대로 글자다.
    if (!isCode) {
      const open = opening.exec(source.slice(0, index)), close = closing.exec(source.slice(end));
      if (!open || open[1] !== close?.[1] || as(' #0', open.index, end + close[0].length)) continue;
    }
    const call = isCode && loader && /^importScripts\(\s*("[^"\\\r\n]*"(?:\s*,\s*"[^"\\\r\n]*")*)\s*\)/.exec(source.slice(index));
    if (!call || source[index - 1] === '.') {
      called.lastIndex = index;
      if (loader) refuse('importScripts("…")의 정해진 모양이 아닙니다', isCode && called.test(source) ? called.lastIndex : index, index - /(?:[\w$.?]*\.)?$/.exec(source.slice(0, index))[0].length); // self.importScripts는 앞의 self.까지 보인다
      else refuse('워커에서 쓸 수 없는 이름입니다');
      continue;
    }
    const from = index + call[0].indexOf(call[1]);
    for (const part of call[1].matchAll(/"([^"]*)"/g)) {
      const start = from + part.index, ref = refOf('src', part[1], start + 1, place(source, lines.js, start, start + part[0].length, start + part[0].length), false);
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

  // 모든 파일을 읽고 검증한 뒤에만 쓴다. 형식이 다르거나 버전이 섞이거나 참조가 없으면 아무것도 바꾸지 않는다. 쓰는 도중 실패하면 이미 쓴 파일을 되돌린다.
  const snapshots = files.map(name => {
    const file = path.join(root, name);
    const before = fs.readFileSync(file), text = before.toString();
    const refs = localRefs(name, text);
    const invalid = refs.filter(ref => !ref.version);
    if (invalid.length) throw Error(`${name}: ?v=숫자가 없거나 정해진 형식이 아닌 참조가 있습니다(허용 형식은 이 스크립트의 머리 주석):\n${invalid.map(ref => ref.source).join('\n')}`);
    if (!refs.length) throw Error(`${name}: 로컬 ?v= 참조가 없습니다.`);
    return {name, file, before, text, refs, versions: [...new Set(refs.map(ref => ref.version))]};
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
  const written = [];
  for (const snapshot of snapshots) {
    const {name, file, text, refs} = snapshot;
    let out = '', at = 0;
    for (const {start, end} of refs) { out += text.slice(at, start) + next; at = end; }
    written.push(snapshot); // 쓰다가 실패한 파일도 일부만 남았을 수 있어 함께 되돌린다
    try {
      fs.writeFileSync(file, out + text.slice(at));
    } catch (error) {
      const left = written.filter(({file, before}) => {
        try {
          if (!fs.readFileSync(file).equals(before)) fs.writeFileSync(file, before);
          return false;
        } catch { return true; }
      });
      throw Error(`${name}: 쓰지 못했습니다(${error.message}). ${left.length ? `되돌리지 못한 파일: ${left.map(({name}) => name).join(', ')}` : '네 파일 모두 실행 전 내용입니다.'}`);
    }
  }
  console.log(`${current} → ${next}`);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
