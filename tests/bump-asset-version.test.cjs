// 실제 자산 파일의 임시 복사본에서 CLI를 실행한다. 저장소의 ?v=는 바꾸지 않는다.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {builtinModules} = require('node:module');
const {inspect, types: {isNativeError, isProxy}} = require('node:util');
const {spawnSync} = require('node:child_process');

const repo = path.resolve(__dirname, '..');
const script = path.join(repo, 'scripts/bump-asset-version.cjs');
const files = ['index.html', 'assets.html', 'valuation.html', 'push-sw.js'];

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bump asset version-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  for (const name of files) fs.copyFileSync(path.join(repo, name), path.join(root, name));
  return root;
}
const readFiles = root => Object.fromEntries(files.map(name => [name, fs.readFileSync(path.join(root, name), 'utf8')]));
// 네 파일의 바이트와, 기대와 한 바이트라도 다른 파일의 이름. Buffer를 단언에 바로 넘기면 내용이 크게 다를 때 바이트마다 차이를 적다가 메모리가 모자라 시험 전체가 이름도 남기지 못하고 죽는다.
const snapshot = root => files.map(name => fs.readFileSync(path.join(root, name)));
const changed = (actual, expected) => files.filter((name, i) => !actual[i].equals(expected[i]));
const versionOf = contents => {
  const [ref] = refsOf('index.html', contents['index.html']);
  assert.ok(ref, 'index.html에 버전을 읽을 로컬 참조가 있어야 한다');
  return ref.version;
};
// 줄 목록과, index가 있는 줄 번호. HTML은 LF·CRLF·CR에서, JS는 U+2028·U+2029에서도 줄이 바뀐다.
const rowsOf = (name, text) => text.split(name.endsWith('.js') ? /\r\n|[\n\r\u2028\u2029]/ : /\r\n?|\n/);
const rowOf = (name, text, index) => rowsOf(name, text.slice(0, index)).length;
// 문법 오류마다 호출 기록을 만들지 않으면 여러 번 해석하는 일이 세 배쯤 빠르다.
const quickly = work => { const {stackTraceLimit} = Error; Error.stackTraceLimit = 0; try { return work(); } finally { Error.stackTraceLimit = stackTraceLimit; } };
const parses = code => quickly(() => { try { new vm.Script(code); return true; } catch { return false; } }); // 해석만 하고 실행하지 않는다
// start~end가 주석·문자열·정규식이 아니라 코드인가. 코드에서만 ' #0'으로 바꾸면 문법 오류가 된다.
const isCode = (text, start, end) => !parses(`${text.slice(0, start)} #0${text.slice(end)}`);
const run = (entry, args, node = []) => spawnSync(process.execPath, [...node, entry, ...args], {cwd: os.tmpdir(), encoding: 'utf8', timeout: 20000});
// 최상위 function 선언의 위치(start, nameStart~nameEnd, 본문 { 바로 뒤 bodyStart)를 JS 문법 해석으로 찾는다.
// 주석·문자열·정규식 속 예시, 중첩 함수·블록, 함수 표현식, async·제너레이터 함수는 제외한다.
function functionDeclarations(source, name) {
  if (!parses(source)) return [];
  const part = '[$\\u200c\\u200d\\p{ID_Continue}]';
  const keyword = new RegExp(`(?<!${part}|#|\\\\u\\{[\\da-fA-F]+\\})function(?!${part}|\\\\u)`, 'gu');
  const trivia = /(?:\s|\/\/[^\r\n\u2028\u2029]*|\/\*[^]*?\*\/)*/y;
  const found = [];
  for (const {index: start} of source.matchAll(keyword)) {
    trivia.lastIndex = start + 'function'.length;
    trivia.exec(source);
    const nameStart = trivia.lastIndex, nameEnd = nameStart + name.length;
    if (!source.startsWith(name, nameStart)) continue;
    trivia.lastIndex = nameEnd;
    trivia.exec(source);
    const openParen = trivia.lastIndex;
    if (source[openParen] !== '(') continue;
    if (!isCode(source, start, start + 'function'.length)) continue;
    const before = source.slice(0, start);
    if (!parses(before) || !parses(`${before}if(0);${source.slice(start)}`)) continue;
    for (let brace = source.indexOf('{', openParen + 1); brace >= 0; brace = source.indexOf('{', brace + 1)) {
      if (parses(`${source.slice(start, brace + 1)}}`)) {
        found.push({start, nameStart, nameEnd, bodyStart: brace + 1});
        break;
      }
    }
  }
  return found;
}
function functionDeclaration(source, name, message = `${name} 함수 선언이 하나여야 한다`) {
  const found = functionDeclarations(source, name);
  assert.equal(found.length, 1, message);
  return found[0];
}
// 아래 keepOwn까지에서 쓰는 내장 함수와 심볼은 여기서 미리 꺼내 둔다. 평가가 전역이나 모듈의 속성을 바꾸거나 전역을 되돌릴 수 없게 잠가도 되돌리고 알릴 수 있다.
const {ownKeys, getOwnPropertyDescriptor, defineProperty, deleteProperty, apply} = Reflect, {is, getPrototypeOf} = Object, {isArray} = Array, {toStringTag} = Symbol, Visited = Set, {AssertionError} = assert, {custom} = inspect, BaseError = Error, {toString: errorText} = Error.prototype;
const isObject = value => typeof value === 'function' || typeof value === 'object' && value !== null;
// 배열 원소의 이름인지. '01'이나 '4294967295'는 숫자로 되어 있어도 원소가 아니라 배열에 덧붙인 속성이다.
const isIndex = key => typeof key === 'string' && `${key >>> 0}` === key && key !== '4294967295';
// 속성 이름을 진단에 적을 글로 바꾼다. 영문자·숫자·_·$로만 된 이름은 그대로 두고, 나머지는 따옴표와 이스케이프로 길이와 관계없이 한 줄에 빠짐없이 적는다. 심볼은 설명을 같은 규칙으로 적는다.
// 보이지 않는 글자는 \u{…}로 적는다. 뒤의 다섯 글자는 유니코드 분류에는 없지만 빈칸으로 보인다.
const quoted = value => inspect(value, {breakLength: Infinity, maxStringLength: Infinity}).replace(/(?! )[\p{C}\p{Z}\p{DI}\u2800\u{13441}\u{13442}\u{16fe4}\u{1d159}]/gu, char => `\\u{${char.codePointAt().toString(16)}}`);
const nameOf = key => {
  if (typeof key === 'symbol') return `Symbol(${key.description === undefined ? '' : nameOf(key.description)})`;
  return /^[\w$]+$/.test(key) ? key : quoted(key);
};
// Node가 만든 오류에 있는 표시. Node는 이 표시가 있는 오류의 stack에 code도 적는다.
const nodeErrorMark = (() => {
  try { Buffer.alloc(''); } catch (error) {
    for (let at = error; at; at = getPrototypeOf(at)) for (const key of ownKeys(at)) if (key.description === 'kIsNodeError') return key;
  }
})();
// 오류의 stack 글. 이미 만들어졌거나 지정된 글은 그대로 나오고, 아직 없으면 Node가 Error.prepareStackTrace를 불러 만든다.
// 그 함수를 읽는 동안만 바꿔, 글이 될 값을 한 번만 읽고 읽은 그 값을 확인해 쓴다. 객체는 글로 바꾸면 그 안의 코드가 돌므로 멈춘다(그러면 stack은 아직 없는 채로 남는다). 글은 Node가 만드는 것과 같다.
// 진단을 만드는 동안 오류에 든 코드는 여기서만 돈다. 이미 있는 글이면 돌지 않고, 아직 없으면 name·message(위 표시가 있으면 code도)의 접근자를 한 번씩, stack이 접근자면 그것을 한 번 부른다.
function stackOf(error) {
  const title = one => {
    const marked = nodeErrorMark in one, {name, message} = one, code = marked && one.code;
    if ([name, message, code].some(isObject)) throw '글로 바꾸지 않는 값';
    return marked ? `${name} [${code}]: ${message}` : apply(errorText, {__proto__: null, name, message}, []);
  };
  const value = (one, trace) => [title(one), ...trace].join('\n    at ');
  const key = 'prepareStackTrace', before = getOwnPropertyDescriptor(BaseError, key);
  // Error를 얼렸거나 이 함수를 잠갔으면 바꿀 수 없다. 그때는 글이 이미 있는지 알 수 없으므로, 위의 값을 한 번씩 읽어 위치 없이 이름과 내용만 적는다.
  if (!defineProperty(BaseError, key, {value, configurable: true})) return title(error);
  try { return error.stack; } finally {
    if (before) defineProperty(BaseError, key, before); else deleteProperty(BaseError, key);
  }
}
// 평가하다 던져진 것을 글로 적는다. 오류는 stack을, 안쪽 오류는 이어서 적는다. 같은 오류는 한 번만 적으므로 cause가 돌고 돌아도 끝난다.
// 안쪽 오류는 오류가 직접 가진 cause와, 직접 가진 errors 배열의 원소다. 속성 기술자로 읽으므로 접근자를 부르지 않는다.
// inspect는 만나는 객체마다 Symbol.toStringTag를 읽어, 오류가 전역을 가리키면 전역의 접근자를 부른다. 그래서 오류가 아닌 객체는 열어 보지 않는다.
function tell(thrown) {
  const all = new Visited([thrown]), lines = [];
  const follow = (object, key) => {
    const own = getOwnPropertyDescriptor(object, key);
    if (own && 'value' in own) all.add(own.value);
  };
  for (const one of all) {
    let text;
    if (!isObject(one)) text = typeof one === 'symbol' ? nameOf(one) : quoted(one);
    else if (!isNativeError(one)) text = '객체(cause에 있다)';
    else {
      follow(one, 'cause');
      // 배열의 메서드나 길이에 기대지 않는다. Proxy는 열기만 해도 그 안의 코드가 돌므로 열지 않는다.
      const errors = getOwnPropertyDescriptor(one, 'errors')?.value;
      if (!isProxy(errors) && isArray(errors)) for (const key of ownKeys(errors)) if (isIndex(key)) follow(errors, key);
      try { text = stackOf(one); } catch {}
    }
    lines.push(typeof text === 'string' ? text : '글로 적지 못했다(cause에 있다)');
  }
  return lines.join('\n안쪽 오류: ');
}
// work를 하는 동안 target이 직접 가진 속성이 바뀌면 되돌리고, 바뀐 이름을 알리며 멈춘다. work도 실패했으면 그 오류를 함께 알린다(cause는 그 오류 그대로다). 바뀐 것이 없으면 work의 결과나 오류를 그대로 넘긴다.
// 이름의 추가·삭제뿐 아니라 값이 바로 그 값인지와 읽기 전용·접근자 같은 설정까지 속성 기술자로 비교하므로 접근자를 부르지 않는다. 속성에 든 객체의 내용과 접근자가 따로 보관하는 값은 보지 않는다.
// 다시 바꿀 수 없게 잠근 속성은 언어 규칙상 다 되돌리지 못하므로 그 이름을 따로 알린다. 잠겼어도 아직 쓸 수 있으면 값은 되돌린다.
function keepOwn(target, work) {
  const read = () => ownKeys(target).reduce((state, key) => { state[key] = getOwnPropertyDescriptor(target, key); return state; }, {__proto__: null});
  // Node는 FormData 같은 전역을 처음 볼 때 만들면서 자기 이름(undici)도 전역에 더한다. 먼저 한 번 읽어 그 변화가 비교에 섞이지 않게 한다. 더해진 이름은 Node가 지울 수 없게 만든 것이라 남는다.
  read();
  const before = read();
  const altered = () => {
    const now = read();
    return ownKeys({...before, ...now}).filter(key => !['value', 'writable', 'get', 'set', 'enumerable', 'configurable'].every(part => is(before[key]?.[part], now[key]?.[part])));
  };
  // 바뀐 것을 되돌리고 그 이름을 돌려준다.
  const restore = () => {
    const keys = altered();
    for (const key of keys) {
      if (!before[key]) deleteProperty(target, key);
      else if (!defineProperty(target, key, before[key])) defineProperty(target, key, {...before[key], configurable: false, enumerable: getOwnPropertyDescriptor(target, key)?.enumerable});
    }
    return keys;
  };
  let result, failed, told = '';
  try { result = work(); } catch (error) { failed = {error}; }
  const changed = restore();
  if (!changed.length) {
    if (failed) throw failed.error;
    return result;
  }
  if (failed) {
    // 적는 동안 그 오류에 든 접근자가 돌 수 있으므로, 그사이 바뀐 것은 다시 되돌린다.
    told = `\n평가 오류: ${tell(failed.error)}`;
    restore();
  }
  const stuck = altered(), names = keys => keys.map(nameOf).join(', ');
  const problem = new AssertionError({message: `판정 함수 로딩은 전역 속성을 바꾸지 않는다: ${names(changed)}${stuck.length ? ` (되돌리지 못함: ${names(stuck)})` : ''}${told}`});
  if (failed) {
    problem.cause = failed.error;
    // 시험 실행기가 이 진단을 출력하며 cause를 열어 보면 그 오류의 접근자가 진단을 가리거나 되돌린 것을 또 바꾼다. 그래서 진단은 자기 stack 글로만 적게 한다.
    // 파일마다 프로세스를 나눠 실행할 때 Node는 [object Error]로 보이는 오류의 속성을 cause까지 읽어 부모로 넘긴다. 다른 이름으로 보이게 해 위의 글만 넘기게 한다.
    defineProperty(problem, custom, {value: () => problem.stack});
    defineProperty(problem, toStringTag, {value: 'AssertionError'});
  }
  throw problem;
}
// 검사기의 실제 판정 함수와 쓸 수 없는 이름 목록(forbidden)만 읽는다. CLI의 main 선언부터 뒤는 평가하지 않으므로 인수 검증의 성공에 기대지 않는다.
// 경계가 달라지면 실행하지 않고 시험을 멈춘다. 앞부분에도 파일 접근은 허용하지 않고, 판정만 하는 부분이므로 process와 console도 주지 않는다(실제 명령은 임시 사본의 run으로만 실행).
function loadPredicates(entry) {
  const source = fs.readFileSync(entry, 'utf8');
  assert.ok(parses(source), '검사기 소스의 JS 문법이 맞아야 한다');
  const boundary = functionDeclaration(source, 'main', '판정 함수와 CLI를 나누는 main 선언이 하나여야 한다');
  const noFiles = new Proxy({}, {get: (_, name) => () => assert.fail(`판정 함수 로딩/호출은 파일에 접근하지 않는다: ${String(name)}`)});
  // 검사기가 쓰는 세 내장 모듈만, node:를 붙인 표기와 붙이지 않은 표기로 준다.
  const modules = new Map([['fs', noFiles], ['path', path], ['vm', vm]].flatMap(([name, module]) => [[name, module], [`node:${name}`, module]]));
  const onlyModule = name => { assert.ok(modules.has(name), `판정 함수에 필요한 모듈이 아니다: ${name}`); return modules.get(name); };
  // CLI의 첫 줄 해시뱅은 스크립트에서는 주석이지만 함수 본문에서는 문법 오류다. 위치와 줄 끝은 그대로 둔다.
  const prefix = source.slice(0, boundary.start).replace(/^#!/, '//');
  // 평가하는 동안 다른 시험과 함께 쓰는 전역을 지킨다. 돌려준 판정 함수를 부를 때는 보지 않는다.
  return keepOwn(globalThis, () => new Function('require', '__filename', '__dirname', 'process', 'console', `${prefix}\nreturn {refOf, localRefs, forbidden};`)(onlyModule, entry, path.dirname(entry), undefined, undefined));
}
const {refOf, localRefs, forbidden: checkerForbidden} = loadPredicates(script); // checkerForbidden은 검사기가 실제로 막는 이름이다. 워커 시험이 규칙대로 따로 적은 forbidden과 별개다
// 판정 결과를 글로 적는다. 로컬 참조는 버전과 그 자리, 잘못된 참조는 알릴 원문이다.
const verdict = refs => refs.map(ref => ref.version === undefined ? ref.source : `${ref.version}@${ref.start}~${ref.end}`).join('\n');
// 시험이 읽는 참조를 판정 결과와 같은 글로 적는다.
const found = (name, text) => refsOf(name, text).map(({end, version}) => `${version}@${end - 1 - version.length}~${end - 1}`).join('\n');
// 파일에 쓰거나 출력한 글. 둘이 짝을 이루지 않은 대리 코드 단위는 \ufffd가 된다.
const utf8 = text => Buffer.from(text).toString();
// 이 글을 거부할 때 명령이 출력할 잘못된 참조들
const told = (name, text) => utf8(verdict(localRefs(name, text).filter(ref => ref.version === undefined)));
// 글자 하나로 갈리는 자리에는 글자를 골라 넣지 않고 모든 글자(UTF-16 코드 단위)를 넣는다. 몇 개만 고르면 고르지 않은 글자를 잘못 다루는 고장을 놓친다. 되는 글자는 검사기의 정규식이 아니라 규칙과 표준을 보고 적는다.
const units = Array.from({length: 0x10000}, (_, code) => String.fromCharCode(code));
const except = chars => units.filter(char => !chars.includes(char));
const lower = 'abcdefghijklmnopqrstuvwxyz', letters = lower + lower.toUpperCase(), digits = '0123456789', word = `${letters}${digits}_`, space = ' \t\r\n';
const blank = '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'; // JS의 공백과 줄 끝(ECMAScript의 WhiteSpace와 LineTerminator)
const nameChars = new Set(units.filter(char => char !== ',' && parses(`({a${char}b: 1})`))); // JS의 이름에 쓸 수 있는 글자
// 글자마다 실제 결과가 기대와 같은지 보고, 다른 글자를 알린다.
function everyUnit(place, actual, expected, chars = units) {
  const wrong = chars.filter(char => actual(char) !== expected(char)).map(char => `U+${char.charCodeAt().toString(16).padStart(4, '0')}`);
  assert.ok(!wrong.length, `${place}: 기대와 다른 글자 ${wrong.length}개 ${wrong.slice(0, 20).join(' ')}`);
}
// 정해진 이름에서 글자 하나를 빼거나 겹친 이름
const typos = name => [...new Set([...name].flatMap((char, i) => [name.slice(0, i) + name.slice(i + 1), name.slice(0, i) + char + name.slice(i)]))].filter(typo => typo !== name);
// 실제 HTML의 태그. 글자로 찾지 않고, 검사기가 허용하는 표기(대소문자, 태그 안의 공백·줄바꿈·속성, 주석 끝의 -->와 --!>)를 모두 읽는다. 주석과 글자 요소 안의 태그 모양은 뺀다.
function tagsOf(html) {
  const tags = [], next = /<!--[^]*?--!?>|<(\/?)([a-z][a-z\d-]*)(?:"[^"]*"|'[^']*'|[^"'>])*>/gi;
  for (let found; found = next.exec(html);) {
    if (!found[2]) continue;
    const name = found[2].toLowerCase(), closing = !!found[1];
    tags.push({name, closing, head: `<${found[1]}${found[2]}`, start: found.index, end: next.lastIndex});
    if (!closing && /^(?:script|title|textarea|noscript)$/.test(name)) next.lastIndex += html.slice(next.lastIndex).search(new RegExp(`</${name}`, 'i'));
  }
  return tags;
}
// 실제로 불러오는 로컬 css·js 참조. 주석·template·글자 속의 예시와, css·js 폴더에 있어도 버전을 올리지 않는 아이콘은 뺀다. start~end는 HTML에서 src="…"·href="…" 전체, 서비스 워커에서 "…" 전체의 위치다. call은 그 참조를 부르는 importScripts의 위치다.
function refsOf(name, text) {
  const refs = [], add = (source, start, call) => {
    const parts = /"((?:css|js)\/[^"?]+\.(?:css|js))\?v=(\d+)"$/.exec(source);
    if (parts) refs.push({path: parts[1], version: parts[2], start, end: start + source.length, call});
  };
  if (name === 'push-sw.js') {
    // 검사기가 허용하는 호출은 importScripts("…", "…") 한 모양뿐이라 그 모양만 읽는다. 따옴표나 괄호의 짝을 세지 않으므로 주석의 따옴표, 주소의 괄호에 어긋나지 않는다.
    for (const {0: call, index} of text.matchAll(/(?<![\w$.])importScripts\(\s*"[^"\\\r\n]*"(?:\s*,\s*"[^"\\\r\n]*")*\s*\)/g))
      if (isCode(text, index, index + 'importScripts'.length)) for (const found of call.matchAll(/"[^"]*"/g)) add(found[0], index + found.index, index);
    return refs;
  }
  let templates = 0;
  for (const tag of tagsOf(text)) {
    if (tag.name === 'template') templates += tag.closing ? -1 : 1;
    const wanted = {script: 'src=', link: 'href='}[tag.name], from = tag.start + tag.head.length;
    if (!wanted || tag.closing || templates) continue;
    for (const {0: source, index} of text.slice(from, tag.end).matchAll(/[^\s"'=\/>]+(?:="[^"]*"|='[^']*')?/g)) if (source.startsWith(wanted)) add(source, from + index);
  }
  return refs;
}
// 실제 참조(refs)의 버전만 바꾼다.
const withVersion = (text, refs, version) => refs.reduceRight((out, ref) => out.slice(0, ref.end - 1 - ref.version.length) + version + out.slice(ref.end - 1), text);
// 서비스 워커 끝에 시험 코드를 더한다. 새 줄에서 시작해 마지막 줄의 주석과 섞이지 않고, 블록 안에 두어 실제 파일의 이름과 겹치지 않는다.
const openBlock = (worker, end) => `${worker}${end}{${end}`;
const atEnd = (worker, code, end = '\n') => `${openBlock(worker, end)}${code}${end}}${end}`;
// atEnd로 더한 코드가 시작하는 줄. 마지막 줄 끝(없거나 CR일 수도 있다)과 이어진 뒤에 센다.
const lineAtEnd = (worker, end) => rowOf('push-sw.js', openBlock(worker, end));
// 시험이 만든 작은 워커. 줄 끝·엄격 모드·이름처럼 파일 전체에 걸리는 조건은 실제 push-sw.js를 바꾸지 않고 여기에 붙인다.
const smallWorker = version => `importScripts("js/alert-target.js?v=${version}");\n`;
// JS에서 name(코드에 처음 나오는 자리)보다 앞줄에 있는 주석. 코드와 같은 줄의 주석, 문자열 속의 주석 모양, 첫 줄의 #!는 뺀다.
// 주석은 앞이 코드이고, 전체를 줄이 바뀌는 주석으로 바꿔도 문법에 맞는 것이다. 주석을 지웠을 때 비는 줄이 주석만 있는 줄이다.
// notes는 그 주석, problems는 읽지 못한 이유다. name이 없으면 첫 코드보다 앞줄을 읽는다. 뒤에 주석이 남아 있을 수 있으므로 어디보다 앞줄에 없는지를 알린다.
function notesBefore(source, name) {
  if (!parses(source)) return {notes: '', problems: ['JS 문법 오류']};
  const note = /\/\/.*|\/\*[^]*?\*\//g;
  let code = source;
  for (let found; found = note.exec(source);) {
    const {0: shown, index} = found, end = index + shown.length;
    if (isCode(source, index, index) && parses(`${source.slice(0, index)}/*\n*/${source.slice(end)}`)) code = code.slice(0, index) + shown.replace(/\S/g, ' ') + code.slice(end);
    else note.lastIndex = index + 1;
  }
  // 앞뒤에 이름 글자(한글 등 유니코드, 이스케이프 포함)나 #이 붙으면 다른 이름이다.
  const part = '[$\\u200c\\u200d\\p{ID_Continue}]', alone = new RegExp(`(?<!${part}|#|\\\\u\\{[\\da-fA-F]+\\})${name}(?!${part}|\\\\u)`, 'gu');
  const named = [...code.matchAll(alone)].find(({index}) => isCode(source, index, index + name.length))?.index;
  const start = code.replace(/^#!.*/, line => ' '.repeat(line.length)), at = named ?? (start.trim() ? start.length - start.trimStart().length : -1), left = rowsOf('.js', code); // 코드가 없으면 -1이고, 모든 줄을 읽는다
  const notes = rowsOf('.js', source).slice(0, at < 0 ? undefined : rowOf('.js', source, at) - 1).filter((row, i) => row.trim() && !left[i].trim()).join('\n');
  const before = named !== undefined ? `${name}보다 앞줄에 ` : at < 0 ? '' : '첫 코드보다 앞줄에 ';
  return {notes, problems: [...named === undefined ? [`코드에 기준으로 삼는 ${name} 없음`] : [], ...notes ? [] : [`${before}머리 주석 없음`]]};
}
// 거부 이유
const why = {
  shape: '허용한 태그 모양이 아닙니다', element: '쓸 수 없는 요소입니다', src: 'src가 하나만 있어야 합니다', href: 'href가 하나만 있어야 합니다', shadow: '바로 화면에 붙는 template입니다', less: '안에 < 를 쓸 수 없습니다', close: '닫는 태그가 허용한 모양이 아닙니다', end: '닫는 태그가 없습니다', alone: '여는 template이 없습니다',
  open: name => `여기서 연 ${name}`, within: name => `${name} 안에 둘 수 없는 요소입니다`, left: name => `닫지 않은 ${name}이 있습니다`,
  word: '워커에서 쓸 수 없는 이름입니다', call: 'importScripts("…")의 정해진 모양이 아닙니다', computed: '계산한 이름의 속성 접근은 쓸 수 없습니다. 숫자 위치는 x[0]처럼 숫자만 붙여 적습니다',
};
const refused = (name, shown) => `${name}: ?v=숫자가 없거나 정해진 형식이 아닌 참조가 있습니다(허용 형식은 이 스크립트의 머리 주석):\n${shown}\n`;
// 거부할 입력에는 오류 자리를 표시한다. spot의 «는 출력에 보이기 시작할 자리, »는 어긋난 자리(없으면 «와 같다)다. 실제 파일의 글자는 표시로 읽지 않도록 spot에 넣지 않고 그대로 둔다.
const from = Symbol('«'), at = Symbol('»'), spot = piece => piece.split(/([«»])/).map(part => ({'«': from, '»': at})[part] ?? part);
// text의 start~end를 parts(글자와 표시)로 바꾼 입력
const replaced = (text, start, end, ...parts) => [text.slice(0, start), ...parts, text.slice(end)];
const refAt = (name, text, path) => {
  const ref = refsOf(name, text).find(ref => ref.path === path);
  assert.ok(ref, `${name}에 시험할 ${path} 참조가 있어야 한다`);
  return ref;
};
// path의 실제 참조를 잘못된 참조 to로 바꾼다.
const badRef = (name, text, path, to) => { const ref = refAt(name, text, path); return replaced(text, ref.start, ref.end, from, to, at); };
// path를 부르는 태그가 to(» 포함) 때문에 틀린다. »가 없으면 태그 끝이 어긋난 자리다.
const badTag = (name, text, path, to) => {
  const ref = refAt(name, text, path), tag = tagsOf(text).find(tag => tag.start < ref.start && ref.end < tag.end), parts = spot(to);
  return replaced(text, tag.start, tag.end, from, text.slice(tag.start, ref.start), ...parts, text.slice(ref.end, tag.end), ...parts.includes(at) ? [] : [at]);
};
// path를 부르는 importScripts가 to 때문에 틀린다.
const badCall = (text, path, to) => { const ref = refAt('push-sw.js', text, path), {call} = ref; return replaced(text, call, ref.end, from, text.slice(call, ref.start), at, to); };
// 본문 끝(닫는 body 앞)에 더한다.
const inBody = (html, added) => { const end = tagsOf(html).findLast(tag => tag.closing && tag.name === 'body')?.start ?? html.length; return replaced(html, end, end, ...spot(added)); };
const inWorker = (worker, code) => { const start = openBlock(worker, '\n').length; return replaced(atEnd(worker, ''), start, start, ...spot(code)); };
// 검사기가 보여 줄 원문. 규칙은 검사기의 place 설명과 같다. start가 있는 줄부터 어긋난 자리(bad)가 있는 줄까지 줄 번호를 붙이고, 마지막 줄은 end까지 보인다.
// 그 줄에서 어긋난 자리 앞이 100자를 넘으면 앞 40자 … 어긋난 자리의 50자 앞부터, 160자가 넘으면 앞 160자 …, 다섯 줄이 넘으면 첫 줄 … 마지막 세 줄이다.
function quote(name, text, start, bad, end) {
  const row = rowOf(name, text, start), rows = rowsOf(name, text.slice(start, bad)), last = rows.pop(), whole = last + rowsOf(name, text.slice(bad, end))[0];
  const shown = [...rows, last.length > 100 ? `${whole.slice(0, 40)} … ${whole.slice(last.length - 50)}` : whole].map((line, i) => {
    const flat = line.trim().replace(/\s+/g, ' ');
    return `${row + i}행 ${flat.length > 160 ? `${flat.slice(0, 160)} …` : flat}`.trim();
  });
  return (shown.length > 5 ? [shown[0], '…', ...shown.slice(-3)] : shown).join('\n');
}
// 표시한 입력의 글자와 거부 출력. whys는 표시한 자리마다의 이유이고, 없으면 잘못된 참조라서 원문만 «~»까지 나온다. 이모지가 잘린 자리는 출력과 같이 \ufffd로 바꾼다.
// 출력에는 실제 파일의 글자도 섞이므로 글자를 찾지 않고 출력 전체를 이것과 비교한다.
function refusal(name, parts, whys) {
  const spots = [];
  let text = '';
  for (const part of parts) {
    if (part === from) spots.push([text.length, text.length]);
    else if (part === at) spots.at(-1)[1] = text.length;
    else text += part;
  }
  assert.ok(spots.length && spots.length >= whys.length, '이유마다 오류 자리를 표시한다');
  const shown = spots.map(([start, bad], i) => quote(name, text, start, bad, !whys[i] || whys[i].startsWith('여기서 연 ') ? bad : text.length) + (whys[i] ? ` (${whys[i]})` : ''));
  return {text, shown: utf8(shown.join('\n'))};
}
// 일반 실행·--check가 모두 거부하고 네 파일을 보존하는지 본다. 입력은 표시한 조각과 이유들, 또는 글자와 출력 전체다. end를 주면 줄 끝을 모두 end로 바꾼다. 판정 함수의 결과도 명령의 출력과 같아야 한다. 검사기에 넣은 글을 돌려준다.
const refuser = (root, contents, end) => (name, input, ...whys) => {
  const change = part => end && typeof part === 'string' ? rowsOf('.html', part).join(end) : part;
  const {text, shown} = Array.isArray(input) ? refusal(name, input.map(change), whys) : {text: change(input), shown: whys[0]};
  fs.writeFileSync(path.join(root, name), text);
  for (const args of [[], ['--check']]) {
    const result = run(script, ['--root', root, ...args]);
    assert.equal(result.status, 1, `${name} ${shown}: ${result.stdout}`);
    assert.equal(result.stderr, refused(name, shown));
    assert.deepEqual(readFiles(root), {...contents, [name]: text}, `${name}: 어느 파일도 바꾸지 않는다`);
  }
  assert.equal(told(name, text), shown);
  fs.writeFileSync(path.join(root, name), contents[name]);
  return text;
};
// 명령을 띄우지 않고, 판정 함수가 알리는 글이 표시한 입력의 기대 출력과 같은지만 본다.
const judged = (name, input, ...whys) => { const {text, shown} = refusal(name, input, whys); assert.equal(told(name, text), shown); };

test('시험이 읽는 참조는 검사기가 갱신하는 참조와 같고, 주석·문자열·외부 주소는 그대로 남는다', t => {
  const root = fixture(t), contents = readFiles(root);
  // tagsOf·refsOf가 참조를 읽는 판단은 여기에서 확인한다. 참조에 드러나지 않는 tagsOf의 결과(닫는 태그의 자리)는 끝에서 직접 비교한다. 판단을 더하거나 바꾸면 그 판단이 틀릴 때 결과가 달라지는 입력도 여기에 더한다(다른 시험은 두 함수가 맞다고 보고 쓴다).
  // «»로 표시한 자리만 실제 참조다. no는 모두 참조가 아니다.
  // 표시에 쓰는 «»만 뺀 모든 글자. 두 글자는 끝에서 따로 본다.
  const all = (chars = '') => utf8(except(`«»${chars}`).join(''));
  const html = v => `
${[
  // 태그: 대소문자, 여러 줄, 스스로 닫는 /, 따옴표 속의 >와 태그 모양
  `<script «src="js/a.js?v=${v}"» defer></script><SCRIPT title='<script src="js/no.js?v=${v}">' data-src="js/no.js?v=${v}"\n  «src="js/b.js?v=${v}"»></SCRIPT\n><LINK rel="stylesheet" «href="css/a.css?v=${v}"»/>`,
  // 속성 값: 빈 값, 여러 줄, 다른 따옴표
  `<script title="" id='' «src="js/c.js?v=${v}"» data-note='a\nsrc="js/no.js?v=${v}"\n가 -/' data-text="it's\n가 -/"></script>`,
  // 속성 이름: src·href가 이름의 일부인 것. 이름에는 대문자, 숫자와 _ : . @ -도 쓴다.
  `<script a="src" b='href' srcx="js/no.js?v=${v}" Asrc="js/no.js?v=${v}" a1src="js/no.js?v=${v}" a_src="js/no.js?v=${v}" a:src="js/no.js?v=${v}" a.src="js/no.js?v=${v}" @src="js/no.js?v=${v}" a-src="js/no.js?v=${v}" «src="js/d.js?v=${v}"»></script><link hrefx="css/no.css?v=${v}" «href="css/b.css?v=${v}"»>`,
  // 태그 이름: script·link가 이름의 일부인 것, 다른 요소, 닫는 태그
  `<script-x src="js/no.js?v=${v}"></script-x><script1 src="js/no.js?v=${v}"></script1><link-x href="css/no.css?v=${v}"></link-x><link1 href="css/no.css?v=${v}"></link1><p src="js/no.js?v=${v}" undefined="js/no.js?v=${v}"></p><a href="css/no.css?v=${v}"></a><script «src="js/e.js?v=${v}"»></script src="js/no.js?v=${v}"></link href="css/no.css?v=${v}">`,
  // 태그 안의 공백: 줄바꿈과 탭 바로 뒤의 주소. 값 속의 한글과 =
  `<script\n«src="js/n.js?v=${v}"»></script><link\t«href="css/f.css?v=${v}"»><script title="가 a=" «src="js/o.js?v=${v}"»></script>`,
  // 경로: 하위 폴더, 대문자, 숫자, - _ .
  `<script «src="js/sub/A-b_c9.min.js?v=${v}"»></script><link «href="css/sub/A-b_c9.min.css?v=${v}"»>`,
  // 버전을 올리지 않는 아이콘: 다른 폴더, css·js 폴더, 숫자가 아닌 버전
  `<link rel="apple-touch-icon" href="icons/no.png?v=${v}"><link rel="icon" href="css/no.svg?v=${v}"><link rel="icon" href="js/no.svg?v=1a">`,
  // 주석: 앞뒤의 태그, 빈 주석, 여러 줄, --!>, --->, 속의 --·->·>, <!로 시작하지만 주석이 아닌 doctype
  `<!-- <script src="js/no.js?v=${v}"></script> --><link «href="css/c.css?v=${v}"»><!----><link «href="css/d.css?v=${v}"»><!--\n<link href="css/no.css?v=${v}">\n--><!-- <link href="css/no.css?v=${v}"> --!><script «src="js/f.js?v=${v}"»></script><!-- 끝 --->`,
  `<!-- 가 -- 나 -> 다 > <link rel="stylesheet" href="css/no-1.css?v=${v}"> --><!doctype html><script «src="js/l.js?v=${v}"»></script><!-- 끝 --><!---!><link rel="stylesheet" href="css/no.css?v=${v}"> -->`,
  `<!-- 가 --!!> <link rel="stylesheet" href="css/no.css?v=${v}"> --><p>!-- </p><script «src="js/m.js?v=${v}"»></script> -->`,
  // template: 겹친 것, 닫은 뒤, 이름의 일부일 뿐인 요소
  `<template><script src="js/no.js?v=${v}"></script><template></template><link href="css/no.css?v=${v}"></TEMPLATE ><script «src="js/g.js?v=${v}"»></script><template-x><x-template><link «href="css/e.css?v=${v}"»></x-template></template-x>`,
  // 글자 요소: title·textarea 안의 태그·주석 모양, 안에 적은 제 이름, 이름의 일부일 뿐인 요소
  `<title><!-- src="js/no.js?v=${v}"</TITLE><title>title /title <script src="js/no.js?v=${v}"></title><textarea title="a > b"></b><script src="js/no.js?v=${v}"></textarea ><script «src="js/h.js?v=${v}"»></script>`,
  // 닫는 태그에서 글자 하나를 빼거나 다른 글자를 끼운 것은 글자다.
  ['title', 'textarea'].map(name => `<${name}>${typos(name).filter(typo => !typo.startsWith(name)).map(typo => `</${typo}`).join(' ')} <script src="js/no.js?v=${v}"></${name}>`).join(''),
  `<title>가 <title</title><script «src="js/p.js?v=${v}"»></script><title>나 <-title <//title <script src="js/no.js?v=${v}"></title>`,
  `<title-x><script «src="js/i.js?v=${v}"»></script></title-x><x-title><script «src="js/j.js?v=${v}"»></script></x-title>`,
  // 글자 하나를 빼거나 겹친 이름은 다른 이름이다: 태그, 속성, 글자 요소, template
  [...typos('script').map(name => `<${name} src="js/no.js?v=${v}"></${name}>`), ...typos('link').map(name => `<${name} href="css/no.css?v=${v}">`)].join(''),
  `<script ${typos('src').map(name => `${name}="js/no.js?v=${v}"`).join(' ')} «src="js/q.js?v=${v}"»></script><link ${typos('href').map(name => `${name}="css/no.css?v=${v}"`).join(' ')} «href="css/g.css?v=${v}"»>`,
  ['script', 'title', 'textarea', 'noscript', 'template'].flatMap(typos).map((name, i) => `<${name}><script «src="js/r${i}.js?v=${v}"»></script></${name}>`).join(''),
  // 앞에 글자가 몇 개 붙어도 다른 속성이고, 이름의 길이와 관계없이 값 속의 주소는 참조가 아니다.
  `<script ${Array.from({length: 9}, (_, i) => `${'a'.repeat(i + 1)}src="js/no.js?v=${v}" ${'b'.repeat(i + 1)}=' src="js/no.js?v=${v}" '`).join(' ')} «src="js/v.js?v=${v}"»></script>`,
  // 주석·값·글자 요소 속의 모든 글자
  `<!-- ${all()} <link href="css/no.css?v=${v}"> --><script a="${all('"')} a=" b='${all("'")} src="js/no.js?v=${v}" ' «src="js/s.js?v=${v}"»></script><title>${all()}<link href="css/no.css?v=${v}"></title>`,
  // 외부 주소, 태그 밖의 글자
  `<script src="https://cdn.example.test/js/no.js?v=${v}"></script><p title="<!--">src="js/no.js?v=${v}"</p><script «src="js/k.js?v=${v}"»></script>`,
].join('\n')}
`;
  // 워커 코드는 블록 안에 두어 실제 파일의 이름과 겹치지 않는다.
  const worker = v => `
{ ${[
  // 호출의 모양: 여러 주소, 주소 속의 괄호·따옴표·쉼표·호출 모양, 공백(전각 포함)과 줄바꿈의 자리
  `importScripts("https://cdn.example.test/lib(1).js", «"js/a.js?v=${v}"», "https://cdn.example.test/a)b(.js?v=${v}", «"js/b.js?v=${v}"»);`,
  `importScripts(\u3000"https://cdn.example.test/a,b;it's\`(1)/가-.js"\u3000,\u3000«"js/sub/A-b_c9.min.js?v=${v}"», "https://cdn.example.test/a,b;it's\`(1)/가.js", «"js/h.js?v=${v}"»\u3000\n);`,
  `importScripts(\n  «"js/i.js?v=${v}"»,\n  «"js/j.js?v=${v}"»\n);`,
  // 주석·정규식·문자열 속의 호출 모양과, 그 곁의 실제 호출
  `/* quote " */ importScripts(«"js/c.js?v=${v}"»); /* ' \` ( importScripts( */ importScripts(\n  «"js/d.js?v=${v}"»\n  , "https://cdn.example.test/importScripts(1).js?v=${v}"); // don't "`,
  `const rx1 = /["'(]/; if (rx1) importScripts( «"js/e.js?v=${v}"» ); const rx2 = /importScripts("js", "no")/;`,
  `// importScripts("js/no.js?v=${v}",\n/*\nimportScripts("js/no.js?v=${v}", "js/no.js?v=${v}"); */importScripts(«"js/f.js?v=${v}"»);`,
  `const quoted = ' importScripts("js/no.js?v=${v}") ', tick = \` importScripts("js/no.js?v=${v}") \${importScripts(«"js/g.js?v=${v}"»)}\`, icon = "js/no.js?v=${v}";`,
  `1-importScripts(«"js/l.js?v=${v}"»); 1/importScripts(«"js/m.js?v=${v}"»);`,
  `const open = "importScripts("; importScripts(«"js/n.js?v=${v}"»); const XimportScripts = () => {}; XimportScripts("js/no.js?v=${v}"); 가importScripts(«"js/o.js?v=${v}"»);`,
  // 앞뒤에 이름 글자가 붙거나 글자 하나를 빼고 겹친 이름은 다른 이름이다.
  [...word, '$'].map(char => `a${char}importScripts("js/no.js?v=${v}"); importScripts${char}("js/no.js?v=${v}");`).join(' ') + [...letters, '_', '$'].map(char => `${char}importScripts("js/no.js?v=${v}");`).join(' '),
  typos('importScripts').map(name => `${name}("js/no.js?v=${v}");`).join(' '),
  // 외부 주소 속의 모든 글자, 자리마다 모든 공백, 여럿인 주소와 공백
  [...blank].map((gap, i) => `importScripts(${gap}«"js/s${i}.js?v=${v}"»${gap},${gap}«"js/t${i}.js?v=${v}"»${gap});`).join(' '),
  `importScripts(${' \t\n'.repeat(3)}"https://cdn.example.test/${all(`${blank}"\\`)}", ${Array.from({length: 9}, (_, i) => `${' \n'.repeat(4)}«"js/r${i}.js?v=${v}"»${'\t '.repeat(4)}`).join()}, "https://cdn.example.test/${all(`${blank}"\\`)}");`,
  // 다른 이름: 이름의 일부, 대소문자만 다른 것. 한글이 붙은 이름의 호출은 검사기도 참조로 읽는다.
  `const myimportScripts = () => {}, $importScripts = myimportScripts, _importScripts = myimportScripts, x1importScripts = myimportScripts, importscripts = myimportScripts, ImportScripts = myimportScripts;`,
  `myimportScripts("js/no.js?v=${v}"); $importScripts("js/no.js?v=${v}"); _importScripts("js/no.js?v=${v}"); x1importScripts("js/no.js?v=${v}"); importscripts("js/no.js?v=${v}"); ImportScripts("js/no.js?v=${v}"); 설명importScripts(«"js/k.js?v=${v}"»); }`,
].join('\n')}
`;
  // 버전은 자릿수가 달라도 읽고, 올릴 때 자릿수가 늘어도 자리가 밀리지 않는다.
  for (const [end, current] of [['\n', versionOf(contents)], ['\r\n', '9'], ['\r', '12345678900']]) {
    const v = current, next = String(BigInt(current) + 1n), after = {}, before = {};
    for (const name of files) {
      before[name] = withVersion(contents[name], refsOf(name, contents[name]), v);
      const marked = (name === 'push-sw.js' ? worker : html)(v).replaceAll('\n', end), added = marked.replace(/[«»]/g, ''), expected = [];
      marked.replace(/«([^»]*)»/g, (_, source, at) => { const start = at - expected.length * 2; expected.push([start, start + source.length, source.match(/"([^?]*)/)[1], v]); });
      assert.deepEqual(refsOf(name, added).map(ref => [ref.start, ref.end, ref.path, ref.version]), expected, name);
      const own = refsOf(name, before[name]);
      assert.deepEqual(refsOf(name, before[name] + added).slice(0, own.length), own, name);
      fs.writeFileSync(path.join(root, name), before[name] + added);
      assert.equal(verdict(localRefs(name, before[name] + added)), found(name, before[name] + added), name);
      after[name] = withVersion(before[name], own, next) + marked.replace(/«([^»]*)»/g, (_, source) => source.replace(`?v=${v}`, `?v=${next}`));
    }
    const written = readFiles(root);
    for (const [args, shown, expected] of [[['--check'], `${current} (일치)`, written], [[], `${current} → ${next}`, after]]) {
      const result = run(script, [...args, '--root', root]);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), shown);
      assert.deepEqual(readFiles(root), expected);
    }
  }
  assert.deepEqual(tagsOf('p><Title>가</TITLE><LINK/>>'), [{name: 'title', closing: false, head: '<Title', start: 2, end: 9}, {name: 'title', closing: true, head: '</TITLE', start: 10, end: 18}, {name: 'link', closing: false, head: '<LINK', start: 18, end: 25}]);
  const note = `<!--${units.join('')}-->`, open = `${note}<b a="${except('"').join('')}" b='${except("'").join('')}'>`, title = `${open}<title>${units.join('')}</title>`;
  assert.deepEqual(tagsOf(title).map(tag => [tag.head, tag.start, tag.end]), [['<b', note.length, open.length], ['<title', open.length, open.length + 7], ['</title', title.length - 8, title.length]]);
});

test('서비스 워커에 더한 시험 코드는 그 파일의 이름·문법·줄 끝과 섞이지 않고, --check는 파일을 바꾸지 않는다', t => {
  const root = fixture(t), contents = readFiles(root), small = smallWorker(versionOf(contents));
  const check = text => {
    const before = {...contents, 'push-sw.js': text};
    fs.writeFileSync(path.join(root, 'push-sw.js'), text);
    const result = run(script, ['--root', root, '--check']);
    assert.deepEqual(readFiles(root), before, '--check는 네 파일을 바꾸지 않는다');
    return result;
  };
  for (const own of [contents['push-sw.js'], `const rx = 1, quoted = 1;\n${small}`, `${small}const r\\u0078 = 1;`, `${small}// 끝 안내`, `${small}/* 끝 */`.replaceAll('\n', '\r\n'), `${small}// 끝 안내\n`.replaceAll('\n', '\r'), `${small}// 끝 안내\u2028`,
    `${small}const text = "abc\\\r\ndef";`, `"use strict";\n${small}`, `${small}const text = "\\123";`, `#!/usr/bin/env node\n${small}`, `${small}// A\0B\n`]) {
    const alone = check(own);
    assert.equal(alone.status, 0, `${alone.stderr}${JSON.stringify(own)}`);
    for (const end of ['\n', '\r\n', '\r']) {
      const passed = check(atEnd(own, 'const rx = 2, quoted = 2;', end));
      assert.equal(passed.status, 0, passed.stderr);
      const text = atEnd(own, `const rx = 2, quoted = 2;${end}eval("1");`, end), failed = check(text), line = lineAtEnd(own, end) + 1;
      assert.ok(text.startsWith(own));
      assert.equal(text.split(/\r\n|[\n\r\u2028\u2029]/)[line - 1], 'eval("1");');
      assert.equal(failed.status, 1);
      assert.equal(failed.stderr, refused('push-sw.js', `${line}행 eval("1"); (${why.word})`));
    }
  }
});

// 실제 검사기에서 뜻이 바뀌지 않는 편집만 만든다. 예시는 최상위 이름을 새로 선언하지 않고,
// 실행하지 않는 함수 표현식 내부에 중첩·블록을 둔다(비엄격 모드의 블록 함수가 main을 덮지 않게).
function declarationEdits(source) {
  const main = functionDeclaration(source, 'main');
  const insertSpaceBeforeParen = (text, name) => {
    const decl = functionDeclaration(text, name);
    return `${text.slice(0, decl.nameEnd)} ${text.slice(decl.nameEnd)}`;
  };
  const prependBefore = (text, name, prefix) => {
    const decl = functionDeclaration(text, name);
    return `${text.slice(0, decl.start)}${prefix}${text.slice(decl.start)}`;
  };
  // 이미 첫 줄에 해시뱅이 있어도 두 줄로 만들지 않는다. JS의 다섯 줄 끝도 그대로 시험한다.
  const withoutHashbang = source.replace(/^#![^\r\n\u2028\u2029]*(?:\r\n|[\r\n\u2028\u2029])?/, '');
  const hashbang = end => '#!/usr/bin/env node' + end + withoutHashbang;
  return {
    mainSpace: insertSpaceBeforeParen(source, 'main'),
    indent: prependBefore(source, 'main', '  '),
    comment: prependBefore(source, 'main', '/*\nfunction main(args) {}\n*/\n'),
    literals: prependBefore(source, 'main', '// function main(args) {}\n;void "function main(args) {}";\nvoid `function main(args) {}`;\nvoid /function main(args) {}/;\n'),
    nested: prependBefore(source, 'main', ';void function () { function main(args) {} }\n;void function () { { function main(args) {} } }\n;void function main(args) {};\n'),
    tokenSpace: `${source.slice(0, main.start)}  function /* note */ main /* note */ \n${source.slice(main.nameEnd)}`,
    refSpace: insertSpaceBeforeParen(source, 'refOf'),
    htmlSpace: insertSpaceBeforeParen(source, 'htmlRefs'),
    workerSpace: insertSpaceBeforeParen(source, 'workerRefs'),
    refComment: prependBefore(insertSpaceBeforeParen(source, 'refOf'), 'refOf', '/* function refOf(a) { */\n'),
    htmlComment: prependBefore(insertSpaceBeforeParen(source, 'htmlRefs'), 'htmlRefs', '/* function htmlRefs(a) { */\n'),
    hashbang: hashbang('\n'), hashbangCRLF: hashbang('\r\n'), hashbangCR: hashbang('\r'),
    hashbangLS: hashbang('\u2028'), hashbangPS: hashbang('\u2029'),
  };
}
// 실제 main만 새 이름으로 바꾼다(필요하면 그 앞에 전달 함수를 둔다). 원본의 다른 선언과 충돌해 문법 오류로 우연히 막히면 안 된다.
function renameMain(source, wrapper = () => '') {
  const decl = functionDeclaration(source, 'main');
  for (let name = 'main0'; ; name += '0') {
    if (source.includes(name)) continue;
    const renamed = `${source.slice(0, decl.start)}${wrapper(name)}${source.slice(decl.start, decl.nameStart)}${name}${source.slice(decl.nameEnd)}`;
    if (parses(renamed)) return renamed;
  }
}

// CLI 쪽의 실제 main을 그대로 호출하되, 인수만 바꾸는 대조군이다. 원본의 매개변수 이름·오류 문구를 찾거나 바꾸지 않는다.
// 알려진 잘못된 인수 '?'만 무시하는 경우와 모든 인수를 버리는 경우를 구분한다. 새 main 앞까지 읽는 로더에는 둘 다 닿지 않는다.
function argumentControls(source) {
  return {
    ignoreUnknown: renameMain(source, name => `function main(input) { return ${name}(input.filter(arg => arg !== "?")); }\n`),
    discardAll: renameMain(source, name => `function main() { return ${name}([]); }\n`),
  };
}

test('판정 함수 로딩은 CLI 인수 검증과 무관하고 원본 파일에 접근하지 않는다', t => {
  const root = fixture(t), entry = path.join(root, 'scripts/bump-asset-version.cjs'), source = fs.readFileSync(script, 'utf8');
  fs.mkdirSync(path.dirname(entry));
  const before = snapshot(root);
  const mainDecl = functionDeclaration(source, 'main', '판정 함수와 CLI를 나누는 main 선언이 하나여야 한다');
  const assertPredicatesMatch = text => {
    fs.writeFileSync(entry, text);
    const loaded = loadPredicates(entry);
    for (const name of files) {
      const content = fs.readFileSync(path.join(root, name), 'utf8');
      assert.deepEqual(loaded.localRefs(name, content), localRefs(name, content), name);
    }
    const value = 'js/a.js?v=907';
    assert.deepEqual(loaded.refOf('src', value, 0, value, false), refOf('src', value, 0, value, false));
    assert.deepEqual(loaded.forbidden, checkerForbidden);
    assert.deepEqual(changed(snapshot(root), before), [], 'CLI 실행으로 원본이 바뀌면 안 된다');
  };
  // 실제 CLI에서 효과를 따로 확인하는 대조군도 로더에서는 실행하지 않는다. 원본의 인수 판단이 이미 고장 나도 로딩은 성공해야 한다.
  for (const text of [source, ...Object.values(argumentControls(source)), source + '\nthrow Error("CLI에 닿았다");\n']) assertPredicatesMatch(text);
  const edits = declarationEdits(source);
  for (const edited of Object.values(edits)) {
    assertPredicatesMatch(edited);
    // 실제 main을 바꾸면 주석·문자열·중첩·표현식 예시에 기대지 않고 경계 누락으로 멈춘다.
    fs.writeFileSync(entry, renameMain(edited));
    assert.throws(() => loadPredicates(entry), /main 선언이 하나여야 한다/);
    assert.deepEqual(changed(snapshot(root), before), []);
  }
  const beforeMain = code => `${source.slice(0, mainDecl.start)}${code}\n${source.slice(mainDecl.start)}`;
  // 사본 안의 값을 밖에서 본다. 실제 판정 부분은 안쪽 함수로 감싸고, 로더가 읽는 세 이름은 바깥에 따로 둔다. 바깥의 refOf는 이 시험이 만든 것이어서, 검사기의 함수를 부르거나 고치지 않고도 안쪽의 값을 돌려준다.
  const answering = (code, value) => `const {refOf, localRefs, forbidden} = (() => {\n${source.slice(0, mainDecl.start).replace(/^#!/, '//')}${code}\nreturn {refOf: () => ${value}, localRefs, forbidden};\n})();\n${source.slice(mainDecl.start)}`;
  // 로더가 돌려주는 이름 목록은 소스의 글자에서 뽑거나 따로 적은 것이 아니라 검사기의 forbidden 그 자체다. 검사기가 목록이나 함수를 동결해도 같다.
  for (const code of ['', 'for (const value of [forbidden, localRefs, refOf]) Object.freeze(value);']) {
    assertPredicatesMatch(beforeMain(code));
    fs.writeFileSync(entry, answering(code, 'forbidden'));
    const loaded = loadPredicates(entry);
    assert.equal(loaded.forbidden, loaded.refOf());
  }
  assertPredicatesMatch(beforeMain(`if (__filename !== ${JSON.stringify(entry)} || __dirname !== ${JSON.stringify(path.dirname(entry))}) throw Error("경로");`));
  // 세 내장 모듈은 두 표기가 같은 것을 받고, 파일 함수도 꺼내기만 하면 막지 않는다. 부르면 막는 것은 아래에서 본다.
  assertPredicatesMatch(beforeMain('for (const name of ["fs", "path", "vm"]) if (require(name) !== require(`node:${name}`)) throw Error(name);'));
  for (const name of ['fs', 'node:fs']) assertPredicatesMatch(beforeMain(`void function ({readFileSync, writeFileSync}) {}(require("${name}"));`));
  // 다른 내장 모듈과 파일은 어떤 표기로도 받지 못한다.
  const requests = [...builtinModules.flatMap(name => [name, `node:${name}`, `node:node:${name}`]), './bump-asset-version.cjs', entry];
  fs.writeFileSync(entry, answering('', `${JSON.stringify(requests)}.filter(name => { try { require(name); return true; } catch { return false; } })`));
  assert.deepEqual(loadPredicates(entry).refOf().sort(), ['fs', 'node:fs', 'node:path', 'node:vm', 'path', 'vm']);
  // 경계를 찾을 수 없거나 모호하거나 문법 오류면 평가 전에 멈춘다.
  const asyncMain = `${source.slice(0, mainDecl.start)}async ${source.slice(mainDecl.start)}`;
  const genMain = `${source.slice(0, mainDecl.start + 'function'.length)}*${source.slice(mainDecl.start + 'function'.length)}`;
  for (const text of [
    renameMain(source),
    `${source}\nfunction main(args) {}\n`,
    `${source}\n  function /* dup */ main (args) {}\n`,
    asyncMain,
    genMain,
  ]) {
    fs.writeFileSync(entry, text);
    assert.throws(() => loadPredicates(entry), /main 선언이 하나여야 한다/);
    assert.deepEqual(changed(snapshot(root), before), []);
  }
  for (const broken of [`const broken = ;\n${source}`, `${source}\nconst broken = ;\n`]) {
    fs.writeFileSync(entry, broken);
    assert.throws(() => loadPredicates(entry), /JS 문법이 맞아야 한다/);
    assert.deepEqual(changed(snapshot(root), before), []);
  }
  // 경계 앞에 파일 읽기/쓰기가 추가되더라도 사본의 파일 접근부터 막는다(공백·들여쓰기·블록 주석 편집 포함).
  // 끼워 넣는 코드는 검사기가 fs를 어떤 이름으로 받아 두었는지에 기대지 않고, 두 표기로 직접 불러와 바로 부르거나 꺼내서 부른다.
  const fileCalls = operation => ['fs', 'node:fs'].flatMap(name => {
    const args = `(${JSON.stringify(path.join(root, files[0]))}, ${JSON.stringify(operation === 'readFileSync' ? 'utf8' : 'loader')});`;
    return [`require("${name}").${operation}${args}`, `{ const {${operation}: call} = require("${name}"); call${args} }`];
  });
  for (const base of [source, edits.mainSpace, edits.indent, edits.comment, edits.hashbang]) {
    const boundary = functionDeclaration(base, 'main');
    for (const call of ['readFileSync', 'writeFileSync'].flatMap(fileCalls)) {
      fs.writeFileSync(entry, `${base.slice(0, boundary.start)}${call}\n${base.slice(boundary.start)}`);
      assert.throws(() => loadPredicates(entry), /판정 함수 로딩\/호출은 파일에 접근하지 않는다/);
      assert.deepEqual(changed(snapshot(root), before), []);
    }
  }
  // 실제 판정 함수 안에서 파일을 읽거나 쓰도록 고장 내도 같은 보호가 적용된다(공백·블록 주석 편집 포함).
  for (const base of [source, edits.refSpace, edits.htmlSpace, edits.workerSpace, edits.refComment, edits.htmlComment, edits.hashbang]) {
    for (const [name, call] of ['refOf', 'htmlRefs', 'workerRefs'].flatMap(name => ['readFileSync', 'writeFileSync'].flatMap(fileCalls).map(call => [name, call]))) {
      const target = functionDeclaration(base, name);
      const text = `${base.slice(0, target.bodyStart)} ${call}${base.slice(target.bodyStart)}`;
      assert.notEqual(text, base, name);
      fs.writeFileSync(entry, text);
      const loaded = loadPredicates(entry);
      const invoke = name === 'refOf'
        ? () => loaded.refOf('src', 'js/a.js?v=907', 0, 'ref', false)
        : name === 'htmlRefs'
          ? () => loaded.localRefs('index.html', '<script src="js/a.js?v=907"></script>')
          : () => loaded.localRefs('push-sw.js', 'importScripts("js/a.js?v=907");');
      assert.throws(invoke, /판정 함수 로딩\/호출은 파일에 접근하지 않는다/);
      assert.deepEqual(changed(snapshot(root), before), []);
    }
  }
  // 함수 선언 위치 찾기의 경계: ECMAScript 공백 25개, 복잡한 기본값 매개변수, 비선언 구문 구분.
  for (const gap of blank) {
    const sample = `function${gap}main${gap}(args)${gap}{ return 1; }`;
    const [decl] = functionDeclarations(sample, 'main');
    assert.ok(decl, `공백 U+${gap.charCodeAt(0).toString(16).padStart(4, '0')}`);
    assert.equal(sample.slice(decl.nameStart, decl.nameEnd), 'main');
    assert.equal(sample[decl.bodyStart - 1], '{');
    assert.ok(parses(`${sample.slice(0, decl.bodyStart)} args = [];${sample.slice(decl.bodyStart)}`));
  }
  const tricky = 'const a = 1\n/a/\nfunction main() {}\nfunction /* c */ main (x = ") {", y = /* { */ {k: () => { return 1; }}, z = /\\{/, t = `${1}{`) /* { */ { return x; }';
  const [trickyDecl] = functionDeclarations(tricky, 'main');
  assert.ok(trickyDecl);
  assert.equal(tricky.slice(trickyDecl.bodyStart), ' return x; }');
  for (const nonDecl of [
    '/* function main(args) {} */',
    '// function main(args) {}',
    'const s = "function main(args) {}";',
    'const f = function main(args) {};',
    '(function main(args) {});',
    'function outer() { function main(args) {} }',
    '{ function main(args) {} }',
    'if (1) function main(args) {}',
    'lbl: function main(args) {}',
    'async function main(args) {}',
    'async /* c */ function main(args) {}',
    'function* main(args) {}',
    'functionmain(args)\n{}',
    'function main2(args) {}',
    'function main𠮷(args) {}',
    'function main\\u0031(args) {}',
  ]) assert.deepEqual(functionDeclarations(nonDecl, 'main'), [], nonDecl);
  assert.equal(functionDeclarations('async\nfunction main(args) {}', 'main').length, 1);
  assert.equal(functionDeclarations('async /*\n*/ function main(args) {}', 'main').length, 1);
});

test('판정 함수 로딩 중에 전역 속성이 바뀌면 원래대로 되돌리고 멈춘다', t => {
  const entry = path.join(fixture(t), 'scripts/bump-asset-version.cjs'), source = fs.readFileSync(script, 'utf8'), at = functionDeclaration(source, 'main').start;
  fs.mkdirSync(path.dirname(entry));
  let name = 'bumpAssetVersionProbe', calls = 0;
  while (Object.hasOwn(globalThis, name)) name += '0';
  const touch = () => { calls++; };
  const plain = {writable: true, enumerable: true, configurable: true};
  // 속성이 없는 것과 값이 undefined인 것은 다르다.
  const states = {없음: undefined, 객체: {...plain, value: {}}, undefined: {...plain, value: undefined}, 읽기전용: {...plain, value: {}, writable: false}, 접근자: {get: touch, set: touch, enumerable: true, configurable: true}};
  const define = value => `Object.defineProperty(globalThis, ${JSON.stringify(name)}, {configurable: true, ${value}});`;
  const changes = {
    그대로: '', 덮어씀: define('value: 123'), '값만 같은 새 객체': define('value: {}'), 'undefined로': define('value: undefined'), 삭제: `delete globalThis[${JSON.stringify(name)}];`,
    '열거 설정만': define('enumerable: false'), '쓰기 설정만': define('writable: true'), 'getter만': define('get() {}'), 'setter만': define('set(value) {}'),
  };
  // 바꾸기 전과 같아지는 조합
  const unchanged = ['없음 · 삭제', 'undefined · undefined로', '객체 · 쓰기 설정만', 'undefined · 쓰기 설정만'];
  try {
    for (const [state, descriptor] of Object.entries(states)) for (const [change, code] of Object.entries(changes)) for (const stop of ['', 'throw Error("평가 중단");']) {
      const label = `${state} · ${change}`;
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
      fs.writeFileSync(entry, `${source.slice(0, at)}${code}${stop}\n${source.slice(at)}`);
      const altered = change !== '그대로' && !unchanged.includes(label);
      let failure;
      try { loadPredicates(entry); } catch (error) { failure = error; }
      const [first, ...rest] = failure ? failure.message.split('\n') : [];
      assert.equal(first, altered ? `판정 함수 로딩은 전역 속성을 바꾸지 않는다: ${name}` : stop ? '평가 중단' : undefined, label);
      // 평가가 실패했으면 원래 오류도 남는다.
      assert.equal((altered ? failure.cause : failure)?.message, stop ? '평가 중단' : undefined, label);
      if (altered) assert.equal(rest.join().includes('평가 중단'), stop !== '', label);
      const now = Object.getOwnPropertyDescriptor(globalThis, name);
      assert.deepEqual(now, descriptor, label);
      assert.equal(now?.value, descriptor?.value, label);
    }
  } finally {
    delete globalThis[name];
  }
  // 비교하고 되돌리는 데 쓰는 전역 자체가 망가져도 되돌린다.
  const world = globalThis;
  for (const [broken, value] of Object.entries({Object, Reflect, globalThis})) {
    fs.writeFileSync(entry, `${source.slice(0, at)}globalThis.${broken} = undefined;\n${source.slice(at)}`);
    try {
      assert.throws(() => loadPredicates(entry), new RegExp(`전역 속성을 바꾸지 않는다: ${broken}$`));
      assert.equal(world[broken], value);
    } finally {
      world[broken] = value;
    }
  }
  // 잠근 속성은 전역에 남기지 않으려고 보통 객체에서 본다. 되돌리지 못한 이름과 평가 오류를 함께 알리고, 되돌릴 수 있는 것은 모두 되돌린다.
  const old = {}, stopped = Error('평가 중단');
  const locks = {
    '덮어쓰고 잠금': [{value: 123, writable: false, configurable: false}, 123],
    '덮어쓰고 쓸 수 있게 잠금': [{value: 123, writable: true, configurable: false}, old],
    '접근자로 바꿔 잠금': [{get: touch, configurable: false}],
    '잠그기만': [{configurable: false}, old],
  };
  // 잠글 이름과 알릴 때의 모양. 이름에 무엇이 들었든, 얼마나 길든 한 줄에서 빠짐없이 구분되어야 한다.
  const keys = [
    ['kept', 'kept'], ['added', 'added'], ['', "''"], ['a, b', "'a, b'"], ['a\nb', "'a\\nb'"], ['a, b\n', "'a, b\\n'"],
    [`${'a'.repeat(82)}\nb`, `'${'a'.repeat(82)}\\nb'`], [`${'!'.repeat(10000)}X`, `'${'!'.repeat(10000)}X'`], ['a\u2028b\u200b', "'a\\u{2028}b\\u{200b}'"], ['Symbol(a)', "'Symbol(a)'"],
    [Symbol('a'), 'Symbol(a)'], [Symbol('심볼'), "Symbol('심볼')"], [Symbol('a), Symbol(b'), "Symbol('a), Symbol(b')"], [Symbol('a\nb'), "Symbol('a\\nb')"], [Symbol(''), "Symbol('')"], [Symbol(), 'Symbol()'],
    ['\u3164', "'\\u{3164}'"], [Symbol('a\u034f\u115f\ufe0f\u{e0100}\u2800\u{13441}\u{13442}\u{16fe4}\u{1d159}'), "Symbol('a\\u{34f}\\u{115f}\\u{fe0f}\\u{e0100}\\u{2800}\\u{13441}\\u{13442}\\u{16fe4}\\u{1d159}')"], [Symbol('한 e\u0301 😀'), "Symbol('한 e\u0301 😀')"],
  ];
  for (const [lock, [descriptor, left]] of Object.entries(locks)) for (const [key, shown] of keys) for (const failed of [false, true]) {
    const label = `${lock} · ${shown.slice(0, 40)} · ${failed}`, box = {kept: old, value: old, gone: old};
    // 있던 이름, 더한 이름, 심볼 차례로 알린다.
    const names = key === 'kept' ? 'kept, value, gone, extra' : typeof key === 'symbol' ? `value, gone, extra, ${shown}` : `value, gone, ${shown}, extra`;
    assert.throws(() => keepOwn(box, () => {
      Object.defineProperty(box, key, descriptor);
      box.value = {};
      delete box.gone;
      box.extra = 1;
      if (failed) throw stopped;
    }), error => {
      assert.equal(error.message.split('\n')[0], `판정 함수 로딩은 전역 속성을 바꾸지 않는다: ${names} (되돌리지 못함: ${shown})`, label);
      assert.equal(error.message.includes('평가 오류: Error: 평가 중단'), failed, label);
      assert.equal(error.cause, failed ? stopped : undefined, label);
      return true;
    });
    assert.deepEqual(Object.keys(box).filter(name => name !== key).sort(), ['gone', 'kept', 'value'].filter(name => name !== key), label);
    for (const name of ['value', 'gone']) assert.equal(box[name], old, label);
    if (key === 'kept') assert.equal(Object.getOwnPropertyDescriptor(box, key).value, left, label);
  }
  // 여러 이름이 섞여도 하나하나 구분된다.
  const mixed = {};
  assert.throws(() => keepOwn(mixed, () => {
    for (const [key] of keys.slice(3, 5).concat(keys.slice(9, 16))) Object.defineProperty(mixed, key, {value: 1});
    mixed.a = 1;
    mixed.b = 1;
  }), error => {
    const locked = "'a, b', 'a\\nb', 'Symbol(a)'", symbols = "Symbol(a), Symbol('심볼'), Symbol('a), Symbol(b'), Symbol('a\\nb'), Symbol(''), Symbol()";
    assert.equal(error.message, `판정 함수 로딩은 전역 속성을 바꾸지 않는다: ${locked}, a, b, ${symbols} (되돌리지 못함: ${locked}, ${symbols})`);
    return true;
  });
  // 평가 오류를 글로 적는 동안 그 오류에 든 코드가 되돌린 것을 또 바꾸거나 실패해도, 알릴 이름과 원래 오류는 남고 전역도 그대로다. 그 코드를 부르는 횟수(runs)는 아직 없는 stack 글을 만들 때의 한 번뿐이다.
  let box, ran;
  const damage = () => { ran++; box.value = {}; box.extra = 1; throw Error('표시 실패'); };
  const withDamage = (error, key) => Object.defineProperty(error, key, {get: damage});
  const unread = '글로 적지 못했다(cause에 있다)', object = '객체(cause에 있다)';
  const group = (list, change) => { change?.(list); return Object.assign(new AggregateError([], '묶음'), {errors: list}); };
  const revoked = Proxy.revocable([], {}), traps = {get: damage, has: damage, ownKeys: damage, getPrototypeOf: damage, getOwnPropertyDescriptor: damage};
  revoked.revoke();
  const made = error => { assert.ok(error.stack); return error; }, simple = () => Error('평가 중단');
  const fromNode = () => { try { Buffer.alloc(''); } catch (error) { error.message = '평가 중단'; return error; } };
  const around = Error('바깥'), inside = Error('안쪽', {cause: around});
  around.cause = inside;
  const thrown = {
    '보통 오류': [stopped, ['Error: 평가 중단']],
    '사용자 정의 출력': [Object.assign(Error('평가 중단'), {[inspect.custom]: damage}), ['Error: 평가 중단']],
    'cause의 사용자 정의 출력': [Error('평가 중단', {cause: {[inspect.custom]: damage}}), ['Error: 평가 중단', object]],
    'stack 접근자': [withDamage(Error('평가 중단', {cause: Error('안쪽')}), 'stack'), [unread, 'Error: 안쪽'], 1],
    'stack이 글이 아님': [Object.assign(Error('평가 중단'), {stack: {}}), [unread]],
    // stack 글이 이미 있으면(만들었거나 지정했으면) 그 글을 그대로 적고, 글이 될 값은 읽지 않는다.
    ...Object.fromEntries([['name', simple, 'Error: 평가 중단'], ['message', simple, 'Error: 평가 중단'], ['code', fromNode, 'TypeError [ERR_INVALID_ARG_TYPE]: 평가 중단']].flatMap(([key, create, text]) => [
      [`${key} 접근자 · 없는 stack`, [withDamage(create(), key), [unread], 1]],
      [`${key} 접근자 · 만든 stack`, [withDamage(made(create()), key), [text]]],
      [`${key} 접근자 · 지정한 stack`, [withDamage(Object.assign(create(), {stack: '지정한 글'}), key), ['지정한 글']]],
    ])),
    '원형이 Proxy · 없는 stack': [Object.setPrototypeOf(simple(), new Proxy({}, traps)), [unread], 1], '원형이 Proxy · 만든 stack': [Object.setPrototypeOf(made(simple()), new Proxy({}, traps)), ['Error: 평가 중단']],
    'cause 접근자': [withDamage(Error('평가 중단'), 'cause'), ['Error: 평가 중단']],
    'Symbol.toStringTag 접근자': [withDamage(Error('평가 중단'), Symbol.toStringTag), ['Error: 평가 중단']],
    Proxy: [new Proxy({}, traps), [object]],
    함수: [withDamage(() => {}, 'name'), [object]], '원형 없는 객체': [Object.create(null), [object]],
    '돌고 도는 cause': [around, ['Error: 바깥', 'Error: 안쪽']],
    '여러 오류': [new AggregateError([Error('하나'), 'a\nb', Error('둘')], '묶음', {cause: 0}), ['AggregateError: 묶음', '0', 'Error: 하나', "'a\\nb'", 'Error: 둘']],
    'errors 접근자': [withDamage(group([]), 'errors'), ['AggregateError: 묶음']],
    'errors에 배열 메서드가 없음': [group([Error('하나')], list => { Object.setPrototypeOf(list, null); }), ['AggregateError: 묶음', 'Error: 하나']],
    'errors의 원소가 접근자': [group([0, Error('하나')], list => withDamage(list, 0)), ['AggregateError: 묶음', 'Error: 하나']],
    'errors의 원소를 못 읽음': [group([withDamage(Error('하나'), 'stack'), Error('둘')]), ['AggregateError: 묶음', unread, 'Error: 둘'], 1],
    'errors에 덧붙인 속성': [group([Error('하나')], list => { for (const key of ['01', '4294967295', '-1', '1.5', '1e1', ' 1', '이름', Symbol('0')]) list[key] = withDamage(Error('덧붙임'), 'stack'); }), ['AggregateError: 묶음', 'Error: 하나']],
    'errors의 원소가 띄엄띄엄 있음': [group([, Error('하나')], list => { list[4294967294] = Error('끝'); list[10] = Error('열'); }), ['AggregateError: 묶음', 'Error: 하나', 'Error: 열', 'Error: 끝']],
    'errors의 길이만 큼': [group([Error('하나')], list => { list.length = 2 ** 32 - 1; }), ['AggregateError: 묶음', 'Error: 하나']],
    'errors가 Proxy': [group(new Proxy([Error('하나')], traps)), ['AggregateError: 묶음']], 'errors가 취소된 Proxy': [group(revoked.proxy), ['AggregateError: 묶음']],
    문자열: ['평가 중단', ["'평가 중단'"]], 심볼: [Symbol('a\nb'), ["Symbol('a\\nb')"]], undefined: [undefined, ['undefined']], null: [null, ['null']],
  };
  const formatter = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
  const errorLines = problem => problem.message.split('\n').slice(1).filter(line => !/^ +at /.test(line)).join('\n');
  for (const [label, [error, lines, runs = 0]] of Object.entries(thrown)) {
    box = {value: old};
    ran = 0;
    assert.throws(() => keepOwn(box, () => {
      for (const key of ['added', '']) Object.defineProperty(box, key, {value: 1});
      box.value = {};
      throw error;
    }), problem => {
      assert.equal(problem.message.split('\n')[0], "판정 함수 로딩은 전역 속성을 바꾸지 않는다: value, added, '' (되돌리지 못함: added, '')", label);
      assert.equal(errorLines(problem), `평가 오류: ${lines.join('\n안쪽 오류: ')}`, label);
      assert.ok(Object.hasOwn(problem, 'cause') && Object.is(problem.cause, error), label);
      return true;
    });
    assert.equal(ran, runs, `${label}: 오류에 든 코드를 부른 횟수`);
    assert.deepEqual(Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace'), formatter, label);
    assert.equal(box.value, old, label);
    assert.deepEqual(Object.getOwnPropertyNames(box).sort(), ['', 'added', 'value'], label);
    // 바뀐 것이 없으면 글로 적지 않고 원래 오류를 그대로 넘긴다.
    box = {value: old};
    let passed = {};
    ran = 0;
    try { keepOwn(box, () => { throw error; }); } catch (same) { passed = same; }
    assert.ok(Object.is(passed, error), label);
    assert.equal(ran, 0, label);
    assert.deepEqual(box, {value: old}, label);
  }
  // 오류가 난 자리도 남고, 성공한 결과는 바로 그 값이다.
  assert.throws(() => keepOwn(box, () => { box.value = {}; throw stopped; }), problem => problem.message.endsWith(`\n평가 오류: ${stopped.stack}`));
  assert.equal(keepOwn(box, () => old), old);
  // 아직 없던 stack도 Node가 만드는 글 그대로 적는다. 글을 만드는 함수가 없었든, 값이나 접근자로 따로 있었든 부르지 않고 원래 설정대로 돌려놓는다.
  class Named extends Error { get name() { return '이름'; } }
  const creates = [simple, fromNode, () => new Named('여러\n줄'), () => new DOMException('평가 중단', '이름'), () => Object.assign(Error(), {name: ''}), () => Object.setPrototypeOf(simple(), null)];
  const format = error => { if (!(error instanceof assert.AssertionError)) ran++; return '다른 글'; };
  const setFormatter = own => { delete Error.prepareStackTrace; if (own) Object.defineProperty(Error, 'prepareStackTrace', own); };
  for (const own of [formatter, undefined, {value: format, writable: false, enumerable: true, configurable: true}, {get: () => format, set: undefined, enumerable: false, configurable: true}]) {
    for (const [first, error] of creates.map(create => [0, 1].map(create))) {
      const text = first.stack;
      ran = 0;
      try {
        setFormatter(own);
        assert.throws(() => keepOwn(box, () => { box.value = {}; throw error; }), problem => problem.message.endsWith(`\n평가 오류: ${text}`), text);
        assert.deepEqual(Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace'), own, text);
      } finally { setFormatter(formatter); }
      assert.equal(ran, 0, text);
    }
  }
  // 먼저 되돌리고 나서 글로 적고, 되돌리지 못한 것은 그 뒤에 센다. 적는 동안 잠근 속성도 알린다.
  let seen;
  const locking = Object.defineProperty(Error('평가 중단'), 'stack', {get() {
    seen = box.value;
    Object.defineProperty(box, 'value', {writable: false, configurable: false});
    Object.defineProperty(box, 'late', {value: 1});
  }});
  assert.throws(() => keepOwn(box, () => { box.value = {}; throw locking; }), problem => {
    assert.equal(problem.message, `판정 함수 로딩은 전역 속성을 바꾸지 않는다: value (되돌리지 못함: value, late)\n평가 오류: ${unread}`);
    assert.equal(problem.cause, locking);
    return true;
  });
  assert.equal(seen, old, '글로 적기 전에 되돌린다');
  assert.equal(box.value, old);
  // 던져진 것이 전역을 가리켜도 전역의 접근자를 부르지 않는다. 잠긴 접근자는 전역에 남기지 않으려고 보통 객체에서 본다.
  // 바로 든 값, 접근자, 상속. Node가 만든 오류는 code도 본다. 한 값을 읽는 동안 다른 값이 바뀌어도(swap) 읽은 값만 쓴다. 접근자와 상속이라는 이유만으로 글을 버리지는 않는다.
  const access = (error, key, value = 'target') => `Object.defineProperty(${error}, "${key}", {get: () => ${value}})`;
  const inherit = (error, key) => `Object.setPrototypeOf(${error}, Object.create(Error.prototype, {${key}: {value: target}}))`;
  const swap = (error, key, other) => `Object.defineProperty(${error}, "${key}", {get() { this.${other} = target; return "읽은 값"; }})`;
  const node = change => `(() => { try { Buffer.alloc(""); } catch (error) { error.message = "평가 중단"; ${change} return error; } })()`;
  const ordinary = 'Error("평가 중단")', inner = error => `Error("평가 중단", {cause: ${error}})`, late = (error, key) => `(error => { error.stack; error.${key} = target; return error; })(${error})`;
  const nodeText = 'TypeError [ERR_INVALID_ARG_TYPE]: 평가 중단';
  const pointing = {
    ...Object.fromEntries([
      ...[access(ordinary, 'name'), access(ordinary, 'message'), inherit(ordinary, 'name'), inherit('Error()', 'message'), node('error.code = target;'), access(node(''), 'code'), swap(ordinary, 'name', 'message')].map(code => [code, unread]),
      [swap(ordinary, 'message', 'name'), 'Error: 읽은 값'], [swap(node(''), 'code', 'message'), 'TypeError [읽은 값]: 평가 중단'], [swap(node(''), 'code', 'name'), 'TypeError [읽은 값]: 평가 중단'],
      [late(ordinary, 'name'), 'Error: 평가 중단'], [late(ordinary, 'message'), 'Error: 평가 중단'], [late(node(''), 'code'), nodeText],
    ].flatMap(([code, text]) => [[code, [text]], [inner(code), ['Error: 평가 중단', text]]])),
    [access(ordinary, 'name', '"이름"')]: ['이름: 평가 중단'], 'new (class extends Error { get name() { return "이름"; } })("평가 중단")': ['이름: 평가 중단'], 'new DOMException("평가 중단", "이름")': ['이름: 평가 중단'],
    [node('')]: [nodeText], [`Object.assign(${ordinary}, {code: target})`]: ['Error: 평가 중단'], [access(ordinary, 'code')]: ['Error: 평가 중단'],
    'Error("평가 중단")': ['Error: 평가 중단'], 'Error("평가 중단", {cause: target})': ['Error: 평가 중단', object], 'Object.assign(Error("평가 중단"), {target})': ['Error: 평가 중단'],
    'Error("평가 중단", {cause: Error("안쪽", {cause: target})})': ['Error: 평가 중단', 'Error: 안쪽', object], 'new AggregateError([Error("안쪽"), target], "평가 중단")': ['AggregateError: 평가 중단', 'Error: 안쪽', object],
    'Object.assign(Error("평가 중단"), {message: target})': [unread], 'Object.assign(Error("평가 중단"), {name: target, cause: Error("안쪽")})': [unread, 'Error: 안쪽'],
    target: [object], '({target})': [object], '[target]': [object], 'new Map([[target, target]])': [object], 'new Proxy(target, {})': [object],
  };
  const tag = Symbol.toStringTag, before = Object.getOwnPropertyDescriptor(globalThis, tag);
  try {
    Object.defineProperty(globalThis, tag, {get: touch, configurable: true});
    for (const [code, lines] of Object.entries(pointing)) {
      fs.writeFileSync(entry, `${source.slice(0, at)}const target = globalThis; target.${name} = 1; throw ${code};\n${source.slice(at)}`);
      const locked = Object.defineProperty({}, tag, {get: touch}), error = new Function('target', `return ${code};`)(locked);
      for (const [place, work] of Object.entries({전역: () => loadPredicates(entry), '잠긴 접근자': () => keepOwn(locked, () => { locked[name] = 1; throw error; })})) {
        const label = `${place} · ${code}`;
        let problem;
        try { work(); } catch (failure) { problem = failure; }
        assert.equal(calls, 0, label);
        assert.equal(problem.message.split('\n')[0], `판정 함수 로딩은 전역 속성을 바꾸지 않는다: ${name}`, label);
        assert.equal(errorLines(problem), `평가 오류: ${lines.join('\n안쪽 오류: ')}`, label);
        if (place !== '전역') assert.ok(Object.is(problem.cause, error), label);
        assert.ok(!Object.hasOwn(globalThis, name) && !Object.hasOwn(locked, name), label);
      }
    }
  } finally {
    if (before) Object.defineProperty(globalThis, tag, before); else delete globalThis[tag];
    delete globalThis[name];
  }
  assert.equal(calls, 0, '접근자를 부르지 않는다');
});

// 판정 부분 끝에 code를 더한 검사기 사본과 이 시험 파일의 사본을 dir에 만들고, 시험 파일 사본의 경로를 돌려준다. 그 사본을 열면 code가 평가된다.
function brokenCopy(dir, code) {
  const source = fs.readFileSync(script, 'utf8'), at = functionDeclaration(source, 'main').start, copy = path.join(dir, 'tests/bump-asset-version.test.cjs');
  for (const name of ['scripts', 'tests']) fs.mkdirSync(path.join(dir, name), {recursive: true});
  fs.writeFileSync(path.join(dir, 'scripts/bump-asset-version.cjs'), `${source.slice(0, at)}${code}\n${source.slice(at)}`);
  fs.copyFileSync(__filename, copy);
  return copy;
}
const scratch = t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bump asset version-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return root;
};

// 잠근 전역은 되돌릴 수 없으므로 경우마다 다른 프로세스에서 본다. 알릴 때 쓰는 모듈의 속성도 함께 비운다.
test('평가가 되돌리고 알리는 데 쓰는 전역을 잠가도 이름·평가 오류를 모두 알리고 잠긴 접근자를 부르지 않는다', t => {
  const root = scratch(t), probe = path.join(root, 'probe.cjs');
  // 결과를 적는 데 쓰는 것도 미리 꺼내 둔다. 사본이 멈추지 않아도 그 안의 시험이 돌지 않게 이름으로 거르고 바로 끝낸다.
  fs.writeFileSync(probe, `const {is, hasOwn} = Object, {stringify} = JSON, {writeSync} = require('node:fs'), shared = require('node:path'), {exit} = process, {custom} = require('node:util').inspect;
let failure;
try { require(process.argv[2]); } catch (error) { failure = error; }
writeSync(1, stringify({message: failure?.message, cause: is(failure?.cause, shared.thrown), calls: shared.calls ?? 0, leak: hasOwn(globalThis, 'leak'), shown: !!failure?.[custom] && failure[custom]() === failure.stack}));
exit();`);
  const lock = 'defineProperty(globalThis, name, {value: null, writable: false, configurable: false});';
  const ways = {
    '평가 성공': lock, '평가 실패': `${lock} throw thrown;`,
    '잠긴 접근자': 'defineProperty(globalThis, name, {get() { shared.calls = 1; globalThis.leak = 1; throw thrown; }, configurable: false}); throw thrown;',
    '적는 도중에 잠금': `defineProperty(thrown, "stack", {get() { ${lock} return "Error: 바깥"; }}); throw thrown;`,
  };
  // 경우마다 [바뀐 이름, 되돌리지 못한 이름, 잠그는 코드]
  const cases = Object.fromEntries(['Object', 'Reflect', 'Array', 'Symbol', 'Set', 'Error'].flatMap(name => Object.entries(ways).map(([way, code]) => [
    `${name} · ${way}`, [way === '적는 도중에 잠금' ? "''" : `${name}, ''`, `${name}, ''`, `const name = '${name}'; ${code}`],
  ])));
  // Error의 접근자는 Node가 오류를 만들 때 스스로 부른다.
  delete cases['Error · 잠긴 접근자'];
  // 글을 만드는 함수를 바꿀 수 없으면 위치 없이 이름과 내용만 적는다. 잠근 그 함수는 부르지 않는다.
  cases['Error를 얼림'] = ["''", "''", 'Object.freeze(Error); throw thrown;'];
  cases['글을 만드는 함수를 잠금'] = ["''", "''", `defineProperty(Error, 'prepareStackTrace', {value: error => { if (error === thrown || error === thrown.cause) shared.calls = 1; return '다른 글'; }, configurable: false}); throw thrown;`];
  for (const [label, [changed, stuck, code]] of Object.entries(cases)) {
    const succeeded = label.endsWith('평가 성공');
    const copy = brokenCopy(path.join(root, label), `{ const {defineProperty} = Reflect, shared = require('path'), thrown = Error('바깥', {cause: Error('안쪽')});
${succeeded ? '' : 'shared.thrown = thrown;'} globalThis.process.getBuiltinModule('assert/strict').AssertionError = globalThis.process.getBuiltinModule('util').inspect.custom = null;
defineProperty(globalThis, '', {value: 1}); ${code} }`);
    const {status, stdout, stderr} = run(probe, [copy], ['--test-name-pattern=^없음$']);
    assert.equal(status, 0, `${label}: ${stderr}`);
    assert.match(stdout, /^\{/, `${label}: ${stderr}`);
    const {message, ...rest} = JSON.parse(stdout);
    assert.deepEqual(message?.split('\n').filter(line => !/^ +at /.test(line)), [
      `판정 함수 로딩은 전역 속성을 바꾸지 않는다: ${changed} (되돌리지 못함: ${stuck})`, ...succeeded ? [] : ['평가 오류: Error: 바깥', '안쪽 오류: Error: 안쪽'],
    ], label);
    // 평가 오류를 알릴 때는 시험 실행기가 쓸 출력 함수도 붙어 있어야 한다.
    assert.deepEqual(rest, {cause: true, calls: 0, leak: false, shown: !succeeded}, label);
  }
});

// 던진 진단은 시험 실행기가 출력한다. 그 출력까지 보려고, 평가 오류를 던지는 사본을 다른 프로세스에서 실제로 실행한다.
test('시험 실행기가 진단을 출력해도 평가 오류의 접근자가 진단을 가리거나 전역을 다시 바꾸지 않는다', t => {
  const root = scratch(t), shown = 'Error: 평가 중단', unread = '글로 적지 못했다';
  const cases = Object.entries({'': shown, '"message"': unread, '"stack"': unread, 'Symbol.toStringTag': shown, 'Symbol.for("nodejs.util.inspect.custom")': shown});
  const copies = cases.map(([accessor], i) => {
    const damage = `{ globalThis.kept${i} = "출력이 바꿈"; throw Error("표시 실패"); }`;
    const change = accessor && `Object.defineProperty(error, ${accessor}, {${accessor.endsWith('custom")') ? 'value()' : 'get()'} ${damage}});`;
    return brokenCopy(path.join(root, `${i}`), `{ const shared = require('path'); shared.evaluated = (shared.evaluated ?? 0) + 1; globalThis.kept${i} = 1; const error = Error("평가 중단"); ${change} throw error; }`);
  });
  // 파일을 여는 단계와 시험 안에서 던지는 경우를 모두 본다. 이 파일의 시험은 이름으로 걸러 다시 돌지 않게 한다.
  const inside = path.join(root, 'inside.cjs'), setup = path.join(root, 'setup.cjs'), log = path.join(root, 'log');
  fs.writeFileSync(inside, `for (const copy of ${JSON.stringify(copies)}) require('node:test').test('실행기 출력', () => { require(copy); });`);
  // 끝날 때 부모·자식 가운데 누구인지, 사본을 몇 개 평가했는지, 전역이 그대로인지 남긴다.
  fs.writeFileSync(setup, `const kept = ${JSON.stringify(cases)}.map((_, i) => globalThis['kept' + i] = {});
process.on('exit', () => require('node:fs').appendFileSync(${JSON.stringify(log)}, [process.env.NODE_TEST_CONTEXT ? '자식' : '부모', require('node:path').evaluated ?? 0, ...kept.map((value, i) => globalThis['kept' + i] === value)] + '\\n'));`);
  // dot은 파일마다 프로세스를 나누면 파일을 여는 단계의 오류를 보여 주지 않으므로, 나눌 때는 시험 안만 본다.
  for (const [isolation, entries] of [['none', copies], ['none', [inside]], ['process', [inside]]]) for (const reporter of ['dot', 'spec', 'tap']) {
    const label = `${isolation} · ${entries.length} · ${reporter}`;
    fs.writeFileSync(log, '');
    // NODE_TEST_CONTEXT를 넘기면 글이 아니라 부모 실행기가 읽을 값을 출력한다.
    const {status, stdout, stderr} = spawnSync(process.execPath, ['--require', setup, '--test', `--test-reporter=${reporter}`, `--experimental-test-isolation=${isolation}`, '--test-name-pattern=^실행기 출력$', ...entries], {cwd: root, encoding: 'utf8', timeout: 60000, env: {...process.env, NODE_TEST_CONTEXT: undefined}});
    assert.equal(status, 1, `${label}: ${stderr}`);
    for (const [i, [accessor, text]] of cases.entries()) assert.match(stdout, new RegExp(`전역 속성을 바꾸지 않는다: kept${i}\\r?\\n *평가 오류: ${text}`), `${label} · ${accessor}`);
    assert.doesNotMatch(stdout + stderr, /표시 실패/, label);
    // 평가한 프로세스의 기록이 있어야 한다. 프로세스를 나누면 자식이 평가하고 먼저 끝난다.
    const kept = 'true,true,true,true,true\n';
    assert.equal(fs.readFileSync(log, 'utf8'), isolation === 'none' ? `부모,5,${kept}` : `자식,5,${kept}부모,0,${kept}`, label);
  }
});

test('인수 무시 대조군은 실제 CLI에서 의도한 인수만 버리고 임시 파일을 갱신한다', t => {
  const root = fixture(t), other = fixture(t), entry = path.join(root, 'scripts/bump-asset-version.cjs'), source = fs.readFileSync(script, 'utf8');
  fs.mkdirSync(path.dirname(entry));
  const before = readFiles(root), current = versionOf(before), next = String(BigInt(current) + 1n);
  const bytes = snapshot(root);
  const bumped = files.map(name => Buffer.from(withVersion(before[name], refsOf(name, before[name]), next)));
  assert.deepEqual(changed(bumped, bytes), files, '정상 CLI는 네 파일을 갱신한다');
  assert.deepEqual(changed(snapshot(other), bytes), []);
  // 비교는 마지막 한 바이트와 길이까지 보고, 그 파일의 이름만 알린다.
  const lastByte = buffer => Buffer.concat([buffer.subarray(0, -1), Buffer.from([buffer.at(-1) ^ 1])]), shorter = buffer => buffer.subarray(0, -1);
  for (const [i, name] of files.entries()) for (const edit of [lastByte, shorter]) assert.deepEqual(changed(bytes.with(i, edit(bytes[i])), bytes), [name]);
  const restore = () => [root, other].forEach(folder => files.forEach((name, i) => fs.writeFileSync(path.join(folder, name), bytes[i])));
  const check = (text, args, writes, rejects = false, target = root) => {
    fs.writeFileSync(entry, text);
    try {
      const result = run(entry, args);
      if (rejects) {
        assert.deepEqual([result.status, result.stdout], [1, ''], JSON.stringify(args));
        assert.ok(result.stderr, '정상 CLI는 잘못된 인수를 거부한다');
      } else assert.deepEqual([result.status, result.stdout, result.stderr], [0, writes ? `${current} → ${next}\n` : `${current} (일치)\n`, ''], JSON.stringify(args));
      for (const folder of [root, other]) assert.deepEqual(changed(snapshot(folder), writes && folder === target ? bumped : bytes), [], JSON.stringify(args));
    } finally {
      restore();
    }
    for (const folder of [root, other]) assert.deepEqual(changed(snapshot(folder), bytes), []);
  };
  // 원본과, 다른 매개변수 이름·달라진 선언 표기를 쓰는 실제 CLI의 전달 함수에서 모두 같은 효과여야 한다.
  // 이 전달 함수도 실제 main으로 넘기므로 다른 조건 때문에 성공하거나 실패하는 가짜 CLI가 아니다.
  const forwarded = renameMain(source, name => `function /* 전달 */ main (argv) { return ${name}(argv); }\n`);
  for (const base of [source, forwarded]) {
    check(base, ['--check'], false);
    check(base, [], true);
    check(base, ['?'], false, true);
    check(base, ['--check', '?'], false, true);
    const {ignoreUnknown, discardAll} = argumentControls(base);
    check(ignoreUnknown, ['?'], true);
    check(ignoreUnknown, ['--check', '?'], false);
    check(ignoreUnknown, ['--check'], false);
    check(ignoreUnknown, ['--root', other, '?'], true, false, other);
    check(discardAll, ['--check'], true);
    check(discardAll, ['--check', '?'], true);
    check(discardAll, ['--root', other], true);
  }
});

test('선언 위치 대조군은 원본 이름과 무관하고 실제 CLI의 출력과 파일 보존도 같다', t => {
  // 원본이 이미 쓰는 이름과 예시가 충돌하지 않는지, 작은 구문 견본에서 직접 확인한다.
  const sample = 'const mainExample = 1, mainTpl = 2, mainRx = 3, _exprMain = 4, _nestedMain = 5, cli = 6, main0 = 7;\nfunction refOf() {}\nfunction htmlRefs() {}\nfunction workerRefs() {}\nfunction main(args) {}';
  // 해시뱅을 이미 가진 파일과, 새 이름이 이스케이프로 선언된 경우에도 중복·구문 오류가 없어야 한다.
  for (const original of [sample, '#!/usr/bin/env node\r\n' + sample.replace('main0 =', 'main\\u0030 =')]) {
    for (const [name, edited] of Object.entries(declarationEdits(original))) {
      assert.ok(parses(edited), name);
      assert.equal(functionDeclarations(edited, 'main').length, 1, name);
      const renamed = renameMain(edited);
      assert.ok(parses(renamed), name);
      assert.deepEqual(functionDeclarations(renamed, 'main'), [], name);
    }
  }
  // 최상위 블록 함수는 비엄격 스크립트에서 같은 이름의 함수를 덮을 수 있어 위치만 확인한다.
  const block = '{ function main(args) {} }\n', blockExample = block + 'function main(args) {}';
  assert.equal(functionDeclaration(blockExample, 'main').start, block.length);

  // 위의 구문 견본과 달리 실제 편집은 CLI의 두 경로와도 대조한다. 쓰는 경우에도 임시 사본만 바꾼다.
  const root = fixture(t), entry = path.join(root, 'scripts/bump-asset-version.cjs'), source = fs.readFileSync(script, 'utf8');
  fs.mkdirSync(path.dirname(entry));
  const before = snapshot(root);
  const restore = () => files.forEach((name, i) => fs.writeFileSync(path.join(root, name), before[i]));
  const current = versionOf(readFiles(root)), next = String(BigInt(current) + 1n);
  const check = text => {
    fs.writeFileSync(entry, text);
    const result = run(entry, ['--check', '--root', root]);
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, `${current} (일치)\n`, '']);
    assert.deepEqual(changed(snapshot(root), before), []);
  };
  const bump = () => {
    const result = run(entry, []);
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, `${current} → ${next}\n`, '']);
    const after = snapshot(root);
    restore();
    return after;
  };
  check(source);
  const expected = bump();
  assert.deepEqual(changed(expected, before), files, '정상 CLI는 네 파일을 갱신한다');
  for (const [name, edited] of Object.entries(declarationEdits(source))) {
    check(edited);
    assert.deepEqual(changed(bump(), expected), [], name);
    assert.deepEqual(changed(snapshot(root), before), [], name);
  }
});

test('기본 루트와 --root에서 네 파일의 모든 로컬 ?v=를 함께 +1 한다', t => {
  for (const useRoot of [false, true]) {
    const root = fixture(t), before = readFiles(root), current = versionOf(before);
    const next = String(BigInt(current) + 1n);
    let entry = script;
    if (!useRoot) {
      fs.mkdirSync(path.join(root, 'scripts'));
      entry = path.join(root, 'scripts/bump-asset-version.cjs');
      fs.copyFileSync(script, entry);
    }
    const result = run(entry, useRoot ? ['--root', root] : []);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), `${current} → ${next}`);
    const after = readFiles(root);
    for (const name of files) {
      assert.notEqual(after[name], before[name], `${name}의 버전도 올린다`);
      assert.equal(after[name], withVersion(before[name], refsOf(name, before[name]), next), name);
    }
  }
});

