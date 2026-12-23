// 세 HTML과 push-sw.js의 로컬 자산 버전을 확인하고 함께 +1 한다.
// 사용: node scripts/bump-asset-version.cjs [--check] [--root <폴더>]
const fs = require('node:fs');
const path = require('node:path');

const files = ['index.html', 'assets.html', 'valuation.html', 'push-sw.js'];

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

const rawText = new Set(['script', 'style', 'title', 'textarea']);
const unclear = new Set(['noscript', 'iframe', 'xmp', 'noembed', 'noframes', 'plaintext']); // 읽는 방식이 상황에 따라 다른 요소
// 브라우저가 실행하는 자리의 script·link 주소. 주석, template, 글자 내용(rawText) 안은 불러오지 않으므로 뺀다. 구조를 확신할 수 없으면 오류로 멈춘다.
function htmlRefs(text) {
  const refs = [], open = {template: 0, svg: 0, math: 0};
  const next = /<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<(?:!(?!--)|\?|\/(?![a-z]))[^>]*|<(\/?)([a-z][^\s\/>]*)/gi; // 주석 | <!doctype>·<? 등 | 태그
  const attribute = /[\s\/]*(?:(>)|([^\s\/>][^\s\/>=]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>][^\s>]*)?)?)/y;
  for (let tag; (tag = next.exec(text));) {
    if (/^<!\[CDATA/i.test(tag[0])) refs.push({source: '<![CDATA[ 는 쓸 수 없습니다'});
    if (!tag[2]) continue;
    const name = tag[2].toLowerCase(), closing = !!tag[1], attrs = [];
    attribute.lastIndex = next.lastIndex;
    for (let attr; (attr = attribute.exec(text)) && !attr[1];) {
      const source = attr[0].replace(/^[\s\/]+/, '');
      attrs.push({name: attr[2].toLowerCase(), source, at: attribute.lastIndex - source.length});
    }
    if (!attribute.lastIndex) break; // 끝나지 않은 태그는 브라우저도 버린다
    next.lastIndex = attribute.lastIndex;
    const bad = why => refs.push({source: `<${tag[1]}${tag[2]}> ${why}`});
    const drawing = open.svg || open.math;
    if (name in open) {
      if (name === 'template' && attrs.some(attr => attr.name === 'shadowrootmode')) bad('안의 참조는 확인할 수 없습니다');
      if (name === 'template' && drawing) bad('은 그림 안에 둘 수 없습니다');
      open[name] = Math.max(0, open[name] + (closing ? -1 : 1));
      continue;
    }
    if (closing) continue;
    const wanted = {script: 'src', link: 'href'}[name];
    if (drawing && (wanted || rawText.has(name) || unclear.has(name))) bad('은 그림 안에 둘 수 없습니다');
    if (name === 'base' && !open.template) bad('은 주소의 뜻을 바꾸므로 쓸 수 없습니다');
    if (wanted && !open.template) {
      const urls = attrs.filter(attr => ['src', 'href', 'xlink:href'].includes(attr.name));
      if (urls.length !== 1) bad(`에는 ${wanted}가 하나만 있어야 합니다`);
      for (const {source, at} of urls) {
        const value = new RegExp(`^${wanted}="([^"]*)"$`).exec(source)?.[1];
        const ref = value === undefined ? {source} : refOf(wanted, value, at + wanted.length + 2, source, name === 'link');
        if (ref) refs.push(ref);
      }
    }
    if (rawText.has(name) || unclear.has(name)) {
      const end = new RegExp(`</${name}(?=[\\s/>])|$`, 'gi');
      end.lastIndex = next.lastIndex;
      const {index} = end.exec(text), inside = text.slice(next.lastIndex, index);
      if ((name === 'script' || unclear.has(name)) && /<!--|<(?:script|link|base|template)\b/i.test(inside)) bad('안의 참조는 확인할 수 없습니다');
      next.lastIndex = index;
    }
  }
  return refs;
}

// 서비스 워커의 importScripts("…", "…"). 주석 안은 빼고, 다른 모양으로 적힌 importScripts는 모두 오류다.
function workerRefs(text) {
  const refs = [];
  const code = text.replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|`(?:\\.|[^`\\])*`|\/(?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^\/\\\[\r\n])+\//g, part =>
    /^\/[\/*]/.test(part) ? part.replace(/[^\r\n]/g, ' ') : part); // 주석만 같은 길이의 빈칸으로 지워 위치를 지킨다. 문자열·정규식 속의 //·/*는 주석이 아니다
  for (const {index} of code.matchAll(/importScripts/g)) {
    const call = /^importScripts\(\s*("[^"\\\r\n]*"(?:\s*,\s*"[^"\\\r\n]*")*)\s*\)/.exec(code.slice(index));
    if (!call || /[\w$.\\"'`]/.test(code[index - 1] || '')) {
      refs.push({source: code.slice(index).split(')')[0].trim() + ')'});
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