test('--check는 현재 버전과 일치를 출력하고 파일을 쓰지 않는다', t => {
  const root = fixture(t), before = readFiles(root);
  const oldTime = new Date('2000-01-01T00:00:00Z');
  for (const name of files) fs.utimesSync(path.join(root, name), oldTime, oldTime);
  const result = run(script, ['--check', '--root', root]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), `${versionOf(before)} (일치)`);
  assert.deepEqual(readFiles(root), before);
  for (const name of files) assert.equal(fs.statSync(path.join(root, name)).mtimeMs, oldTime.getTime(), name);
});

test('어느 파일에서든 버전이 섞이면 일반 실행·--check 모두 코드 1로 끝나고 모든 파일을 보존한다', t => {
  for (const name of files) {
    const root = fixture(t), contents = readFiles(root), current = versionOf(contents);
    fs.writeFileSync(path.join(root, name), withVersion(contents[name], refsOf(name, contents[name]).slice(0, 1), BigInt(current) + 1n));
    const before = readFiles(root);
    for (const args of [[], ['--check']]) {
      const result = run(script, ['--root', root, ...args]);
      assert.equal(result.status, 1, `${name}: ${result.stderr}`);
      assert.equal(result.stderr, `버전 불일치: ${files.map(file => `${file}=${file === name ? `${BigInt(current) + 1n}${refsOf(name, contents[name]).length > 1 ? `, ${current}` : ''}` : current}`).join('; ')}\n`);
      assert.deepEqual(readFiles(root), before, `${name}: 어느 파일도 바꾸지 않는다`);
    }
  }
});

test('닫는 태그가 없으면 여는 줄을, 열린 요소 안에서 어긋나면 여는 태그와 그 자리를 알리고 네 파일을 보존한다', t => {
  const root = fixture(t), contents = readFiles(root);
  for (const end of ['\n', '\r\n', '\r']) {
    const fails = refuser(root, contents, end);
    for (const input of ['1\n\n2\r\n\n3\r<p', spot('1\n\n2\r\n\n3\r«<p')]) assert.equal(fails('index.html', input, Array.isArray(input) ? why.shape : `6행 <p (${why.shape})`), ['1', '', '2', '', '3', '<p'].join(end));
    // 실제 문서의 닫는 태그를 지운다. 문구를 글자 그대로 적은 시험은 아래 합성 입력으로 본다.
    for (const [name, element] of [['valuation.html', 'title'], ['index.html', 'textarea'], ['valuation.html', 'svg'], ['index.html', 'svg'], ['index.html', 'select'], ['assets.html', 'select']]) {
      const before = contents[name], tags = tagsOf(before), first = tags.findIndex(tag => tag.name === element);
      assert.ok(first >= 0 && !tags[first].closing, `${name}에 시험할 ${element}가 있어야 한다`);
      const open = tags[first];
      if (element === 'title' || element === 'textarea') {
        // 뒤에 같은 닫는 태그가 있으면 거기까지가 글자이므로 모두 지운다.
        fails(name, replaced(before, open.start, before.length, from, before.slice(open.start, open.end), before.slice(open.end).replace(new RegExp(`</${element}[^>]*>`, 'gi'), '')), why.end);
        continue;
      }
      const last = tags.findIndex((tag, i) => i > first && tag.closing && tag.name === element), close = tags[last];
      const next = tags.slice(last + 1).find(tag => element !== 'select' || tag.name !== 'hr'); // 뒤에서 처음 걸리는 태그. hr은 select 안에 둘 수 있다.
      fails(name, replaced(before, open.start, next.start, from, before.slice(open.start, open.end), at, before.slice(open.end, close.start), before.slice(close.end, next.start), from), why.open(element), why.within(element));
    }
    for (const tag of ['template', 'svg', 'select']) fails('index.html', inBody(contents['index.html'], `«<${tag}>\n`), why.left(tag));
    for (const [html, shown] of [
      ['<template>\n<template id="inner">\n<p>글</p>', '2행 <template id="inner"> (닫지 않은 template이 있습니다)'],
      ['<template>\n<template id="inner">\n</template>', '1행 <template> (닫지 않은 template이 있습니다)'],
      ['<template></template>\n</template>', '2행 </template> (여는 template이 없습니다)'],
      ['<template>\n<svg>\n<path/>', '2행 <svg> (닫지 않은 svg이 있습니다)'],
      ['<div>\n<select>\n<option>값', '2행 <select> (닫지 않은 select이 있습니다)'],
      // 끝까지 닫지 않은 여는 태그가 여러 줄이면 시작한 줄만 보인다.
      ['<svg\n  id="b">\n<path/>', '1행 <svg (닫지 않은 svg이 있습니다)'],
      ['<template\n  id="b">\n<p>글</p>', '1행 <template (닫지 않은 template이 있습니다)'],
      ['<textarea\n  name="b">\n글', '1행 <textarea (닫는 태그가 없습니다)'],
      ['<svg>\n</html>', '1행 <svg> (닫지 않은 svg이 있습니다)'],
      ['<select>\n</html>', '1행 <select> (닫지 않은 select이 있습니다)'],
      ['<svg>\n<body>', '1행 <svg> (여기서 연 svg)\n2행 <body> (svg 안에 둘 수 없는 요소입니다)'],
      ['<select>\n<html>', '1행 <select> (여기서 연 select)\n2행 <html> (select 안에 둘 수 없는 요소입니다)'],
      ['<svg>\n<div>내용</div>\n</svg>', '1행 <svg> (여기서 연 svg)\n2행 <div>내용</div> (svg 안에 둘 수 없는 요소입니다)'],
      ['<svg></svg>\n<i></i><svg\n  id="b"><path/>\n<path/>\n<path/>\n<path/>\n<path/>\n<svg id="c"></svg>', '2행 <svg\n3행 id="b"> (여기서 연 svg)\n8행 <svg id="c"></svg> (svg 안에 둘 수 없는 요소입니다)'],
      // 100자가 넘는 여는 태그는 앞 40자와 뒤 50자만 보인다.
      ['<svg id="chart" class="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" viewBox="0 0 720 230" aria-label="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbcccccccccc">\n<path/>\n<p>글</p>',
        '1행 <svg id="chart" class="aaaaaaaaaaaaaaaaa … bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbcccccccccc"> (여기서 연 svg)\n3행 <p>글</p> (svg 안에 둘 수 없는 요소입니다)'],
      // 앞에서 찾은 잘못된 참조도 함께 알린다.
      ['<script src="js/a.js"></script>\n<svg>\n<p>', '1행 src="js/a.js"\n2행 <svg> (여기서 연 svg)\n3행 <p> (svg 안에 둘 수 없는 요소입니다)'],
      ['<select>\n<path d = "x">', '2행 <path d = "x"> (허용한 태그 모양이 아닙니다)'],
      ['<svg>\n<style></style>', '2행 <style></style> (쓸 수 없는 요소입니다)'],
      // title·textarea 안의 <는 template 안에서만 막으므로, 닫지 않은 template 때문일 수도 있다.
      ['<template></template><template>\n<template id="b">\n<p>\n<textarea>1 < 2</textarea>', '2행 <template id="b"> (여기서 연 template)\n4행 <textarea>1 < 2</textarea> (안에 < 를 쓸 수 없습니다)'],
      ['<template>\n<title>1 < 2</title>', '1행 <template> (여기서 연 template)\n2행 <title>1 < 2</title> (안에 < 를 쓸 수 없습니다)'],
      ['<template>\n<textarea>1 < 2', '2행 <textarea>1 < 2 (닫는 태그가 없습니다)'],
      ['<template>\n<noscript><p>글</p></noscript>', '2행 <noscript><p>글</p></noscript> (안에 < 를 쓸 수 없습니다)'],
      ['<template>\n<script>1 < 2</script>', '2행 <script>1 < 2</script> (안에 < 를 쓸 수 없습니다)'],
      ['<noscript>\n<p>글</p>', '1행 <noscript> (닫는 태그가 없습니다)'],
      ['<script src="js/a.js">\n글', '1행 src="js/a.js"\n1행 <script src="js/a.js"> (닫는 태그가 없습니다)'],
      ['<title>제목\n</title', '1행 <title>제목\n2행 </title (닫는 태그가 허용한 모양이 아닙니다)'],
      ['<title>제목\n</title x = "1">\n<p>다음 문단</p>', '1행 <title>제목\n2행 </title x = "1"> (닫는 태그가 허용한 모양이 아닙니다)'],
      ['<title>제목\n</title\n  x = "1">\n<p>다음 문단</p>', '1행 <title>제목\n2행 </title\n3행 x = "1"> (닫는 태그가 허용한 모양이 아닙니다)'],
    ]) fails('index.html', html + '\n', shown);
  }
});

test('로컬 참조 하나라도 ?v=가 빠지거나 형식이 다르면 일반 실행·--check 모두 코드 1로 끝나고 파일을 보존한다', t => {
  const root = fixture(t), contents = readFiles(root), current = versionOf(contents);
  const fails = refuser(root, contents), html = contents['index.html'], worker = contents['push-sw.js'], small = smallWorker(current);
  // 네 파일마다 처음·가운데·마지막 참조, 서비스 워커는 모든 참조. 같은 경로를 여러 번 부르는 작은 문서는 모든 참조를 하나씩 본다.
  const lengthy = `js/${'a'.repeat(170)}.js`, twice = {
    'index.html': `<script src="${lengthy}?v=${current}"></script>\n<script src="js/core.js?v=${current}"></script>\n<script src="${lengthy}?v=${current}"></script>\n<link rel="stylesheet" href="css/app.css?v=${current}">\n<script src="js/core.js?v=${current}"></script>\n<link rel="stylesheet" href="css/app.css?v=${current}">\n`,
    'push-sw.js': `importScripts("${lengthy}?v=${current}",\n  "${lengthy}?v=${current}");\nimportScripts("js/core.js?v=${current}",\n  "js/core.js?v=${current}");\n/* second */ importScripts("js/core.js?v=${current}");\n`,
  };
  for (const [name, text, every] of [...files.map(name => [name, contents[name], name === 'push-sw.js']), ...Object.entries(twice).map(([name, text]) => [name, text, true])]) {
    const refs = refsOf(name, text), least = text === twice[name] ? {'index.html': 6, 'push-sw.js': 5}[name] : every ? 1 : 3, tried = new Set();
    // 고른 참조에서만 ?v=숫자를 뺀다. 같은 경로가 여러 번 있어도 그 자리만 바뀐다.
    const without = chosen => [...refs.flatMap((ref, i) => {
      const source = text.slice(ref.start, ref.end);
      return [text.slice(refs[i - 1]?.end ?? 0, ref.start), ...chosen.includes(ref) ? [from, source.replace(`?v=${current}`, ''), at] : [source]];
    }), text.slice(refs.at(-1).end)];
    assert.ok(text === twice[name] ? refs.length === least : refs.length >= least, `${name}: 시험할 참조가 ${least}개${text === twice[name] ? '' : ' 이상'} 있어야 한다(지금 ${refs.length}개)`);
    for (const ref of every ? refs : [refs[0], refs[refs.length >> 1], refs.at(-1)]) {
      const changed = without([ref]);
      tried.add(refusal(name, changed, []).text);
      fails(name, changed);
    }
    fails(name, without(refs)); // 모두 잘못되면 같은 경로라도 저마다의 줄을 순서대로 알린다.
    assert.equal(tried.size, every ? refs.length : 3, `${name}: 참조마다 다른 자리를 시험한다`);
  }
  const ref = 'js/stock-names.js', inIndex = (path, to) => badRef('index.html', html, path, to);
  for (const to of [`"${ref}?v="`, `"./${ref}?v=${current}"`, `"/${ref}"`, `'${ref}?v=${current}'`, `\`${ref}\``]) to.startsWith('"') ? fails('push-sw.js', badRef('push-sw.js', worker, ref, to)) : fails('push-sw.js', badCall(worker, ref, to), why.call);
  for (const to of [`'${ref}?v=${current}'`, `${ref}?v=${current}`, `"${ref}?v=${current}&mode=1"`, `"${ref}#cached?v=${current}"`, `"${ref}?v=${current}#cached"`, `"${ref}?mode=1&v=${current}"`, `" ${ref}?v=${current}"`, `"./${ref}?v=${current}"`, `"js/../${ref}?v=${current}"`]) /^["']/.test(to) ? fails('index.html', inIndex(ref, `src=${to}`)) : fails('index.html', badTag('index.html', html, ref, `src»=${to}`), why.shape);
  for (const name of files.slice(0, 3)) for (const attr of ['src »= ', 'src»= ', 'src\n»='])
    fails(name, badTag(name, contents[name], 'js/theme.js', `${attr}"js/theme.js?v=${current}"`), why.shape);
  for (const name of files.slice(0, 3)) for (const attr of ['SRC=', 'Src=']) fails(name, badRef(name, contents[name], 'js/theme.js', `${attr}"js/theme.js?v=${current}"`));
  fails('index.html', inIndex('css/app.css', `HREF="css/app.css?v=${current}"`));
  fails('index.html', inBody(contents['index.html'], '<SCRIPT defer title="a > b" «src="js/later.js"»></SCRIPT>'));
  // 브라우저는 같은 로컬 파일을 읽지만 정해진 형식이 아닌 표기(문자 참조·퍼센트·이스케이프·절대 주소)
  const core = `src="js/core.js?v=${current}"`;
  for (const value of ['js&#47;core.js', 'js&#x2F;core.js', 'js&#X2f;core.js', 'js&#047core.js', 'js&sol;core.js', '&#106;s/core.js', '&#x6A;s/core&period;js', 'js/core&#46js', '&#46;/js/core.js', 'j&Tab;s/core.js', 'js&bsol;core.js', 'js%2Fcore.js', 'j%73/core.j%73', 'js/core', 'core.js', 'js/a/../core.js', '/etf-planner/js/core.js',
    ...['https://oax2310-blip.github.io', 'http://oax2310-blip.github.io', '//oax2310-blip.github.io', 'https://OAX2310-blip.github.io', 'https://oax2310-blip.github.io:443', 'https://oax2310-blip.github.io.', 'https://a@oax2310-blip.github.io', 'https://oax2310-blip&period;github.io', 'https:/oax2310-blip.github.io', 'https:\\\\oax2310-blip.github.io', 'HTTPS://oax2310-blip.github.io'].map(site => `${site}/etf-planner/js/core.js`)])
    fails('index.html', inIndex('js/core.js', `src="${value}?v=${current}"`));
  for (const query of [`&#63;v=${current}`, `&quest;v=${current}`, `?v&equals;${current}`, `?v=&#57;${current.slice(1)}`]) fails('index.html', inIndex('js/core.js', `src="js/core.js${query}"`));
  fails('index.html', inIndex('css/app.css', `href="css&#47;app.css?v=${current}"`));
  fails('index.html', badTag('index.html', html, 'js/core.js', `src="js/core.js" ${core}`), why.src); // 겹친 속성
  fails('index.html', inIndex('css/app.css', `href="https://oax2310-blip.github.io/etf-planner/css/app.css?v=${current}"`));
  for (const [added, ...whys] of [['«<script href="js/later.js">»</script>', why.src], ['«<link rel="stylesheet" src="css/later.css">»', why.href], ['«<script>»import("./js/later.js")</script>', why.src], ['«<base href="js/">', why.element],
    ['«<svg>»«<script href="js/later.js"></script></svg>', why.open('svg'), why.within('svg')], ['«<svg>»«<title><script src="js/later.js"></script></title></svg>', why.open('svg'), why.within('svg')], ['<svg>«<![CDATA[<!--]]></svg>', why.shape], ['«<svg>»«<template><script src="js/later.js"></script></template></svg>', why.open('svg'), why.within('svg')],
    ['«<template shadowrootmode="open">»<link rel="stylesheet" href="css/later.css"></template>', why.shadow], ['<template></template><script «src="js/later.js"»></script>'], ['«</template><script src="js/later.js"></script>', why.alone],
    ['«<template>»«<textarea>»</template></textarea></template><script src="js/later.js"></script>', why.open('template'), why.less], ['«<noscript>»<link rel="stylesheet" href="css/later.css"></noscript>', why.less], ['«<i title»=it\'s></i><script src="js/later.js"></script><i title=\'\'></i>', why.shape],
    ['«<!x <!-- ><script src="js/later.js"></script>', why.shape], ['«<script»/src="js/later.js"></script>', why.shape], ['<link rel="icon" «href="js/later.js"»>'], ['<script «src="icons/later.svg"»></script>']])
    fails('index.html', inBody(html, added), ...whys);
  // 브라우저가 template·주석·글자로 보지 않는 자리의 참조. 허용한 문법이 아니면 건너뛰지 않고 멈춘다.
  const later = ['<script src="js/later.js" defer></script>', '<link rel="stylesheet" href="css/later.css">'];
  for (const [name, space, ref] of [...['template', 'textarea', 'title', 'svg'].flatMap(name => later.map(ref => [name, '\u00a0', ref])), ...['\u2003', '\ufeff', '\v', '\0'].map(space => ['template', space, later[0]])])
    fails('index.html', inBody(html, `«<${name}»${space}id="t">${ref}</${name}>`), why.shape);
  const tags = tagsOf(html), loaded = refAt('index.html', html, 'js/core.js').start;
  const opening = tags.findIndex(tag => tag.start < loaded && loaded < tag.end), {start} = tags[opening], {end} = tags[opening + 1];
  fails('index.html', replaced(html, start, end, from, '<template', at, '\u00a0id="t">', html.slice(start, end), '</template>'), why.shape); // 버전이 있어도 조용히 빠지지 않는다
  for (const [added, ...whys] of [['«<select>»«<title><script src="js/later.js"></script></title></select>', why.open('select'), why.within('select')], ['«<template>»<col>«<textarea>»</template><script src="js/later.js"></script></textarea></template>', why.open('template'), why.less],
    ['«<svg>»«<desc><div></svg></div></desc><script src="js/later.js"></script></svg>', why.open('svg'), why.within('svg')], ['«<math><annotation-xml></math><script src="js/later.js"></script>', why.element], ['«<textarea></textarea»\u00a0><script src="js/later.js"></script></textarea>', why.close], ['<template>«</template»\u00a0></template><script src="js/later.js"></script></template>', why.shape],
    ['«<template><script src="js/later.js"></script>', why.left('template')], ['«<select><option>', why.left('select')], ['«<style>@import "css/later.css";</style>', why.element], ['«<iframe src="js/later.js"></iframe>', why.element], ['«<i a="1"»b="2"></i>', why.shape], ['«<i a»=1></i>', why.shape], ['1 «< 2', why.shape],
    ['«<!--><script src="js/later.js"></script> -->', why.shape], ['<i title="<!--"></i><script «src="js/later.js"»></script>']]) // <!-->는 바로 끝나는 빈 주석이다
    fails('index.html', inBody(html, added), ...whys);
  for (const name of ['base', 'math', 'style', 'iframe', 'object', 'embed', 'frameset', 'frame', 'noframes', 'noembed', 'xmp', 'plaintext']) fails('index.html', inBody(html, `«<${name} data="js/later.js"></${name}>`), why.element);
  fails('index.html', inBody(html, '«<!---><script src="js/later.js"></script> -->'), why.shape); // <!--->도 바로 끝나는 빈 주석이다
  fails('index.html', inBody(html, `«<title>가</titlex»><script src="js/later.js?v=${current}"></script></title>`), why.close);
  for (const value of ['js\\x2fstock-names.js', '\\u006as/stock-names\\u002ejs', 'js\\/stock-names.js', '\\u{6a}s/stock-names.js']) fails('push-sw.js', badCall(worker, ref, `"${value}?v=${current}"`), why.call);
  for (const [call, ...whys] of [['«importScripts(»`${base}later`);', why.call], ['«self.importScripts("js/later.js?v=1"»);', why.call], ["«importScripts(»'https://cdn.example.test/later.js');", why.call], ['self«["«importScripts"]("js/later.js");', why.computed, why.call], ['importScripts(«"https://oax2310-blip.github.io/etf-planner/js/later.js"»);']])
    fails('push-sw.js', inWorker(worker, call), ...whys);
  for (const code of ['const slash = /\\/*/;', 'const slash = /[//*]/;', 'const slash = /:\\/\\//;', 'const slash = "/*";', "const slash = '//';", 'const slash = `/*`;'])
    fails('push-sw.js', inWorker(worker, `${code} importScripts(«"js/later.js"»); /* 끝 */`)); // 정규식·문자열 속의 글자는 주석이 아니다
  // 나눗셈·정규식·문자열·줄 구분자가 섞여도 실제 호출이면 검사한다.
  for (const code of ['const size = 6 / 2; const path = "dir/a//"; importScripts(«"js/later.js"»);', 'const n = 6 / 2; const rx = /[/*]/; importScripts(«"js/later.js"»); /* end */', '// note\u2028importScripts(«"js/later.js"»);', '// note\u2029importScripts(«"js/later.js"»);', '// note\rimportScripts(«"js/later.js"»);',
    'const t = `${importScripts(«"js/later.js"»)}`;', 'const f = () => { if (0) importScripts(«"js/later.js"»); };', 'let i = 1; i++ / 2; "//"; importScripts(«"js/later.js"»);'])
    fails('push-sw.js', inWorker(worker, code));
  for (const code of ['«importScripts» /* */ ("js/later.js");', 'const load = «importScripts»; load("js/later.js");', '«import\\u0053cripts("js/later.js");']) fails('push-sw.js', inWorker(worker, code), why.call);
  for (const code of ['«eval(\'importScripts("js/later.js")\');', '«Function(\'importScripts("js/later.js")\')();', 'if (self.never === 1) «eval(\'importScripts("js/later.js")\');', 'if (self.never === 1) new «Function(\'importScripts("js/later.js")\')();'])
    fails('push-sw.js', inWorker(worker, code), why.word);
  fails('push-sw.js', atEnd(worker, 'const broken = ;'), 'JS 문법 오류');
  // 주석 끝의 \\는 줄 이음이 아니다. 다음 줄은 실제 코드다.
  for (const line of ['\n', '\r\n', '\u2028']) {
    fails('push-sw.js', inWorker(worker, `// 폴더 js \\${line}importScripts(«"js/later.js"»);`));
    fails('push-sw.js', inWorker(worker, `// 폴더 \\${line}«eval("1");`), why.word);
    fails('push-sw.js', inWorker(worker, `self«["\\${line}\\${line}«importScripts\\${line}"]("js/later.js");`), why.computed, why.call);
  }
  // 이름을 이스케이프·줄 이음으로 적은 호출은 실행되지 않는 분기에 있어도 막는다. 8진수 이스케이프(\123)는 엄격 모드에서 문법 오류이므로 작은 워커에서 본다.
  for (const name of ['import\\u0053cripts', 'import\\x53cripts', 'import\\u{0053}cripts', 'i\\x6Dport\\123cripts', 'import\\Scripts', 'import\\\nScripts'])
    for (const code of [`self«["«${name}"]("js/later.js");`, `self«["«${name}"]("${ref}?v=${current}");`, `if (self.never === 1) { const {'«${name}': load} = self; load("js/later.js"); }`])
      fails('push-sw.js', inWorker(small, code), ...code.startsWith('self') ? [why.computed] : [], why.call);
  // 이름을 적지 않고 함수에 닿는 문법은 실행되지 않는 분기에 있어도 쓸 수 없다.
  const hidden = 'self«["import" + "Scripts"]("js/later.js")';
  for (const code of [hidden, 'const {«["import" + "Scripts"]: load} = globalThis; load("js/later.js")', '«Reflect.get(self, ["import", "Scripts"].join("")).call(self, "js/later.js")', 'self«[atob("aW1wb3J0U2NyaXB0cw==")]("js/later.js")',
    `self.addEventListener("install", () => ${hidden})`, `self.addEventListener("install", {handleEvent() { ${hidden}; }})`, `self.oninstall = () => ${hidden}`, `oninstall = event => event.waitUntil((async () => { await 0; ${hidden}; })())`, `Promise.resolve().then(() => ${hidden})`, `«setTimeout(() => queueMicrotask(() => ${hidden}), 0)`])
    fails('push-sw.js', inWorker(worker, `${code};`), .../^«(?:Reflect|setTimeout)/.test(code) ? [why.word] : [], ...code.startsWith('«Reflect') ? [] : [why.computed]);
  for (const code of ['(0, «eval)(text)', 'new «Function(text)', 'const {"«\\Function": F} = self', 'const {"«ev\\al": run} = self', 'const {"«\\_\\_proto__": p} = self', '(() => {}).«constructor(text)()', '(() => {}).«con\\u0073tructor(text)()', 'const {"«constructor": F} = text', "const {'«e\\x76al': run} = self", '«setTimeout(text)', 'self.«setInterval(text, 1)', '«Object.values(self)', '«Reflect.ownKeys(self)', 'WorkerGlobalScope.«prototype', 'self.«__proto__',
    'new «Proxy(self, {})', 'self.«__lookupGetter__(text)', 'self.«__lookupSetter__(text)', 'self.«__defineGetter__(text, () => 1)', 'self.«__defineSetter__(text, () => 1)', 'new «WebAssembly.Module(text)', // 이름마다 그것만으로 걸리는 사례
    'new «Pro\\u0078y(self, {})', 'const {"«Proxy": P} = self', "const {'«__lookup\\x47etter__': get} = self", 'const {"«__lookupSetter__": set} = self', 'const {"«__define\\107etter__": set} = self', 'const {"«\\u{5f}_defineSetter__": set} = self', 'const {"«Web\\Assembly": W} = self', 'const {"«Object": O} = self', 'text.replace(/(?<«Object>a)/, "")'])
    fails('push-sw.js', inWorker(small, `if (self.never === 1) { const text = ""; ${code}; }`), why.word);
  for (const code of ['self«[name]("js/later.js")', 'self\n«[name]("js/later.js")', 'self?.«[name]("js/later.js")', 'self/* [ */«[name]("js/later.js")', 'self«[`import${"Scripts"}`]("js/later.js")', 'const {«[name]: load} = self', '(class { static «[name] = 1; })', '`${self«[name]}`', 'const {«[name]: v} = self', 'const re = /[[a-z]--[aeiou]]/v, y = self«[name]', 'const y = "\\\\"«[name]', '[[name], [self«[name]]]'])
    fails('push-sw.js', inWorker(worker, `if (self.never === 1) { const name = ""; ${code}; }`), why.computed);
  // 숫자 위치는 대괄호 안에 숫자 0~9만 붙여 적은 것만 된다(허용하는 쪽은 '그대로 둔다' 테스트).
  for (const code of [' 0', '0 ', '\n0', '/* 첫째 */0', '0/* 첫째 */', '0// 첫째\n', '-1', '+0', '0.5', '1e3', '1_0', '0x0', '0n', '"0"', '0, name', '(0)'].flatMap(key => key === ' 0' || key === '/* 첫째 */0' ? [`self«[${key}]`, `const {«[${key}]: v} = self`] : [`self«[${key}]`]))
    fails('push-sw.js', inWorker(worker, `if (self.never === 1) { const name = ""; ${code}; }`), why.computed);
  // 오류의 줄 번호와 발췌는 줄 끝 형식과 관계없이 실제 줄과 맞는다.
  for (const end of ['\n', '\r\n', '\r', '\u2028', '\u2029']) {
    const line = lineAtEnd(worker, end), put = code => atEnd(worker, ['// 첫 줄', '// 둘째 줄', code, 'const next = 1;'].join(end), end);
    fails('push-sw.js', put('const {"eval": run} = self;'), `${line + 2}행 eval": run} = self; (${why.word})`);
    fails('push-sw.js', put('eval("1");'), `${line + 2}행 eval("1"); (${why.word})`);
    fails('push-sw.js', put('self[next];'), `${line + 2}행 [next]; (${why.computed})`);
    fails('push-sw.js', put(`const {"\\${end}eval": run} = self;`), `${line + 3}행 eval": run} = self; (${why.word})`); // 줄 이음 뒤의 이름은 다음 줄에 있다
  }
  // 오류는 태그가 시작한 줄부터 어긋난 자리가 있는 줄까지, 원문 한 줄마다 실제 줄 번호를 붙여 보여 준다. 다음 줄의 문단은 섞이지 않는다.
  const shape = `(${why.shape})`, long = '가'.repeat(300);
  for (const end of ['\n', '\r\n', '\r']) {
    const line = lineAtEnd(worker, end), put = (...rows) => atEnd(worker, rows.join(end), end);
    for (const [rows, shown] of [
      [['<div title="1 > 0"', '  class = "x">'], ['4행 <div title="1 > 0"', `5행 class = "x"> ${shape}`]],
      [["<div title='1 < 2'", '  class = "x">'], ["4행 <div title='1 < 2'", `5행 class = "x"> ${shape}`]],
      [['<div title="⏎" class = "x">'], [`4행 <div title="⏎" class = "x"> ${shape}`]],
      [['<div class = "x">'], [`4행 <div class = "x"> ${shape}`]],
      [['<div', '  class = "x"', '  id="y">'], ['4행 <div', `5행 class = "x" ${shape}`]],
      [['<div', 'a="1"', 'b="2"', 'c="3"', 'd="4"', 'e = "5">'], ['4행 <div', '…', '7행 c="3"', '8행 d="4"', `9행 e = "5"> ${shape}`]],
      [['<div', 'a="1"', 'b="2"', 'c="3"', 'e = "5">'], ['4행 <div', '5행 a="1"', '6행 b="2"', '7행 c="3"', `8행 e = "5"> ${shape}`]],
      [['<div class="x"'], [`4행 <div class="x" ${shape}`]],
      [['<div class="x', '  id="y">'], ['4행 <div class="x', `5행 id="y"> ${shape}`]],
      [[`<div title="${long}" class = "x">`], [`4행 <div title="${long.slice(0, 28)} … ${long.slice(0, 42)}" class = "x"> ${shape}`]],
      [[`<div class = "${long}">`], [`4행 <div class = "${long.slice(0, 146)} … ${shape}`]],
      [['1 < 2'], [`4행 < 2 ${shape}`]],
      [['<base  href="js/">  <i></i>  '], ['4행 <base href="js/"> <i></i> (쓸 수 없는 요소입니다)']],
      [[`<script src="js/theme.js?v=${current}"`, `src="js/core.js?v=${current}"></script>`], [`4행 <script src="js/theme.js?v=${current}"`, `5행 src="js/core.js?v=${current}"></script> (src가 하나만 있어야 합니다)`]],
      [[`<script src="js/theme.js?v=${current}">`, '1 < 2', '</script>'], [`4행 <script src="js/theme.js?v=${current}">`, '5행 1 < 2 (안에 < 를 쓸 수 없습니다)']],
      [['<template', '  shadowrootmode="open">'], ['4행 <template', '5행 shadowrootmode="open"> (바로 화면에 붙는 template입니다)']],
      [['<script src="js/later.js', '?v=1"></script>'], ['4행 src="js/later.js', '5행 ?v=1"']],
      [['<script src="js/later.js"></script><script src="js/last.js"></script>'], ['4행 src="js/later.js"', '4행 src="js/last.js"']]])
      fails('index.html', ['<!doctype html>', '<i', 'title="y"></i>', ...rows, '<p>다음 문단</p>', ''].join(end), shown.join('\n'));
    fails('push-sw.js', put('importScripts("js/later.js?v=1",', '  later);', 'const next = 1;'), `${line}행 importScripts("js/later.js?v=1",\n${line + 1}행 later); (importScripts("…")의 정해진 모양이 아닙니다)`);
    fails('push-sw.js', put('const x = 1;self.importScripts("js/later.js?v=1");'), `${line}행 self.importScripts("js/later.js?v=1"); (importScripts("…")의 정해진 모양이 아닙니다)`);
    fails('push-sw.js', put('importScripts(', '  "js/later.js");'), `${line + 1}행 "js/later.js"`);
  }
  // 이름만 든 문자열은 속성 이름으로 쓸 수 있어 막는다.
  for (const code of ['self«["«importScripts"]', 'self«[`«importScripts`]', "const {'«importScripts': load} = self", "const {'«import\\x53cripts': load} = self", '`${self«["«importScripts"]}`'])
    fails('push-sw.js', inWorker(worker, `${code};`), ...code.startsWith('const') ? [] : [why.computed], why.call);
  // 위 이름을 섞어 실제 서비스 워커에서 js/later.js를 요청하던 우회
  const hook = (name, body) => `{const get=self.«__lookupGetter__("__pro"+"to__"),fp=get.call(()=>{});fp.toJSON=function(){try{${body}}catch{}};JSON.stringify(self,[${name}]);delete fp.toJSON;}`;
  for (const code of [hook('"import"+"Scripts"', 'this.call(self,"js/later.js")'), hook('"ev"+"al"', `this('import'+'Scripts("js/later.js")')`), hook('"Func"+"tion"', `this('import'+'Scripts("js/later.js")')()`),
    '{const set=self.«__lookupSetter__("__pro"+"to__"),t={};set.call(t,self);const {...all}=new «Proxy(t,{ownKeys:()=>["import"+"Scripts"],getOwnPropertyDescriptor:()=>({enumerable:true,configurable:true,value:1})});JSON.stringify(all,(k,v)=>{if(typeof v==="function")v.call(self,"js/later.js");return v;});}',
    'new «WebAssembly.Instance(new «WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,1,111,0,2,19,1,1,101,13,105,109,112,111,114,116,83,99,114,105,112,116,115,0,0,7,5,1,1,102,0,0])),{e:self}).exports.f("js/later.js");'])
    fails('push-sw.js', inWorker(worker, code), why.word, ...code.startsWith('{const get') ? [] : [why.word]);
  fails('push-sw.js', badRef('push-sw.js', worker, ref, `"${ref}#cached?v=${current}"`));
  fails('push-sw.js', inWorker(worker, '«importScripts(»laterUrl);'), why.call);
  fails('push-sw.js', inWorker(worker, 'importScripts(\n  «"js/later.js"»\n);'));
});

test('Pretendard·외부 URL·대상 밖의 참조와 다른 숫자는 그대로 둔다', t => {
  const root = fixture(t), before = readFiles(root), current = versionOf(before);
  const next = String(BigInt(current) + 1n);
  const html = `
<link href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.css">
<link href="https://cdn.example.test/css/vendor.css?v=${current}">
<script src="//cdn.example.test/js/vendor.js?v=999"></script>
<img src="images/icon.svg?v=${current}">
<div data-src="js/deferred.js?v=${current}" data-href="css/deferred.css?v=998" data-year="2026"></div>
<a href="js/example.js?v=${current}&mode=1">2026</a>
<!-- <script src="js/old.js"></script> <script src="js/core.js?v=1"></script> src="js/core.js?v=1" -->
<!--
<link rel="stylesheet" href="css/app.css?v=${current}">
-->
<!-- <script src="js&#47;core.js?v=1"></script> --!>
<script src="https://cdn.example.test/js/vendor.js?a=1&amp;v=1"></script><script src="http://cdn.example.test/js/core.js"></script><link rel="preconnect" href="https://cdn.example.test" crossorigin>
<template><script src="js/core.js?v=1"></script><template><link rel="stylesheet" href="css/app.css"></template><script src="js&#47;core.js"></script></template>
<div
  class="x"\r\n  id="y"\r>여러 줄 태그</div\r\n><script\r\n  src="https://cdn.example.test/js/vendor.js"\r></script>
<link rel="icon" href="icons/icon.svg?v=1"><link rel="manifest" href="manifest.webmanifest"><link rel="icon" href="favicon.ico"><noscript>안내</noscript>
<svg><path d="M0 0"/><g></g><circle/><ellipse/><line/><polyline/><polygon/><rect/></svg><select><optgroup><option>값</option></optgroup><hr></select>
<!-- 가 -- 나 <script src="js/old.js"></script> -->
<textarea><script src="js/text.js"></script></textarea><title><script src="js/text.js"></title>
<script title='<script src="js/quoted.js">' data-src="js/deferred.js" src="https://cdn.example.test/js/vendor.js?v=1"></script>
`;
  const worker = atEnd('', `importScripts("https://cdn.example.test/js/vendor.js?v=${current}", "//cdn.example.test/js/vendor.js?v=999");
// importScripts("js/old.js?v=1");
// self["importScripts"]("js/stock-names.js?v=1"); self["import\\u0053cripts"]("js/old.js");
/* self['importScripts']("js/old.js"); */
// Object.values(self); setTimeout("x"); self[name]; eval(text)
const label = "보기 import\\x53cripts('js/old.js') Object eval [a] self[name]", myObject = {ObjectStore: 1, myimportScripts: 1, importScriptsLater: 1, list: [label, [label]], first: [][0]}, [head, , {a: [tail] = []} = {}] = myObject.list, range = /[a-z[\\]]+/, empty = [];
self.addEventListener("fetch", async event => { const cache = await caches.open("x"); for (const key of await cache.keys()) key.url.split("/"); throw Error("처리 실패"); });
/* importScripts("js/old.js",
  "js/core.js?v=${current}"); */
const link = "https://example.test/", note = "/* 글자 */", // importScripts('js/old.js')
  message = ' use importScripts("js/stock-names.js?v=${current}") ', quoted = "importScripts('js/old.js')", pattern = /importScripts\\("js\\/old.js"/, tick = \`importScripts("js/old.js") \\u0041\`, half = 6 / 2, // \u2028
  words = ["call 'importScripts' first", 'call "importScripts" first', \`call "importScripts" first\`, "kind \`Object\` only", \`kind 'Object' only\`, "say \\"Object", 'say \\'importScripts', "Object' 뒤", 'importScripts" 뒤'],
  names = [/"importScripts"/u, /'Object'/u, /"Object"/v, /["Object"]/v, /[#Object]/v],
  sets = [/[[a-z]--[aeiou]]/v, /[\\p{L}&&[a-z]]/v, /[[[a-z]--[b]]--[c]]/v, /[^[a-z]--[b]]/v, /[[^[a-z]--[b]]--[c]]/v, /[\\[--[a-z]]/v, /[\\q{abc}--[b]]/v, /[[\\]]\\[+/],
  joined = "Object\\
s", // importScripts\\
  open = [ // \\
  ], // eval\\
  rows = JSON.parse(JSON.stringify([[1]])), cells = [rows[0][0], rows[12], rows?.[0], {[0]: 1}, [ 0 ], [/* 첫째 */0], [-1]],
  year = 2026, stylesheet = "css/app.css?v=${current}", icon = "images/icon.svg?v=${current}";`);
  for (const name of files) fs.appendFileSync(path.join(root, name), name === 'push-sw.js' ? worker : html);
  const result = run(script, ['--root', root]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), `${current} → ${next}`);
  const after = readFiles(root);
  for (const name of files) {
    assert.equal(after[name], withVersion(before[name], refsOf(name, before[name]), next) + (name === 'push-sw.js' ? worker : html), name);
    // 시험이 읽는 참조에도 더한 글은 없다.
    assert.deepEqual(refsOf(name, before[name] + (name === 'push-sw.js' ? worker : html)), refsOf(name, before[name]), name);
  }
});

test('주소는 정해진 형식의 로컬 css·js, 아이콘, 외부 출처만 받고 나머지는 저마다 알린다', t => {
  const root = fixture(t), contents = readFiles(root), v = versionOf(contents), fails = refuser(root, contents);
  assert.deepEqual(units.filter(char => parses(`0${char}in${char}[]`)), [...blank]);
  // 폴더와 파일 이름은 영문·숫자·_·-로 시작하고 그 뒤에는 .도 쓴다. 호스트는 영문 소문자·숫자·-를 .으로 잇고, 그 뒤 /, ?, #부터는 공백과 ", \만 못 쓴다.
  const first = `${word}-`, rest = `${first}.`, label = `${lower}${digits}-`, tail = except(`${blank}"\\`);
  // 견본 주소의 모든 자리(글자 하나를 바꾸는 자리, 글자 사이와 양끝에 하나를 끼우는 자리)에 모든 글자를 넣는다. 자리는 □로 적는다. open은 여러 글자가 되는 자리이고([되는 글자, 자리…]), 나머지 자리에는 원래 글자만 된다. passed는 되는 주소의 판정이다.
  const everySpot = (attr, sample, open, passed) => {
    const sets = new Map(open.flatMap(([chars, ...spots]) => { const set = new Set(chars); return spots.map(spot => [spot, set]); }));
    const spots = [...sample, ''].flatMap((char, i) => [[sample.slice(0, i), sample.slice(i), ''], ...char ? [[sample.slice(0, i), sample.slice(i + 1), char]] : []]);
    assert.equal(spots.filter(([before, after]) => sets.has(`${before}□${after}`)).length, sets.size, `${sample}: 적은 자리는 모두 이 주소의 자리다`);
    for (const [before, after, own] of spots) {
      const allowed = sets.get(`${before}□${after}`) ?? new Set(own);
      everyUnit(`${before}□${after}`, char => { const ref = refOf(attr, before + char + after, 1, '거부', attr === 'href'); return ref ? verdict([ref]) : ''; }, char => allowed.has(char) ? passed(before + char + after) : '거부');
    }
  };
  const named = (folder, type, version) => {
    const name = (...spots) => spots.map(spot => `${folder}${spot}.${type}?v=12`), end = (...spots) => spots.map(spot => `${folder}bc/de.${type}?v=${spot}`);
    return [`${folder}bc/de.${type}?v=12`, [
      [first, ...name('□c/de', '□bc/de', 'bc/□e', 'bc/□de')], [rest, ...name('b□/de', 'bc□/de', 'bc/d□', 'bc/de□')], [`${rest}/`, ...name('b□c/de', 'bc□de', 'bc/d□e')],
      ['.', `${folder}bc/de.□${type}?v=12`], [version, ...end('□2', '1□', '□12', '1□2', '12□')],
    ]];
  };
  const updated = value => { const at = value.indexOf('?v=') + 3; return `${value.slice(at)}@${at + 1}~${value.length + 1}`; }, skipped = () => '';
  everySpot('src', ...named('js/', 'js', digits), updated);
  everySpot('href', ...named('css/', 'css', digits), updated);
  everySpot('href', ...named('', 'svg', word), skipped);
  for (const type of ['png', 'ico', 'webmanifest']) everySpot('href', `a.${type}`, [[first, `□.${type}`, `□a.${type}`], [rest, `a□.${type}`], ['.', `a.□${type}`]], skipped);
  everySpot('src', 'https://ab.cd/e', [
    [label, 'https://□b.cd/e', 'https://□ab.cd/e', 'https://a□.cd/e', 'https://ab□.cd/e', 'https://ab.□d/e', 'https://ab.□cd/e'], [`${label}.`, 'https://a□b.cd/e'],
    [`${label}/?#`, 'https://ab.c□/e', 'https://ab.cd□/e'], [`${label}./?#`, 'https://ab.c□d/e', 'https://ab.cd□e'], [tail, 'https://ab.cd/□', 'https://ab.cd/□e', 'https://ab.cd/e□'],
  ], skipped);
  everySpot('href', '//ab.cd', [[label, '//□b.cd', '//□ab.cd', '//a□.cd', '//ab□.cd', '//ab.□d', '//ab.□cd'], [`${label}.`, '//a□b.cd'], [`${label}/?#`, '//ab.c□', '//ab.cd□'], [`${label}./?#`, '//ab.c□d']], skipped);
  everySpot('src', 'http://a.b', [['s', 'http□://a.b'], [label, 'http://□.b', 'http://□a.b', 'http://a□.b', 'http://a.□', 'http://a.□b'], [`${label}/?#`, 'http://a.b□']], skipped);
  // 호스트에도 쓸 수 있는 글자를 경로의 시작으로 잘못 읽는지 보려면 뒤에 호스트에 못 쓰는 글자가 필요하다.
  everyUnit('//ab.cd□!', char => refOf('src', `//ab.cd${char}!`, 0, '거부', false) === null, char => '/?#'.includes(char));
  // 위에서 본 글자들을 실제 명령에도 넣는다.
  const paths = ['a', 'b/c', '-b/-c', '_b.c-d/9.e-f_G', 'b/c/d', ...[...first].map(char => `${char}b/${char}`), `b${rest}/a${rest}`, `${'long-folder.name/'.repeat(9)}long-file.name`], wrong = ['', '/a', 'b//c/a', '../a', ' a', '가', '.a'];
  const page = rows => rows.map(([attr, value]) => attr === 'src' ? `<script src="${value}"></script>\n` : `<link href="${value}">\n`).join('');
  const site = 'oax2310-blip.github.io';
  const hosts = ['//a.b', `//${'long-label.'.repeat(9)}test/${'path/'.repeat(9)}`, `//${label}.${label}`, ...[...'/?#'].map(mark => `https://a.test${mark}${utf8(tail.join(''))}`), ...typos(site).filter(name => !name.includes('..')).map(name => `https://${name}/x`), 'http://cdn.example.test/', '//1a.2b.c.test/가/a-b\'c?d=1#e', 'https://cdn.example.test?a=1', '//cdn.example.test#a'];
  const local = paths.flatMap(path => [['src', `js/${path}.js?v=${v}`], ['href', `css/${path}.css?v=${v}`]]);
  const kept = [...hosts.flatMap(host => [['src', host], ['href', host]]), ...paths.flatMap(path => ['svg', 'png', 'ico', 'webmanifest'].map(type => ['href', `${path}.${type}`])), ...[...word, 'a_B9', word].map(version => ['href', `icons/a.svg?v=${version}`])];
  const text = contents['index.html'] + page([...local, ...kept]);
  assert.deepEqual(refsOf('index.html', text).slice(refsOf('index.html', contents['index.html']).length).map(ref => `${ref.path}?v=${ref.version}`), local.map(([, value]) => value));
  fs.writeFileSync(path.join(root, 'index.html'), text);
  const result = run(script, ['--root', root]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFiles(root)['index.html'], withVersion(text, refsOf('index.html', text), BigInt(v) + 1n));
  for (const name of files) fs.writeFileSync(path.join(root, name), contents[name]);
  const dots = name => !name.includes('..');
  const refused = [
    // 외부 주소 속의 공백
    ...[...blank].flatMap(char => [['src', `https://a.test/b${char}c.js`], ['href', `https://a.test/b${char}c.css`]]),
    // 정해진 글자에서 하나를 빼거나 겹친 것
    ...typos('js/').map(folder => ['src', `${folder}a.js?v=${v}`]), ...typos('css/').map(folder => ['href', `${folder}a.css?v=${v}`]), ...typos('.js?v=').filter(dots).map(end => ['src', `js/a${end}${v}`]), ...typos('.css?v=').filter(dots).map(end => ['href', `css/a${end}${v}`]),
    ...['.svg', '.png', '.ico', '.webmanifest'].flatMap(typos).filter(dots).map(end => ['href', `a${end}`]), ...typos('?v=').map(mark => ['href', `a.svg${mark}1`]),
    ...[...typos('https://').filter(start => start !== 'http://'), ...typos('http://'), ...typos('//')].map(start => ['src', `${start}a.test`]), ...['https://', 'http://', '//'].map(start => ['src', `${start}${site}/x`]),
    ...wrong.flatMap(path => [['src', `js/${path}.js?v=${v}`], ['href', `css/${path}.css?v=${v}`], ['href', `${path}.svg`]]),
    ...['', '?v=', '?v=1a', '?v=가', '?v=-1', `?v=${v} `, `?v=${v}?v=${v}`, `?x=${v}`, `&v=${v}`, 'x?v=1'].flatMap(end => [['src', `js/a.js${end}`], ['href', `css/a.css${end}`]]),
    ...['js/ajs', 'js/a.JS', 'JS/a.js', 'jsa.js', 'xjs/a.js', '/js/a.js', 'css/a.css', 'js/a.css', 'icons/a.svg', 'a.js'].map(path => ['src', `${path}?v=${v}`]), ...['css/acss', 'css/a.CSS', 'CSS/a.css', 'cssa.css', 'xcss/a.css', '/css/a.css', 'js/a.js', 'css/a.js', 'a.css'].map(path => ['href', `${path}?v=${v}`]),
    ...['asvg', 'a.svga', 'a.SVG', 'a.gif', './a.svg', 'a.svg?v=', 'a.svg?v=a-b', 'a.svg?v=가', 'a.svg?v=1 ', 'a.svg?v=1?v=1', 'a.svg?x=1', 'a.svg?', 'a.svg#a', 'a.pngx?v=1'].map(value => ['href', value]),
    ...['https://example/x', 'https://.example.test', 'https://a..test', 'https://a.', 'https://a.test.', 'https://a.test:80/', 'https://가.test', 'https://a.가', 'https://a b.test', 'https://a. b', 'https://A.test', 'https://a.Test', 'https://a/b.test', 'https://a.test가', 'https://a.test/b c', 'https://a.test/b\\c', 'https:https://a.test', 'https://a.test-가', 'https:a.test', 'https:/a.test', 'https:///a.test', 'httpss://a.test', 'htt://a.test', 'ftp://a.test', 'HTTPS://a.test', 'x//a.test', ' //a.test', '//a.test ', 'https//a.test', ':://a.test'].map(value => ['src', value]),
  ];
  // 정해진 부분만 있거나 되풀이한 것
  refused.push(['src', v], ['href', v], ['src', `js/a.js?v=js/a.js?v=${v}`], ['href', `css/a.css?v=css/a.css?v=${v}`], ...['a.', 'a.?v=1', 'a.svgpng', 'svg', '.svg'].map(value => ['href', value]));
  fails('index.html', refused.flatMap(([attr, value]) => [attr === 'src' ? '<script ' : '<link ', from, `${attr}="${value}"`, at, attr === 'src' ? '></script>\n' : '>\n']));
  // 서비스 워커는 js와 외부 출처만 받는다.
  const loads = ['icons/a.svg', 'css/a.css?v=1', 'js/a b.js?v=1', 'js/a.js', 'a.test/x.js', ''];
  fails('push-sw.js', loads.map(value => `importScripts("${value}");\n`).join(''), loads.map((value, i) => `${i + 1}행 "${value}"`).join('\n'));
});

test('태그의 이름·속성·공백은 정해진 글자만 받고, 다음 줄에서 어긋나도 그 자리를 알린다', t => {
  const root = fixture(t), contents = readFiles(root), v = versionOf(contents), fails = refuser(root, contents), html = contents['index.html'];
  // 이름에 쓸 수 있는 글자가 앞뒤에 하나라도 더 붙은 속성과, 값이 src인 속성은 주소가 아니다.
  const near = `a="src" b='href' ${['src', 'href'].flatMap(name => [...[...`${letters}_:@`].map(char => `${char}${name}`), ...[...`${word}:.@-`].flatMap(char => [`a${char}${name}`, `${name}${char}`])].flatMap(other => [`${other}="js/no.js"`, `${other}='js/no.js'`, other])).join(' ')}`;
  const added = `<p\t></p\t><p\r\n \ta_:@.-1="가 >"\r\t:b='가 "' @c c D="" _e=''/><H1 a ></H1\n/><x-1 b/></x-1 b="1">\n<script ${near} src="js/a.js?v=${v}"></script><link ${near} href="css/a.css?v=${v}" ${near}>\n`;
  const text = html + added, refs = refsOf('index.html', text);
  assert.deepEqual(refs.slice(refsOf('index.html', html).length).map(ref => ref.path), ['js/a.js', 'css/a.css']);
  fs.writeFileSync(path.join(root, 'index.html'), text);
  const result = run(script, ['--root', root]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFiles(root)['index.html'], withVersion(text, refs, BigInt(v) + 1n));
  for (const name of files) fs.writeFileSync(path.join(root, name), contents[name]);
  // 태그 하나를 규칙대로 한 글자씩 읽는다. 맞으면 이름과 끝을, 아니면 어긋난 자리를 돌려준다. 되는 글자를 검사기의 정규식과 따로 적은 것이라 모든 글자에서 둘을 견줄 수 있다.
  const readTag = text => {
    const has = (chars, i) => i < text.length && chars.includes(text[i]), skip = (chars, i) => { while (has(chars, i)) i++; return i; };
    const begin = text[1] === '/' ? 2 : 1;
    if (!has(letters, begin)) return {stop: 0};
    let i = skip(`${letters}${digits}-`, begin);
    for (const head = text.slice(0, i);;) {
      const gap = skip(space, i), end = has('/', gap) ? gap + 1 : gap;
      if (has('>', end)) return {head, end: end + 1};
      if (gap === i || !has(`${letters}_:@`, gap)) return {stop: gap === text.length || has('<', gap) ? i : gap};
      i = skip(`${word}:.@-`, gap);
      if (!has('=', i)) continue;
      const close = has(`"'`, i + 1) ? text.indexOf(text[i + 1], i + 2) : -1;
      if (close < 0) return {stop: i};
      i = close + 1;
    }
  };
  // 견본 태그의 글자마다 모든 글자로 바꾸어 넣는다. 자리마다 줄이 바뀌므로 어긋난 자리가 다르면 보이는 줄 수가 달라진다.
  const accepted = [], shape = text => verdict(localRefs('index.html', text)), stopped = (text, bad, reason) => `${quote('index.html', text, 0, bad, text.length)} (${reason})`;
  const tried = text => {
    const {head, end, stop} = readTag(text);
    if (stop !== undefined) return stopped(text, stop, why.shape);
    const [tag] = tagsOf(text);
    return tag && tag.head === head && tag.end === end ? '' : `시험이 읽은 태그 ${tag?.head}~${tag?.end}`;
  };
  for (const sample of ['<pq\nab="1"\ncd=\'2\'\n/>', '</pq\n>']) for (let i = 1; i < sample.length; i++) {
    const made = char => sample.slice(0, i) + char + sample.slice(i + 1);
    everyUnit(made('□'), char => shape(made(char)), char => tried(made(char)));
    accepted.push(...units.slice(0, 0x80).map(made).filter(text => readTag(text).end));
  }
  // 태그 이름을 어디까지 읽었는지는 그 뒤의 다음 줄에서 실패해야 드러난다.
  for (const prefix of ['<', '<p']) everyUnit(`${prefix}□\\n=`, char => shape(`${prefix}${char}\n=`), char => tried(`${prefix}${char}\n=`));
  for (const gap of space) {
    const tag = `<script${gap}a${gap}src="js/a.js?v=1"></script>`;
    assert.equal(shape(tag), found('index.html', tag));
    assert.equal(refsOf('index.html', tag).length, 1);
  }
  // 따옴표 안의 =와 닫는 따옴표를 새 속성의 시작으로 읽으면 그 뒤의 src가 사라진다.
  for (const gap of space) {
    const tag = `<script a="${gap}x="${gap === ' ' ? '\t' : ' '}src="js/a.js?v=1"></script>`;
    assert.equal(found('index.html', tag), shape(tag));
    assert.equal(refsOf('index.html', tag).length, 1);
  }
  // 글자를 하나 빼거나 겹친 태그와, 이름·속성·공백이 긴 태그
  const long = ['"', "'"].map(mark => `${space.repeat(3)}Long-attribute_name=${mark}가 -/>${mark}`).join('').repeat(4);
  for (const text of [...['<pq\nab="1"\ncd=\'2\'\n/>', '</pq\n>'].flatMap(typos).filter(text => /^<[^<]/.test(text)), ...['', '\n1', '\nb"', '\nb=1', '\nb="', '\n/ >'].map(end => `</Long-tag-name${long} b${space.repeat(3)}${end}\n>`)]) {
    if (readTag(text).end) accepted.push(text);
    assert.equal(shape(text), tried(text), text);
  }
  // 태그를 닫지 않고 <가 오면 앞의 공백을 몇 개든 넘지 않는다. 줄을 바꾼 값 뒤에서도 그 자리에서 멈춘다.
  for (const input of [...space].flatMap(char => [`«<p»\n\n${char}<b>`, `«<p\na»\n\n${char}<b>`, `«<p a="\n"»\n\n${char}<b>`]).concat('«<p a="1\n"»<b>', '«<p a="1\n"»c>')) judged('index.html', spot(input), why.shape);
  // 문서 끝에서 잘린 닫는 태그, 이름이 다른 닫는 태그. 끝까지 글자이므로 닫지 않은 것이다.
  for (const name of ['script', 'title', 'textarea', 'noscript']) for (const cut of [...Array.from({length: name.length}, (_, i) => `</${name.slice(0, i)}`), ...typos(`</${name}`).filter(close => !close.includes(`</${name}`))]) {
    judged('index.html', [from, `<${name}${name === 'script' ? ' src="//a.test"' : ''}>`, at, `\n${cut}`], why.end);
  }
  // 태그는 첫 >에서 끝난다. 뒤의 >는 글자다.
  accepted.push('<p>>', "</p a=''>>", `<!----!><script src="js/b.js?v=${v}"></script>-->`); // 주석도 첫 --!>에서 끝난다
  assert.deepEqual(tagsOf(`<p>></p a=''>>`).map(tag => [tag.start, tag.end]), [[0, 3], [4, 13]]);
  judged('index.html', spot('«<svg>»\n«<doctype html></svg>'), why.open('svg'), why.within('svg'));
  judged('index.html', spot('«<select>»>\n«<b></select>'), why.open('select'), why.within('select'));
  // 주석은 <!--로 열고 -->나 --!>로 닫는다. 바로 닫는 <!-->와 <!--->는 주석이 아니다. doctype은 <!doctype html>뿐이고 대소문자만 달라도 된다. □는 모든 글자, 뒤는 되는 글자다.
  const all = chars => except(chars).join(''), doctype = '<!doctype html>', letterOf = char => char.toLowerCase() + char.toUpperCase(), ok = {...Object.fromEntries([...doctype].slice(1).map((char, i) => [`${doctype.slice(0, i + 1)}□${doctype.slice(i + 2)}`, letterOf(char)])), '<!--□-->': except('>'), '<!--□--!>': except('>'), '<!---□-->': except('>'), '<!--가□->': '-', '<!--가-□>': '-', '<!--가--□>': '-!>', '<!--가--!□>': '>', '<!□-가-->': '-', '<!-□가-->': '-', '<!--□>가-->': except('->'), '<□--가-->': '!', '<!doctype html□>': '>', '<!doctype □html>': '', '<!doctype □ html>': '', '<!□doctype html>': ''};
  for (const [spot, chars] of Object.entries(ok)) {
    const passed = new Set(chars), [before, after] = spot.split('□'), made = char => before + char + after;
    everyUnit(spot, char => shape(made(char)), char => passed.has(char) ? '' : made(char)[1] === '!' ? stopped(made(char), 0, why.shape) : tried(made(char))); // <a--와 <adoctype은 태그 이름이다
  }
  // 시험이 읽는 태그(tagsOf)도 주석·글자 요소를 같은 자리에서 끝내고, 글자는 태그로 읽지 않는다.
  const notes = [...except('>').map(char => `<!--${char}--><!--${char}--!><!--가--${char}-->`), ...except('-!>').map(char => `<!--${char}-><p>-${char}><p>--!${char}<p>--${char}<p>-->`), ...except('<').map(char => `${char}!--${char}/p>${char}p>`)].join('');
  assert.deepEqual(tagsOf(notes), []);
  assert.equal(shape(notes), '');
  for (const name of ['title', 'textarea']) {
    const text = `<${name}>${except('</').map(char => `${char}/${name}<p><${char}${name}<p>`).join('')}</${name}>`;
    assert.deepEqual(tagsOf(text).map(tag => tag.name), [name, name]);
    assert.equal(shape(text), '');
  }
  for (const text of [...typos('<!--').filter(open => open[0] === '<' && open !== '<!---').map(open => `${open} 가 -->`), ...typos('<!doctype html>').filter(text => text[0] === '<' && !['<doctype html>', '<!doctype html>>'].includes(text)), '<!doctype>', '<!doctype html x>', '<!-->-->', '<!--->-->']) judged('index.html', [from, text], why.shape);
  // 글자 하나를 빼거나 겹친 이름은 다른 요소·속성이다. svg·select 안에서는 정해진 이름이 아니면 쓸 수 없다.
  const banned = ['base', 'math', 'style', 'iframe', 'object', 'embed', 'frameset', 'frame', 'noframes', 'noembed', 'xmp', 'plaintext'], inner = {svg: ['path', 'g', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'rect'], select: ['option', 'optgroup', 'hr']};
  accepted.push(...[...banned, 'svg', 'select'].flatMap(typos).filter(name => !banned.includes(name)).map(name => `<${name}><b></b></${name}>`), '<doctype html>', '<!doctype html>>', `<template ${typos('shadowrootmode').map(name => `${name}="open"`).join(' ')}></template>`, `${'<template>'.repeat(9)}${'</template>'.repeat(9)}`);
  for (const name of banned) judged('index.html', [from, `</${name}\n>`], why.element); // 닫는 태그만 있어도 쓸 수 없다
  for (const [box, names] of Object.entries(inner)) for (const name of [...names.flatMap(typos), names.join(''), `${names.at(-1)}${names.at(-1)}`]) if (name) judged('index.html', spot(`«<${box}>»\n«<${name}></${box}>`), why.open(box), why.within(box));
  for (const box of ['svg', 'select']) for (const name of ['body', 'html'].flatMap(typos)) judged('index.html', spot(`«<${box}>»\n«</${name}>`), why.open(box), why.within(box));
  judged('index.html', spot('«<noscript>\n»<</noscript>'), why.less);
  // 외부 주소의 가운데에 로컬 주소가 있어도 참조가 아니다.
  const nested = `<script src="//a.test/?${except(`${blank}"\\?`).map(char => `${char}js/a${char}css/a`).join('')}.js?v=${v}"></script>`;
  assert.equal(shape(nested), '');
  assert.deepEqual(refsOf('index.html', nested), []);
  // 주석·값·글자 요소·외부 주소 속의 모든 글자. 그 뒤의 글자가 어긋나도 끝까지 읽는다.
  const values = ` a="${all('"')} src " b='${all("'")} src="js/no.js?v=1" '`, everything = `<!--${all('')}--><p${values}></p${values}><script${values} src="//a.test/${all(`${blank}"\\`)}">${all('<')}</script><title>${all('')}</title><textarea>${all('')}</textarea><noscript>${all('<')}</noscript>`;
  assert.equal(verdict(localRefs('index.html', everything)), '');
  judged('index.html', [from, `<p${values}`, at, '1>'], why.shape);
  accepted.push(utf8(everything));
  const many = `${html}${accepted.join('\n')}\n<script src="js/a.js?v=${v}"></script>`;
  assert.equal(refsOf('index.html', many).at(-1).end, many.length - '></script>'.length);
  fs.writeFileSync(path.join(root, 'index.html'), many);
  const passed = run(script, ['--root', root]);
  assert.equal(passed.status, 0, passed.stderr);
  assert.equal(readFiles(root)['index.html'], withVersion(many, refsOf('index.html', many), BigInt(v) + 1n));
  for (const name of files) fs.writeFileSync(path.join(root, name), contents[name]);
  // 줄을 바꾼 주소, 안에 둘 수 있는 이름의 앞뒤에 글자가 붙은 요소, <가 여럿인 글자 요소
  for (const [input, ...whys] of [['<script «src="js/\na.js"»></script>'], ['<script «src=""»></script>'], ['<script «src»/></script>'], ["<link «href=''»>"], ['<link «href»>'], ...[`js/a.js?v=${v}\nx`, `x\njs/a.js?v=${v}`, `js/a.js?v=${v}\n`, '//a.test\n b', '//a.test/a\nb', ' \n//a.test'].map(value => [`<script «src="${value}"»></script>`]), ...[`css/a.css?v=${v}\nx`, `x\ncss/a.css?v=${v}`, 'a.svg\nx', 'x \na.svg'].map(value => [`<link «href="${value}"»>`]), ['«<svg>»\n«<rectx/></svg>', why.open('svg'), why.within('svg')], ['«<svg>»\n«<xpath/></svg>', why.open('svg'), why.within('svg')], ['«<select>»\n«<xhr></select>', why.open('select'), why.within('select')], ['«<select>»\n«<hrx></select>', why.open('select'), why.within('select')],
    ['«<noscript>\n»<b>\n<i></noscript>', why.less], ['«<title>가</title\n»/a></title>', why.close]]) fails('index.html', spot(input), ...whys);
});

test('워커의 이름과 호출은 앞뒤 글자·이스케이프까지 갈라 읽고, 다음 줄에서 어긋나도 그 자리를 알린다', t => {
  const root = fixture(t), contents = readFiles(root), v = versionOf(contents), fails = refuser(root, contents), small = smallWorker(v);
  // 쓸 수 없는 이름과 비슷하지만 다른 글자가 되는 이스케이프, 이름 앞뒤에 글자가 붙은 이름은 그대로 둔다.
  const other = ['We\\bAssembly', 'Re\\flect', 'Fu\\nction', 'P\\roxy', 'se\\tTimeout', 'e\\val', 'i\\x6aportScripts', 'i\\u006aportScripts', 'i\\u{6a}portScripts', ...['-', '/', ' ', 'q', '가'].map(char => `import\\${char}Scripts`), 'import\\\\Scripts'];
  const forbidden = ['eval', 'Function', 'constructor', 'Object', 'Reflect', 'Proxy', 'prototype', '__proto__', '__lookupGetter__', '__lookupSetter__', '__defineGetter__', '__defineSetter__', 'WebAssembly', 'setTimeout', 'setInterval'];
  // 코드에 적은 이름: 앞뒤에 이름 글자가 붙은 것과, 글자 하나를 빼거나 겹친 것
  const names = [...['eval', 'importScripts'].flatMap(name => [...[...word, '$'].flatMap(char => [`a${char}${name}`, `${name}${char}`]), ...[...letters, '_', '$'].map(char => `${char}${name}`)]), ...[...forbidden, 'importScripts'].flatMap(name => [...typos(name), `${name}${name}`])];
  // 이름의 글자마다(같은 글자는 한 번) 적을 수 있는 모든 이스케이프. 이 가운데 하나를 섞어 적어도 그 이름이고, 이스케이프에서 글자 하나를 빼거나 겹치거나 앞의 \\를 빼면 다른 글자다.
  const spelled = [...new Map([...forbidden, 'importScripts'].flatMap(name => [...name].map((char, i) => [char, [name, i]]))).values()].map(([name, i]) => {
    const char = name[i], hex = char.charCodeAt(0).toString(16), upper = hex.toUpperCase();
    return {name, head: name.slice(0, i), tail: name.slice(i + 1), forms: [...new Set([hex, upper].flatMap(hex => [`x${hex}`, `u00${hex}`, `u{${hex}}`, `u{${'0'.repeat(9)}${hex}}`])), char.charCodeAt(0).toString(8), ...'bfnrtvxu'.includes(char) ? [] : [char]]};
  });
  const joined = ['\n', '\r', '\r\n', '\u2028', '\u2029'].map(end => `\\${end}`), parted = ['\n', '\\\\\n', '\\\n\n', '\\\r\r\n', '\\\r\n\n']; // 줄을 잇는 것과 잇지 않는 것
  const spread = gaps => [...gaps, gaps.slice(0, 5).join('').repeat(2)].flatMap(gap => [['', `ev${gap}al`, ''], ['', 'eval', gap], [gap, 'eval', '']]); // [이름 앞, 이름, 이름 뒤]
  const apart = [
    ...spelled.flatMap(({name, head, tail, forms}) => forms.map(form => `${head}${form}${tail}`).filter(text => text !== name).map(text => `"${text}"`)),
    ...spelled.flatMap(({head, tail, forms}) => [...new Set(forms.flatMap(typos))].filter(form => !forms.includes(form.replace(/\{0+/, '{'))).map(form => `String.raw\`${head}\\${form}${tail}\``)),
    ...parted.flatMap(gap => [`\`ev${gap}al\``, `\`eval${gap}\``, `\`${gap}eval\``]),
    ...['0', '9', '10', '1234567890'].map(at => `x[${at}]`),
  ].filter(parses);
  const text = `${small}const other = {${other.map(name => `"${name}": 1`).join(', ')}};\nconst quoted = '"eval\\\n"';\nconst code = {${names.map(name => `${name}: 1`).join(', ')}}, x = [];\n${apart.map(code => `x.y = ${code};\n`).join('')}importScripts("https://cdn.example.test/가-/", "https://cdn.example.test/나-/", "js/a.js?v=${v}");\n`;
  fs.writeFileSync(path.join(root, 'push-sw.js'), text);
  const result = run(script, ['--root', root]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFiles(root)['push-sw.js'], text.replaceAll(`?v=${v}`, `?v=${BigInt(v) + 1n}`));
  for (const name of files) fs.writeFileSync(path.join(root, name), contents[name]);
  fails('push-sw.js', [
    small, ...spelled.flatMap(({head, tail, forms}) => forms.flatMap(form => ['"', from, `${head}\\${form}${tail}`, '";\n'])),
    ...spread(joined).flatMap(([before, word, after]) => [`"${before}`, from, word, `${after}";\n`]),
  ], ...spelled.flatMap(({name, forms}) => forms.map(() => name === 'importScripts' ? why.call : why.word)), ...spread(joined).map(() => why.word));
  // 문자열에 적은 이름에서 글자 하나가 바뀌거나 끼면 다른 글자다. 이스케이프와 줄 이음의 글자가 달라도 그렇다. 뒤는 넣어도 그 이름인 글자다.
  const inString = except('"\\\r\n'), hexes = `${digits}abcdefABCDEF`;
  const valid = rows => parses(`[${rows}]`) ? rows : rows.length > 1 ? [rows.slice(0, rows.length >> 1), rows.slice(rows.length >> 1)].flatMap(valid) : []; // 문법에 맞는 것
  for (const [literal, same] of [
    ['"□val"', 'e'], ['"e□al"', 'v'], ['"ev□l"', 'a'], ['"eva□"', 'l'], ['"e□val"', ''], ['"ev□al"', '\\'], ['"eva□l"', '\\'], // 앞뒤에 끼우는 자리는 아래에서 본다
    ['"\\□val"', 'e'], ['"ev\\□l"', 'a'], ['"ev\\□al"', '\n\r\u2028\u2029'],
    ['`□v\\\nal`', 'e'], ['`e□\\\nal`', 'v'], ['`ev□\nal`', '\\'], ['`ev\\\n□l`', 'a'], ['`ev\\\na□`', 'l'],
    ['`e□v\\\nal`', ''], ['`ev□\\\nal`', ''], ['`ev\\□\nal`', '\r'], ['`ev\\□\ral`', ''], ['`ev\\\n□al`', '\\'], ['`ev\\\r□al`', '\n\\'], ['`ev\\\na□l`', '\\'],
    ['x`eva\\x6□`', 'cC'], ['x`eva\\u006□`', 'cC'], ['x`eva\\u{6□}`', 'cC'], // 틀린 이스케이프는 앞에 이름이 붙은 백틱에만 쓸 수 있다
  ]) {
    const [before, after] = literal.split('□'), made = char => before + char + after, quoteAt = literal.search(/["`]/) + 1;
    assert.equal(verdict(localRefs('push-sw.js', `[${valid(except(same).map(made))}];`)), '', literal);
    for (const char of same) judged('push-sw.js', ['[', made(char).slice(0, quoteAt), from, made(char).slice(quoteAt), '];'], why.word);
  }
  const digit = spelled.flatMap(({head, tail, forms}) => forms.filter(form => form.length > 1).flatMap(form => [...form].flatMap((own, i) => hexes.includes(own) ? [...hexes].filter(char => char.toLowerCase() !== own.toLowerCase()).map(char => `"${head}\\${form.slice(0, i)}${char}${form.slice(i + 1)}${tail}": 1`) : []))).filter(row => parses(`({${row}})`));
  assert.equal(verdict(localRefs('push-sw.js', `x = {${digit.join()}};`)), '');
  // 문자열 밖의 코드에는 이름 글자, 공백, ASCII 기호만 올 수 있다. 짝을 이루어야 이름 글자가 되는 대리 코드 단위는 앞뒤 반쪽이 모두 나오게 짝으로 넣는다.
  const lowHalves = units.slice(0xdc00, 0xe000);
  const pairs = units.slice(0xd800, 0xdc00).flatMap(high => {
    const low = lowHalves.find(char => /\p{ID_Continue}/u.test(high + char));
    return low ? [high + low] : [];
  }).concat(lowHalves.map(low => '\ud840' + low));
  const id = `${word}$`, letter = [...nameChars, ...pairs], mark = units.slice(0x21, 0x7f).filter(char => !nameChars.has(char)), sign = [...blank, ...mark];
  // 코드의 자리(□)마다 글자를 하나씩 넣고, 문법에 맞는 줄만 열여섯씩 묶어 판정한다. 기호는 저마다 올 수 있는 문맥이 다르므로 문맥(spots)을 여러 개 둔다. «는 알리는 글이 시작하는 자리, »는 어긋난 자리(없으면 «)다.
  // judge(글자, 표시의 자리를 찾는 함수)는 [시작, 어긋난 자리, 이유]다. 로컬 참조면 숫자의 [시작, 끝]이고, 그대로 두는 글자면 없다.
  const everyCode = (spots, chars, judge) => {
    const rows = spots.flatMap(spot => chars.map(char => ({char, spot, code: `${spot.replace(/[«»]/g, '').split('□').join(char)};\n`}))), join = rows => rows.map(row => row.code).join('');
    for (let i = 0; i < rows.length; i += 16) {
      const group = rows.slice(i, i + 16), right = spots.length === 1 && parses(join(group)) ? group : group.filter(row => parses(row.code)), text = join(right), shown = []; // 문맥이 여럿이면 괄호나 백틱이 다른 줄과 짝을 이룰 수 있어 줄마다 본다
      let begin = 0, refused = false;
      for (const {char, spot, code} of right) {
        const [start, end, reason] = judge(char, mark => spot.slice(0, spot.indexOf(spot.includes(mark) ? mark : '«')).replace(/[«»]/g, '').replace('□', () => char).length) ?? [];
        if (reason) {
          refused = true;
          shown.push(`${quote('push-sw.js', text, begin + start, begin + end, text.length)} (${reason})`);
        } else if (end) shown.push(`1@${begin + start}~${begin + end}`);
        begin += code.length;
      }
      const place = `${group[0].spot}: U+${group[0].char.charCodeAt().toString(16).padStart(4, '0')}부터`;
      assert.equal(quickly(() => verdict(localRefs('push-sw.js', text))), shown.join('\n'), place);
      if (!refused) assert.equal(found('push-sw.js', text), shown.join('\n'), place); // 허용하는 글이면 시험이 읽는 참조도 같다
    }
  };
  const flagged = (reason, passed = '') => (char, at) => passed.includes(char) ? undefined : [at('«'), at('»'), reason], loaded = (passed = '') => (char, at) => passed.includes(char) ? undefined : [at('«'), at('»')], ignored = () => undefined;
  // 이름·문자열·대괄호·호출의 바로 앞에 기호가 올 수 있는 문맥
  const before = thing => ['a□_', '1,□_', '□_)', '□_]', '□_}', '{□_', 'if(1□_', '1?1□_', '1□_:1'].map(spot => spot.replace('_', thing));
  // 이름은 앞뒤에 영문·숫자·_·$가 붙어야 다른 이름이고(위의 names), 이름이 든 문자열은 다른 글자가 하나라도 더 들어야 그대로 둔다. \e는 e다.
  everyCode(['a□«eval□b'], letter, flagged(why.word, id));
  everyCode([...before('«eval'), '(class{□«eval=1})', '«eval□b', '«eval□', '(«eval□', '[«eval□', '{«eval□', '«eval□)', '«eval□1]', '«eval□`', '1?«eval□1', '«eval□1:1', '«eval□=1', ...before('"«eval"')], sign, flagged(why.word));
  everyCode(['"«□eval"'], units, (char, at) => char === '\\' ? [at('«'), at('«'), why.word] : undefined);
  for (const spot of ['"eval□"', '"\\□eval"', '"eval\\□"']) everyCode([spot], except(spot.startsWith('"\\') || spot.includes('l\\') ? '\n\r\u2028\u2029' : ''), ignored);
  everyCode(['a□`«eval`'], letter, flagged(why.word));
  // 속성 접근은 이름, 공백, 닫는 괄호와 따옴표 뒤의 [이고, 대괄호 안에는 숫자만 쓴다. 그 밖의 기호 뒤는 배열이다.
  everyCode(['a□«[k]'], [...letter, ...blank], flagged(why.computed));
  everyCode(['(a□«[k]', '[a□«[k]', 'x={□«[k]', ...['"', "'", '`', '/'].map(mark => `x=${mark}a□«[k]`), 'a?□«[k]'], [...')]}"\'`/.'], flagged(why.computed));
  everyCode(before('[k]'), mark, ignored);
  everyCode(['x«[□]'], letter, flagged(why.computed, digits));
  everyCode(['x«[□1]', 'x«[1□]', 'x«[0□1]', 'x«[1□□1]', 'x«[□1□]'], [...id, ...sign], flagged(why.computed, digits));
  // importScripts는 바로 앞에 .만 아니면 되고(영문·숫자·_·$면 다른 이름), 괄호 안의 따옴표 곁에는 공백만 쓴다.
  everyCode(['a□importScripts("js/a.js?v=«1»")'], letter, loaded(id));
  everyCode(before('importScripts("js/a.js?v=«1»")'), sign.filter(char => char !== '.'), loaded());
  assert.deepEqual(refsOf('push-sw.js', [...'importScripts'].flatMap((own, i) => except(own).map(char => `${'importScripts'.slice(0, i)}${char}${'importScripts'.slice(i + 1)}("js/a.js?v=1");`)).join('\n')), []); // 글자 하나가 다른 이름
  everyCode(['importScripts(□"js/a.js?v=«1»")', 'importScripts("js/a.js?v=«1»"□)', 'importScripts("js/a.js?v=«1»"□, "//a.test/")', 'importScripts("//a.test/",□"js/a.js?v=«1»")'], [...blank], loaded());
  everyCode(['«importScripts(□"//a.test/")', '«importScripts("//a.test/"□)', '«importScripts("//a.test/"□, "//b.test/")', '«importScripts("//a.test/",□"//b.test/")'], sign, flagged(why.call, blank));
  // 모양이 틀리면 앞에 .이나 ?.으로 이어진 이름부터 보인다.
  const chained = (char, at) => [`${id}.?`.includes(char) ? 0 : at('«'), at('»'), why.call];
  everyCode(['a□«b.importScripts(»x)'], letter, chained);
  everyCode(['a□«importScripts(»x)'], letter, flagged(why.call, id));
  everyCode([...before('«b.importScripts(»x)'), 'void□«b.importScripts(»x)'], sign, chained);
  everyCode([...before('«importScripts(»x)'), 'void□«importScripts(»x)'], sign.filter(char => char !== '.'), flagged(why.call));
  // 어긋난 자리는 더 읽는 글자(여는 괄호·공백·쉼표)이면 그 뒤의 »이고, 아니면 그 글자다.
  const stops = (read, passed = '') => (char, at) => passed.includes(char) ? undefined : [at('«'), at(read.includes(char) ? '»' : '□'), why.call], tails = ['\n»+x)', '\n»+x))', '\n»+x])', '\n»})', '\n»`)', '\n»', '»1)', ...['', '1', '1)', '1]', '}', '`'].map(end => `»// " x\n${end})`)];
  everyCode(['«importScripts□\n(\n»x)'], letter, stops('', id));
  for (const spot of ['«importScripts(\r□\n // "\r)', '«importScripts("//a.test/",\r□\n // "\r)']) everyCode([spot], letter, stops('')); // 주석에 따옴표가 있어도 주소가 아니다. CR 뒤에서는 LF만 같은 줄 끝에 든다
  everyCode([...['', '(', '[', '{', '1?'].map(open => `${open}«importScripts□\n(\n»x)`), '«importScripts□\n(\n»x):1'], sign, stops(blank));
  everyCode(['', '1', ')', '}', '`', '/', ':1'].flatMap(next => ['', '(', '[', '{', '1?'].map(open => `${open}«importScripts□\n»+x${next}`)), sign, stops('('));
  judged('push-sw.js', spot('«importScripts«[\n+x1];'), why.call, why.computed);
  for (const first of ['', '"//a.test/",']) judged('push-sw.js', spot(`importScripts(${first}\n«"// "»\n);`));
  everyCode([...['1]', '`', '='].map(next => `«importScripts□${next}\n(\nx)`), '«importScripts(\n□1□)', '«importScripts("//a.test/",\n□1□)'], mark.filter(char => char !== '"'), stops(''));
  everyCode([...tails.flatMap(tail => [`«importScripts(\n□${tail}`, `«importScripts("//a.test/",\n□${tail}`]), ...tails.slice(0, 3).map(tail => `«importScripts(\n□\n"//a.test/"${tail}`), '«importScripts("//a.test/"\n□\n,\n»+x)'], sign, stops(blank));
  everyCode([...['\n»+x)', '\n»x)', '\n»x))', '\n»x:1)', '\n»`)', '=\n»x)', '0]\n»)'].map(tail => `«importScripts("//a.test/"\n□${tail}`)], sign, stops(`${blank},`));
  // 주소 문자열에 쓸 수 있는 모든 글자. 틀린 주소면 문자열을 그대로 알리고, 틀린 모양이면 문자열 뒤까지 읽는다.
  const address = `"${utf8(inString.map(char => `${char})`).join(''))}"`, far = '"https://cdn.example.test/a"', odd = '"-/가 a"';
  fails('push-sw.js', [`${small}importScripts(`, from, address, at, `);\nimportScripts(${far}, `, from, address, at, ');\n']);
  for (const first of ['', `${far}, `]) fails('push-sw.js', [small, from, `importScripts(${first}${address}\n`, at, '+ x);\n'], why.call);
  // 자리마다 공백이 여럿이거나 주소가 여럿이어도 끝까지 읽는다.
  fails('push-sw.js', inWorker(small, [...blank].map(char => char.repeat(9)).map(gap => `«importScripts${gap}(${`${gap}${far}${gap},`.repeat(9)}${gap}${far}${gap}\n»+ x);`).join('\n')), ...[...blank].map(() => why.call));
  // 하나씩 다른 모양. 어긋난 글자 앞에서 줄을 바꿔, 호출의 어디까지 읽고 멈췄는지를 줄 번호로 본다.
  const wrong = (code, ...whys) => judged('push-sw.js', inWorker(small, `${code};`), ...whys);
  for (const code of ['importScripts(\n»"js\\x2fa.js?v=1")', ...[far, odd, '""'].flatMap(first => [`importScripts(${first}\n\n»+ x)`, `importScripts(\n\n${first}\u3000\n\n,\u3000\n\n»x)`, `importScripts(${first},\n\n${first}\n,\n${first}\n»+ x)`]), `importScripts(${far},\n${far},\n»...x)`, 'importScripts»\n\n`a`', 'importScripts»\n- 1', 'importScripts(\n»\\u0061)', 'importScripts(\n»\'a\')'])
    wrong(`«${code}`, why.call);
  for (const code of [`importScripts(»"${'a'.repeat(120)}\\a")`, 'importScripts(\n»)', 'importScripts»', `importScripts(»(${far}))`, 'importScripts(»(\nx))', 'importScripts(»x+")")', `importScripts(${far}, »x+")")`, 'importScripts("//a.test/)" »+ x)', `importScripts(${far}, "//a.test/)" »+ x)`, `importScripts("" »+ ${'a'.repeat(120)} + "b")`]) wrong(`«${code}`, why.call);
  judged('push-sw.js', spot('«self.importScripts(»x);'), why.call);
  wrong(`«self.importScripts(\n${far}\n»)`, why.call); // 모양이 맞아도 self.을 붙이면 안 된다
  wrong(`const text = "«eval"; const other = '"+b+"'; // "`, why.word); // 뒤의 따옴표와 짝을 이루어도 이름만 든 문자열이다
  wrong('«import\\u0053cripts(x);\n«importScripts(»y)', why.call, why.call);
  for (const word of ['void', 'typeof', 'delete', '1 in']) wrong(`${word}"«eval"`, why.word); // 따옴표 바로 앞에 올 수 있는 이름 글자
  // 앞에 .으로 이어진 이름만 함께 보인다.
  for (const code of ['«$a.B_1?.importScripts(»x)', '1/«self.importScripts(»x)', '1-«self.importScripts(»x)', 'f()«.importScripts(»x)', '() => { return «self.importScripts(»x); }', 'a?«importScripts(»x):0', 'a?1:«importScripts(»x)', '1-«importScripts(»x)', '1/«importScripts(»x)', '가«.importScripts(»x)']) wrong(code, why.call);
  for (const code of ['1-«importScripts»-1', '1/«importScripts»/1']) wrong(code, why.call);
  for (const code of ['1-«eval-1', '1/«eval/1', '가«eval', '«eval가', 'class A { «eval가() {} }', '"«eval\\\r"', '"«eval\\\n\\\n"', '"\\\r«eval"', '"\\\n\\\n«eval"']) wrong(code, why.word);
  wrong('1-importScripts(«"js/no.js"»)');
  judged('push-sw.js', spot('1;\r\n\n2;\r\u2028«eval;'), why.word);
  for (const bad of ['""', '"js/a b.js"']) wrong(`importScripts(${far}, «${bad}»)`);
  wrong('\\«u0061.importScripts(»x)', why.call);
  for (const last of ['"a"+"b"', '"js\\x2fa.js?v=1"']) wrong(`«importScripts(${far},\n»${last})`, why.call);
  wrong('"a"«.importScripts(»x)', why.call);
});

test('정해진 인수가 아니면 일반 실행·--check 모두 사용법을 알리고 아무 파일도 바꾸지 않는다', t => {
  // 인수를 잘못 읽으면 기본 루트를 고칠 수 있으므로, 기본 루트도 임시 폴더가 되게 스크립트를 복사해 실행한다.
  const root = fixture(t), before = readFiles(root), entry = path.join(root, 'scripts/bump-asset-version.cjs');
  fs.mkdirSync(path.dirname(entry));
  fs.copyFileSync(script, entry);
  // 폴더 이름의 -와 --는 인수가 아니다. run이 os.tmpdir()에서 실행되므로 이름만 넘기면 -로 시작하는 상대 경로가 된다.
  const dash = fs.mkdtempSync(path.join(os.tmpdir(), '-bump-')), inner = path.join(root, 'a--b');
  t.after(() => fs.rmSync(dash, {recursive: true, force: true}));
  fs.mkdirSync(inner);
  const copies = {[path.basename(dash)]: dash, [inner]: inner}, current = versionOf(before), next = BigInt(current) + 1n;
  for (const folder of Object.values(copies)) for (const name of files) fs.writeFileSync(path.join(folder, name), before[name]);
  const unchanged = shown => { for (const folder of [root, dash, inner]) assert.deepEqual(readFiles(folder), before, shown); };
  for (const args of [['--root'], ['--root', ''], ['--root', '--check'], ['--root', '--wat'], ['--wat'], ['--wat', root], ['--root', root, '--wat'], ['--wat', '--root', root], ['--root', path.basename(dash), '--wat'], [root], ['-check'], ['--checks'], ['--root', root, root], ['--root', root, '--root'], ['']])
    for (const given of [args, ['--check', ...args], [...args, '--check']]) {
      const result = run(entry, given);
      assert.deepEqual([result.status, result.stdout, result.stderr], [1, '', '사용법: node scripts/bump-asset-version.cjs [--check] [--root <폴더>]\n'], JSON.stringify(given));
      unchanged(JSON.stringify(given));
    }
  for (const [given, folder] of Object.entries(copies)) {
    for (const args of [['--check', '--root', given], ['--root', given, '--check'], ['--check', '--root', given, '--check'], ['--check', '--check', '--root', given], ['--root', path.join(root, '없음'), '--root', given, '--check']]) {
      const result = run(entry, args);
      assert.deepEqual([result.status, result.stdout, result.stderr], [0, `${current} (일치)\n`, ''], JSON.stringify(args));
      unchanged(JSON.stringify(args));
    }
    const result = run(entry, ['--root', given]);
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, `${current} → ${next}\n`, ''], given);
    for (const name of files) assert.equal(readFiles(folder)[name], withVersion(before[name], refsOf(name, before[name]), next), name);
    for (const name of files) fs.writeFileSync(path.join(folder, name), before[name]);
    unchanged(given);
  }
});

test('로컬 참조가 하나도 없는 파일이 있으면 일반 실행·--check 모두 코드 1로 끝나고 파일을 보존한다', t => {
  const root = fixture(t), contents = readFiles(root);
  for (const name of files) for (const text of ['', name === 'push-sw.js' ? '// importScripts("js/old.js?v=1");\n' : '<!-- <script src="js/old.js?v=1"></script> -->\n']) {
    fs.writeFileSync(path.join(root, name), text);
    for (const args of [[], ['--check']]) {
      const result = run(script, ['--root', root, ...args]);
      assert.equal(result.status, 1, name);
      assert.equal(result.stderr, `${name}: 로컬 ?v= 참조가 없습니다.\n`);
      assert.deepEqual(readFiles(root), {...contents, [name]: text}, `${name}: 어느 파일도 바꾸지 않는다`);
    }
    fs.writeFileSync(path.join(root, name), contents[name]);
  }
});

test('서비스 워커는 읽기만 하고 실행하지 않는다', t => {
  const root = fixture(t), contents = readFiles(root);
  const marker = path.join(root, 'executed');
  // 분리된 문맥(node:vm)을 빠져나와도 임시 폴더에 빈 표시 파일만 남기는 무해한 코드. 쓸 수 없는 이름이 있는 것은 거부되고, 없는 것은 읽기만 하고 통과한다.
  const escape = `try { this.constructor.constructor("return process")().getBuiltinModule("fs").writeFileSync(${JSON.stringify(marker)}, ""); } catch {}`;
  vm.runInNewContext(escape); // 실행되면 실제로 표시 파일이 생기는 코드인지 먼저 확인한다
  assert.ok(fs.existsSync(marker)); fs.rmSync(marker);
  for (const [code, status] of [[escape, 1], ['throw Error("시작 실패");', 0], ['for (;;) {}', 0], ['self.addEventListener("install", () => { for (;;) {} });', 0]]) for (const args of [['--check'], []]) {
    const written = {...contents, 'push-sw.js': atEnd(contents['push-sw.js'], code)};
    for (const name of files) fs.writeFileSync(path.join(root, name), written[name]);
    const result = run(script, [...args, '--root', root]);
    assert.equal(result.status, status, `${code} ${args}: ${result.stderr}`);
    assert.ok(!fs.existsSync(marker), `실행됨: ${code}`);
    const updates = status === 0 && !args.length, next = BigInt(versionOf(contents)) + 1n;
    assert.deepEqual(readFiles(root), updates ? Object.fromEntries(files.map(name => [name, withVersion(written[name], refsOf(name, written[name]), next)])) : written);
  }
  assert.doesNotMatch(fs.readFileSync(script, 'utf8'), /runIn|compileFunction|createContext|child_process|node:worker/);
});

test('쓰는 도중 실패하면 이미 쓴 파일을 되돌리고 코드 1로 끝난다', t => {
  const root = fixture(t), before = readFiles(root), hook = path.join(root, 'fail.cjs');
  // 실제 스크립트에 쓰기 실패만 연결한다. plan은 파일마다 몇 번째 쓰기를 실패시킬지(all이면 모두), cut은 일부만 쓰고 실패할지, lost는 두 번째부터 읽지 못할 파일을 정한다.
  const failing = (plan, cut, lost = []) => {
    fs.writeFileSync(hook, `const fs = require('node:fs'), path = require('node:path'), write = fs.writeFileSync, read = fs.readFileSync, count = {}, seen = {}, plan = ${JSON.stringify(plan)};
fs.readFileSync = (file, ...rest) => {
  const name = path.basename(String(file));
  seen[name] = (seen[name] || 0) + 1;
  if (${JSON.stringify(lost)}.includes(name) && seen[name] > 1) throw Error('읽기 실패 시험');
  return read(file, ...rest);
};
fs.writeFileSync = (file, data) => {
  const name = path.basename(file);
  count[name] = (count[name] || 0) + 1;
  if (plan[name] !== 'all' && count[name] !== plan[name]) return write(file, data);
  if (${cut}) write(file, data.slice(0, 100));
  throw Error('쓰기 실패 시험');
};`);
    const result = run(script, ['--root', root], ['--require', hook]);
    assert.equal(result.status, 1, `${JSON.stringify(plan)} ${cut}`);
    assert.equal(result.stdout, '');
    return result.stderr.trim();
  };
  for (const name of files) for (const cut of [false, true]) {
    assert.equal(failing({[name]: 1}, cut), `${name}: 쓰지 못했습니다(쓰기 실패 시험). 네 파일 모두 실행 전 내용입니다.`);
    assert.deepEqual(readFiles(root), before, `${name} ${cut}: 네 파일이 실행 전과 같다`);
  }
  // 되돌리기까지 실패하면 그 파일만 알리고 나머지는 되돌린다.
  assert.equal(failing({'valuation.html': 1, 'index.html': 2}, false), 'valuation.html: 쓰지 못했습니다(쓰기 실패 시험). 되돌리지 못한 파일: index.html');
  const after = readFiles(root);
  assert.notEqual(after['index.html'], before['index.html']);
  for (const name of files.slice(1)) assert.equal(after[name], before[name], name);
  fs.writeFileSync(path.join(root, 'index.html'), before['index.html']);
  assert.equal(failing({'push-sw.js': 1, 'index.html': 2, 'valuation.html': 2}, false), 'push-sw.js: 쓰지 못했습니다(쓰기 실패 시험). 되돌리지 못한 파일: index.html, valuation.html');
  for (const name of files) fs.writeFileSync(path.join(root, name), before[name]);
  // 내용이 그대로인 파일은 다시 쓰지 않으므로, 끝까지 쓸 수 없는 파일도 실행 전 내용이다. 쓴 파일을 읽어 확인하지 못하면 알리고, 아직 쓰지 않은 파일은 읽지 않는다.
  assert.equal(failing({'assets.html': 'all'}, false), 'assets.html: 쓰지 못했습니다(쓰기 실패 시험). 네 파일 모두 실행 전 내용입니다.');
  assert.equal(failing({'assets.html': 1}, false, ['push-sw.js']), 'assets.html: 쓰지 못했습니다(쓰기 실패 시험). 네 파일 모두 실행 전 내용입니다.');
  assert.deepEqual(readFiles(root), before);
  assert.equal(failing({'assets.html': 1}, false, ['index.html']), 'assets.html: 쓰지 못했습니다(쓰기 실패 시험). 되돌리지 못한 파일: index.html');
});

test('서비스 워커에서 쓸 수 없는 문법을 스크립트와 push-sw.js의 머리 주석에 모두 적는다', () => {
  const source = fs.readFileSync(script, 'utf8'), names = [...checkerForbidden];
  assert.ok(names.length >= 15);
  // 스크립트는 siteHost, push-sw.js는 importScripts보다 앞에 있는 주석이다.
  for (const [file, {notes: text, problems}] of [['스크립트', notesBefore(source, 'siteHost')], ['push-sw.js', notesBefore(fs.readFileSync(path.join(repo, 'push-sw.js'), 'utf8'), 'importScripts')]]) {
    assert.ok(!problems.length, `${file}: ${problems.join(', ')}`);
    const words = new Set(text.match(/[\w$]+/g));
    assert.deepEqual(names.filter(name => !words.has(name)), [], file);
    for (const form of ['x[k]', '{[k]: v}', 'x[0]', 'x[ 0 ]', 'x[/* 첫째 */0]']) assert.ok(text.includes(form), `${file}: ${form}`);
  }
});

test('머리 주석은 이름보다 앞에서 주석만 있는 줄이다', () => {
  const row = except('\n\r\u2028\u2029'), inline = row.join(''); // 한 줄에 쓸 수 있는 모든 글자
  for (const [source, notes] of [
    ['// 가\n/* 나\n다 */\n  // 라\n\nload(1);\n// 뒤', '// 가\n/* 나\n다 */\n  // 라'],
    ['"use strict"; // 가\n/* 나 */ /* 다 */\nload(1); // 라', '/* 나 */ /* 다 */'],
    ['// 가\nconst first = 1; // 나\n// 다\n/* 라 */ load(1);', '// 가\n// 다'],
    ['/**/\nload(1);', '/**/'],
    ['// 가\nclass u{61}load(1);', '// 가'],
    ['/* js/core.js - 안내 */\n//\nload(1);', '/* js/core.js - 안내 */\n//'],
    ['\n// 가\n  \nload(1);', '// 가'],
    ['  \nload(1);', ''],
    ['/* 가\n나 */(load)(1);', '/* 가'],
    ['const one = /a//* 가\n나 */\nload(1);', '나 */'], // 정규식을 닫는 /에 바로 붙은 주석
    ['const note = `// 가\n// 나\n// 다`;\nload(1);', ''],
    ['const note = `\n/* 가 */\n// ${1 +\n// 나\n1}\n// 다`;\nload(1);', '// 나'],
    ['const text = "https://a.test/*"; // 가\n// 나\nconst one = /\\//, set = /[/*]/;\nconst two = /\\/*/;\n// 다\nload(1); /* 끝 */', '// 나\n// 다'],
    ['// 가\nconst one = /[+-/*]/;\nother(1);\n/* 나 */+/]/;\nload(1);', '// 가'], // 정규식 속의 /*는 지운 뒤가 문법에 맞아도 주석이 아니다
    ['// load 가\nconst text = "load";\n// 나\nload(1);', '// load 가\n// 나'],
    ['load(1);\n// 가', ''],
    [`/*${inline}*/\n//${inline}\nload(1);`, `/*${inline}*/\n//${inline}`],
    ['x = 2\n*/ 가*/\n// 나\nload(1);', '// 나'], // 정규식을 여는 /의 앞에 *가 있어도 주석이 아니다
    ['/* 가\n나 *//다/;\nload(1);', '/* 가'], // 주석 끝에 바로 붙은 정규식
    // 처음 나오는 load다. 다른 이름의 일부는 load가 아니다.
    ['// 가\nload(1);\n// 나\nload(2);', '// 가'],
    ...['pre', '_', '$', '설명', 'é', '𠮷', 'a\u0301', 'a\u200c', 'a\u200d', '\\u0061', '\\u{61}', '\\u{6a}', '\\u{00006A}', '\\u{0000061}'].map(part => `${part}load(1);`).concat(['er', '_', '$', '9', '설명', 'é', '𠮷', '\u0301', '\u200c', '\u200d', '\\u0061', '\\u{61}'].map(part => `load${part}(1);`), 'Load(1);', 'class A { #load = 1; }', ...typos('load').map(name => `${name}(1);`), ...[...digits, ...'abcdefABCDEF'].map(char => `\\u{4e${char}0}load(1);`))
      .map(code => [`// 가\n${code}\n// 나\nload(1);`, '// 가\n// 나']),
    // 이름 글자가 아닌 것이 붙어 있으면 load다.
    ...['(load)(1);', 'load\nundefined;', '{}load(1);', '[load];', '-load;', '설명.load(1);', '"설명"+load;', '/설명/+load;', '`설명${load}설명`;', '설명:load(1);', '1/load/1;', 'if (a) {/\\u{a/}load(1);', '\u3000load\u3000(1);', '/* 설명 */load/* 설명 */(1);', ...units.filter(char => !nameChars.has(char)).flatMap(char => [`1${char}load;`, `;${char}load;`, `load${char}1;`, `load${char};`]).filter(parses)].map(code => [`// 가\n${code}\n// 나\nload(1);`, '// 가']),
  ]) for (const end of ['\n', '\r\n', '\r', '\u2028', '\u2029'])
    assert.deepEqual(notesBefore(source.replaceAll('\n', end), 'load'), {notes, problems: notes ? [] : ['load보다 앞줄에 머리 주석 없음']}, JSON.stringify([source, end]));
  // 모든 글자. 주석은 //와 /*에서만 시작하고 */에서만 끝나며, 이름 글자가 하나라도 붙으면 load가 아니다.
  const starts = [...nameChars].filter(char => parses(`${char}b`)), ended = `/*${row.filter(char => char !== '*').map(char => `${char}/`).join('')}*/\n/*${row.filter(char => char !== '/').map(char => `*${char}`).join('')}*/`;
  for (const [code, notes] of [
    [ended, ended],
    [`// 가\n${[...starts.map(char => `${char}/1;`), ...row.filter(char => !'/*'.includes(char)).map(char => `/${char}/;`).filter(parses)].join('\n')}\n/* 나 */`, '// 가\n/* 나 */'],
    [`// 가\n${[...starts.map(char => `${char}load;`), ...[...nameChars].map(char => `a${char}load;load${char};load${char}b;`)].join('')}\n// 나`, '// 가\n// 나'],
  ]) assert.deepEqual(notesBefore(`${code}\nload(1);`, 'load'), {notes, problems: []});
  // 기준 이름이 없는 것과 머리 주석이 없는 것을 구분한다. 이름이 없으면 첫 코드보다 앞줄의 주석을 본다. 뒤에 남은 주석까지 없다고 하지 않는다.
  const lost = '코드에 기준으로 삼는 load 없음', none = '첫 코드보다 앞줄에 머리 주석 없음';
  for (const [source, notes, problems] of [
    ['// 가\nload(1);\nother(1);\n// 뒤', '// 가', []],
    ['// 가\nother(1);\n// 뒤', '// 가', [lost]],
    ['load(1);\n// 가\nother(1);\n// 뒤', '', ['load보다 앞줄에 머리 주석 없음']],
    ['other(1);\n// 뒤', '', [lost, none]],
    ['"use strict";\n// 가\nother(1);', '', [lost, none]],
    ['(() => {\n// 가\n  other(1);\n})();', '', [lost, none]],
    [`#!${inline}\n// 나\nother(1);`, '// 나', [lost]],
    [`// 가\n${[...blank].filter(char => !'\n\r\u2028\u2029'.includes(char)).join('')}\n/* 나 */\nother(1);`, '// 가\n/* 나 */', [lost]], // 공백만 있는 줄은 코드가 아니다
    ['#!\n// 나\nother(1);', '// 나', [lost]],
    ['#!/usr/bin/env 가\nother(1); // 나', '', [lost, none]],
    ['// load(1);\nconst note = "load(1);\\\n// 가"; // 나\n// 다', '// load(1);', [lost]],
    ['/* 가 */ other(1);', '', [lost, none]],
    ['// 가\n/* 나 */', '// 가\n/* 나 */', [lost]],
    [`// 가\n// ${inline}`, `// 가\n// ${inline}`, [lost]],
    ['', '', [lost, '머리 주석 없음']],
    ['// 가\nload(1);\nconst broken = ;', '', ['JS 문법 오류']],
  ]) for (const end of ['\n', '\r\n', '\r', '\u2028', '\u2029'])
    assert.deepEqual(notesBefore(source.replaceAll('\n', end), 'load'), {notes, problems}, JSON.stringify([source, end]));
});

test('거부 시험이 기대하는 출력은 표시한 자리의 줄 번호·원문·이유로 만들고, 검사기의 실제 출력과 같다', t => {
  const root = fixture(t), contents = readFiles(root), v = versionOf(contents), fails = refuser(root, contents), small = smallWorker(v);
  const two = `src="js/core.js" src="js/core.js?v=${v}" defer`, tag = `<script ${two}></script>`, long = `js/${'a'.repeat(170)}.js`;
  // 표시한 입력, 이유, 글자 그대로 적은 출력
  for (const [name, input, whys, shown] of [
    // 원문에 이유나 …, \ufffd와 같은 글자가 있어도 그대로 보인다.
    ['index.html', `«<script title="안내 (${why.src})\n설명" ${two}>»</script>\n`, [why.src], `1행 <script title="안내 (${why.src})\n2행 설명" ${two}></script> (${why.src})`],
    ['index.html', `«<script ${two}>»</script> (${why.src}) \ufffd\n`, [why.src], `1행 ${tag} (${why.src}) \ufffd (${why.src})`],
    ['index.html', `«<script title="a … b\n…\nc" ${two}>»</script> … d\n`, [why.src], `1행 <script title="a … b\n2행 …\n3행 c" ${two}></script> … d (${why.src})`],
    // 주석에 같은 태그가 있어도 실제 태그의 줄이다.
    ['index.html', `<!--\n${tag}\n-->\n«<script ${two}>»</script>\n`, [why.src], `4행 ${tag} (${why.src})`],
    ['push-sw.js', `${small}// self[next];\n/*\neval("1"); */\nself«[next];\n«eval("1");`, [why.computed, why.word], `5행 [next]; (${why.computed})\n6행 eval("1"); (${why.word})`],
    ['index.html', '«<svg title="(여기서 연 svg)">»<path/>\n«<p>글</p>\n', [why.open('svg'), why.within('svg')], `1행 <svg title="(여기서 연 svg)"> (여기서 연 svg)\n2행 <p>글</p> (svg 안에 둘 수 없는 요소입니다)`],
    // 줄이는 경계. 어긋난 자리 앞이 100자까지는 그대로, 101자부터 줄인다. 160자까지는 그대로, 161자부터 줄인다.
    ['index.html', `«<i a="${'가'.repeat(92)}" »= x>`, [why.shape], `1행 <i a="${'가'.repeat(92)}" = x> (${why.shape})`],
    ['index.html', `«<i a="${'가'.repeat(93)}" »= x>`, [why.shape], `1행 <i a="${'가'.repeat(34)} … ${'가'.repeat(48)}" = x> (${why.shape})`],
    ['index.html', `«<i a »= "${'나'.repeat(150)}">`, [why.shape], `1행 <i a = "${'나'.repeat(150)}"> (${why.shape})`],
    ['index.html', `«<i a »= "${'나'.repeat(151)}">`, [why.shape], `1행 <i a = "${'나'.repeat(151)}" … (${why.shape})`],
    ['index.html', '«<i\na\nb\nc\nd »= 1>', [why.shape], `1행 <i\n2행 a\n3행 b\n4행 c\n5행 d = 1> (${why.shape})`],
    ['index.html', '«<i\na\nb\nc\nd\ne »= 1>', [why.shape], `1행 <i\n…\n4행 c\n5행 d\n6행 e = 1> (${why.shape})`],
    ['index.html', '«<i\na\nb\nc\nd\ne\nf »= 1>', [why.shape], `1행 <i\n…\n5행 d\n6행 e\n7행 f = 1> (${why.shape})`],
    // 가운데를 줄인 줄의 끝과 마지막이 아닌 줄도 160자까지다. 겹친 공백은 하나로 합친 뒤에 세고, 빈 줄은 줄 번호만 남는다.
    ['index.html', `«<i a="${'가'.repeat(100)}" »= "${'나'.repeat(200)}">`, [why.shape], `1행 <i a="${'가'.repeat(34)} … ${'가'.repeat(48)}" = "${'나'.repeat(64)} … (${why.shape})`],
    ['index.html', `«<i a="${'가'.repeat(200)}"\nb »= 1>`, [why.shape], `1행 <i a="${'가'.repeat(154)} …\n2행 b = 1> (${why.shape})`],
    ['index.html', `«<i a »= 1>${' '.repeat(200)}끝`, [why.shape], `1행 <i a = 1> 끝 (${why.shape})`],
    ['index.html', `«<i a »= 1>${' '.repeat(100)}${'나'.repeat(100)}`, [why.shape], `1행 <i a = 1> ${'나'.repeat(100)} (${why.shape})`],
    ['index.html', `«<i \t a  »= 1>${'나'.repeat(400)}`, [why.shape], `1행 <i a = 1>${'나'.repeat(151)} … (${why.shape})`],
    ['index.html', '\t«<i\ta\t\t»= 1>\t\f\v\u00a0\u3000\ufeff\u2028\u2029끝\t', [why.shape], `1행 <i a = 1> 끝 (${why.shape})`],
    ['push-sw.js', `${small}«importScripts(\u2028\u2029»x);`, [why.call], `2행 importScripts(\n3행\n4행 x); (${why.call})`],
    ['push-sw.js', `${small}\u2029\t«eval;\t\u2028가;`, [why.word], `3행 eval; (${why.word})`],
    ['index.html', '가\r\n\n«<i a »= 1>', [why.shape], `3행 <i a = 1> (${why.shape})`],
    ['index.html', '«<i\n\n  a »= 1>', [why.shape], `1행 <i\n2행\n3행 a = 1> (${why.shape})`],
    ['index.html', `«<i a="${'가'.repeat(153)}"  \nb »= 1>`, [why.shape], `1행 <i a="${'가'.repeat(153)}"\n2행 b = 1> (${why.shape})`],
    // 100자는 태그 전체가 아니라 어긋난 자리가 있는 줄에서 센다.
    ['index.html', `«<i a="${'가'.repeat(60)}"\nb="${'나'.repeat(60)}" »= 1>`, [why.shape], `1행 <i a="${'가'.repeat(60)}"\n2행 b="${'나'.repeat(60)}" = 1> (${why.shape})`],
    // HTML은 U+2028·U+2029에서 줄이 바뀌지 않는다.
    ['index.html', '\u2028«<i a="\u2029" »= 1>\u2028끝', [why.shape], `1행 <i a=" " = 1> 끝 (${why.shape})`],
    // 이모지는 두 칸이라 줄인 자리에서 잘리면 \ufffd가 된다.
    ['index.html', `«<i a="${'😀'.repeat(50)}b" »= 1>`, [why.shape], `1행 <i a="${'😀'.repeat(17)} … \ufffd${'😀'.repeat(23)}b" = 1> (${why.shape})`],
    ['index.html', `«<i a="b${'😀'.repeat(50)}" »= 1>`, [why.shape], `1행 <i a="b${'😀'.repeat(16)}\ufffd … ${'😀'.repeat(24)}" = 1> (${why.shape})`],
    ['index.html', `«<i »= "${'😀'.repeat(90)}">`, [why.shape], `1행 <i = "${'😀'.repeat(77)} … (${why.shape})`],
    ['index.html', `«<i a»= "${'😀'.repeat(90)}">`, [why.shape], `1행 <i a= "${'😀'.repeat(76)}\ufffd … (${why.shape})`],
    // 잘못된 참조는 그 참조만 보인다. 같은 경로도 저마다의 줄이다.
    ['index.html', `<script src="${long}?v=${v}"></script>\n<script «src="${long}"»></script>\n<script «src="${long}"»></script> 끝`, [], [2, 3].map(row => `${row}행 src="js/${'a'.repeat(32)} … ${'a'.repeat(46)}.js"`).join('\n')],
    ['push-sw.js', `importScripts("${long}?v=${v}",\r«"${long}"»);`, [], `2행 "js/${'a'.repeat(36)} … ${'a'.repeat(46)}.js"`],
  ]) {
    const made = refusal(name, spot(input), whys);
    assert.equal(made.shown, shown);
    fails(name, made.text, shown);
  }
  // 출력에 나가는 모든 글자. 공백은 한 칸이 되고 줄 양끝에서는 빠진다. 나머지는 줄 끝의 바로 앞뒤에서도 그대로다. JS는 U+2028·U+2029에서도 줄이 바뀐다.
  // 글자마다 [앞의 글, 보일 글, 뒤의 글, 이유, 출력할 줄들, 줄 수]를 만들어 열여섯 개씩 묶고, 검사기의 판정과 시험이 만드는 기대(quote)를 모두 그 줄들과 비교한다. 이유가 있으면 보일 글의 처음이, 없으면 끝이 어긋난 자리다.
  const kept = char => blank.includes(char) ? '' : char, between = char => kept(char) || ' ', ends = '\n\r\u2028\u2029';
  const everyShown = (name, chars, make) => {
    for (let i = 0; i < chars.length; i += 16) {
      const spots = [], shown = [];
      let text = '', row = 1;
      for (const char of chars.slice(i, i + 16)) {
        const [head, source, rest, reason, rows, count = rows.length] = make(char), start = text.length + head.length;
        text += head + source + rest;
        spots.push([start, start + source.length, reason]);
        shown.push(rows.map((line, i) => `${row + i}행 ${line}`.trim()).join('\n') + reason);
        row += count;
      }
      assert.equal(verdict(localRefs(name, text)), shown.join('\n'));
      assert.equal(spots.map(([start, end, reason]) => quote(name, text, start, reason ? start : end, reason ? text.length : end) + reason).join('\n'), shown.join('\n'));
    }
  };
  everyShown('index.html', except('"\r\n'), char => ['<script ', `src="a${char}b\n${char}b${char}\r${char}b${char}\r\n${char}c"`, '></script>\n', '', [`src="a${between(char)}b`, ...Array(2).fill(`${kept(char)}b${kept(char)}`), `${kept(char)}c"`]]);
  everyShown('push-sw.js', units, char => ends.includes(char) ? ['', 'eval; // a', `${char}b\n`, ` (${why.word})`, ['eval; // a'], 2] : ['', `eval; // a${char}b`, '\n', ` (${why.word})`, [`eval; // a${between(char)}b`]]);
  for (const gap of blank) if (!'\r\n'.includes(gap)) {
    const text = `<script src="a${gap}${gap}b"></script>`;
    assert.equal(verdict(localRefs('index.html', text)), '1행 src="a b"');
    assert.equal(quote('index.html', text, 8, text.indexOf('>'), text.indexOf('>')), '1행 src="a b"');
  }
  // 160자에서 줄인 줄은 앞뒤에 어떤 글자가 있어도 앞 160자만 남는다.
  const plain = except(blank).join(''), rowsOfAll = Array.from({length: Math.ceil(plain.length / 150)}, (_, i) => `eval; //${plain.slice(150 * i, 150 * i + 150).repeat(3)}`);
  assert.equal(verdict(localRefs('push-sw.js', rowsOfAll.join('\n'))), rowsOfAll.map((row, i) => `${i + 1}행 ${row.slice(0, 160)} … (${why.word})`).join('\n'));
  // 주소에 importScripts(가 있어도 실제 호출이 시작한 자리부터 보인다.
  const far = 'importScripts("https://cdn.example.test/importScripts(1).js",', call = badCall(`${far}\n"js/a.js?v=${v}");`, 'js/a.js', `'js/a.js?v=${v}'`);
  assert.equal(refusal('push-sw.js', call, [why.call]).shown, `1행 ${far}\n2행 'js/a.js?v=${v}'); (${why.call})`);
  fails('push-sw.js', call, why.call);
  // 여러 줄 태그는 »가 없으면 태그 끝까지, 있으면 »가 있는 줄까지 보인다.
  const rows = `<script\n  src="js/a.js?v=${v}"\n  defer></script>\n`;
  for (const [to, reason, shown] of [
    ['src="js/a.js" src="js/a.js"', why.src, `1행 <script\n2행 src="js/a.js" src="js/a.js"\n3행 defer></script> (${why.src})`],
    ['src »= "js/a.js"', why.shape, `1행 <script\n2행 src = "js/a.js" (${why.shape})`],
  ]) {
    const made = badTag('index.html', rows, 'js/a.js', to);
    assert.equal(refusal('index.html', made, [reason]).shown, shown);
    fails('index.html', made, reason);
  }
  // 도우미가 고르는 자리는 앞뒤의 주석·글자·속성에 같은 글이 있어도 실제 태그·참조다. 닫는 body는 마지막 것, 같은 참조는 처음 것이고 앞·뒤·가운데만 같은 경로는 고르지 않는다. 읽는 판단은 맨 앞 시험에서 본다.
  const own = `importScripts("js/a.js?v=${v}");`, aside = '<!-- <body> </body> -->', words = '<p title="</body>">글</p><textarea></body></textarea></body-x></x-body><body>';
  const calls = `// ${own}\nconst first = '${own}'; importScripts("js/js/a.js?v=${v}");\n${own}\nconst last = '${own}'; // ${own}\n${own}\n`;
  for (const [name, made, reason, shown] of [
    ...['</body>', '</BODY>', '</body \t>', '</Body\n  >'].map(close => ['index.html', inBody(`글</body>\n${words}\n${aside}\n${close}\n${aside}\n${words}</html>\n`, '«<base>'), why.element, `4행 <base>${close.split('\n')[0].replace(/\s+/, ' ')} (${why.element})`]),
    ['index.html', inBody(`${aside}\n${words}</html>\n`, '«<base>'), why.element, `3행 <base> (${why.element})`], // 닫는 body가 없으면 문서 끝이다
    // script와 link는 같은 틀로 본다. 앞뒤의 주석, 비슷한 경로 셋, 뒤의 같은 참조, 속성 속의 여는 태그와 태그 끝
    ...[['script', 'src', 'js/', '></script>', why.src], ['link', 'href', 'css/', '>', why.href]].flatMap(([kind, attr, folder, close, reason]) => {
      const type = `.${folder.slice(0, -1)}`, path = `${folder}${folder}a${type}`, bare = `${attr}="${path}"`, real = `${attr}="${path}?v=${v}"`, note = `<!-- <${kind} ${real}${close} -->`;
      const near = [`${folder}a${type}`, `${folder}${path}`, `${path}${type}`].map(path => `<${kind} ${attr}="${path}?v=${v}"${close}`).join('');
      const twin = `${note}\n${near}\n<${kind} title="<${kind}\n< b" ${real}\n  data-note="a > b ${close}\nc" defer${close}\n${note}\n<${kind} ${real}${close}\n`;
      return [
        ['index.html', badRef('index.html', twin, path, bare), undefined, `4행 ${bare}`],
        ['index.html', badTag('index.html', twin, path, `${bare} ${bare}`), reason, `3행 <${kind} title="<${kind}\n4행 < b" ${bare} ${bare}\n5행 data-note="a > b ${close}\n6행 c" defer${close} (${reason})`],
      ];
    }),
    ['push-sw.js', badRef('push-sw.js', calls, 'js/a.js', '"js/a.js"'), undefined, '3행 "js/a.js"'],
    ['push-sw.js', badCall(calls, 'js/a.js', "'js/a.js',\n'js/b.js'"), why.call, `3행 importScripts('js/a.js', (${why.call})`], // 어긋난 자리는 to의 시작이다
    // 실제 파일의 마지막 줄과 섞이지 않게 새 줄의 블록 안에 더한다.
    ['push-sw.js', inWorker(`${small}const a = 1; // 끝`, 'const a = 2;\n«eval("1");'), why.word, `5행 eval("1"); (${why.word})`],
  ]) {
    const whys = reason ? [reason] : [];
    assert.equal(refusal(name, made, whys).shown, shown);
    fails(name, made, ...whys);
  }
  // 자리를 표시하지 않았거나 이유보다 적으면 기대로 만들지 않는다.
  for (const [input, whys] of [[tag, []], [tag, [why.src]], [`«${tag}`, [why.src, why.shape]]]) assert.throws(() => refusal('index.html', spot(input), whys), {name: 'AssertionError'});
});
