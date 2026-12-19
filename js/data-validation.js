// 백업·동기화의 JSON 경계. 검증만 하며 기본값·id·필드를 만들거나 원본을 고치지 않는다.
// 옛 숫자 문자열·빈 선택값과 알 수 없는 호환 필드는 보존한다. 오류에는 입력값을 넣지 않는다.
// 끝의 backupFileDay는 세 화면 공용으로 백업·복구 파일 이름의 한국 날짜만 만들며 기록은 읽거나 바꾸지 않는다.
const externalData = (()=>{
  const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  const absent=v=>v===undefined||v===null;
  const fail=path=>{throw Error(`기록 형식이 맞지 않습니다 (${path}). 기존 기록은 변경하지 않았습니다.`);};
  function tree(value){
    let count=0;
    function visit(v,depth){
      if(++count>250000||depth>40)fail("기록 크기·구조");
      if(typeof v==="number"&&(!Number.isFinite(v)||Math.abs(v)>Number.MAX_SAFE_INTEGER))fail("숫자 범위");
      if(typeof v==="string"&&v.length>1000000)fail("문자열 길이");
      if(!v||typeof v!=="object")return;
      if(Array.isArray(v)){if(v.length>10000)fail("목록 길이");for(const x of v)visit(x,depth+1);}
      else for(const key of Object.keys(v)){
        if(["__proto__","constructor","prototype"].includes(key))fail("예약된 필드");
        visit(v[key],depth+1);
      }
    }
    visit(value,0);
  }
  function record(v,path){if(!object(v))fail(path);}
  function list(v,path,each,nullable=false){
    if(absent(v))return;
    if(!Array.isArray(v))fail(path);
    v.forEach((x,i)=>{if(nullable&&x===null)return;if(each)each(x,`${path}[${i}]`);});
  }
  function strings(v,keys,path){for(const k of keys)if(!absent(v[k])&&typeof v[k]!=="string")fail(`${path}.${k}`);}
  function numbers(v,keys,path,min=-Number.MAX_SAFE_INTEGER,max=Number.MAX_SAFE_INTEGER,integer=false){
    for(const k of keys){const x=v[k];if(absent(x)||x==="")continue;
      if(!["number","string"].includes(typeof x)||typeof x==="string"&&!x.trim())fail(`${path}.${k}`);
      const n=Number(x);if(!Number.isFinite(n)||n<min||n>max||integer&&!Number.isInteger(n))fail(`${path}.${k}`);
    }
  }
  function flags(v,keys,path){for(const k of keys)if(!absent(v[k])&&typeof v[k]!=="boolean")fail(`${path}.${k}`);}
  function child(v,k,path,check){if(!absent(v[k])){record(v[k],`${path}.${k}`);check?.(v[k],`${path}.${k}`);}}
  function records(v,path,check,nullable=false){list(v,path,(x,p)=>{record(x,p);check?.(x,p);},nullable);}
  function recordMap(v,path,check){if(absent(v))return;record(v,path);for(const x of Object.values(v))if(x!==null){record(x,path);check?.(x,path);}}
  function notify(v,path){
    if(v.onAt===undefined)return;
    const at=v.onAt,day=typeof at==="string"?at.slice(0,10):"";
    const date=new Date(day+"T00:00:00Z");
    if(typeof at!=="string"||at.length>40||!(/^(?!0000)\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/).test(at)||
       !Number.isFinite(Date.parse(at))||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==day)fail(`${path}.onAt`);
  }
  function trade(v,path){
    numbers(v,["price","execPrice","executionPrice","priceOverride","shares","contracts","qty","plannedQty","plannedShares","plannedValue","value","amount","actual","plannedActual","targetPrice","settlementPrice"],path);
    flags(v,["completed","done","notify","partial","execPending"],path);
    if(Object.hasOwn(v,"execPending")&&v.execPending===null)fail(`${path}.execPending`);
    child(v,"execution",path,(e,p)=>{
      numbers(e,["price","fx","sourceQty","sourcePrice","referencePrice","plannedQty","qty"],p);
      strings(e,["targetId","ticker","account","name","currency"],p);records(e.rows,`${p}.rows`,trade);
    });
  }
  function stages(v,path,keys=[],flagKeys=[]){records(v,path,(x,p)=>{
    trade(x,p);strings(x,["name","id","condition",...keys],p);flags(x,flagKeys,p);
    records(x.buys,`${p}.buys`,(b,q)=>{trade(b,q);strings(b,keys,q);flags(b,flagKeys,q);},true);
  });}
  function rebuy(v,path){
    record(v,path);strings(v,["id","name","ticker","note","currency","startLine","endLine","floorLine","plannedEndLine","resumeEndLine"],path);
    // 명시적 재매수 초기화·새 선물 계획의 세대. 옛 기록에는 없으며 검증·읽기에서는 만들지 않는다.
    if(Object.hasOwn(v,"stopEpoch")&&(typeof v.stopEpoch!=="string"||!/^[a-z0-9][a-z0-9-]{7,63}$/.test(v.stopEpoch)))fail(`${path}.stopEpoch`);
    numbers(v,["lowPrice","floorPrice","currentPrice","finalPrice","amount","shares","contracts","stepPct","sellPct","targetPct"],path);
    numbers(v,["steps"],path,1,10000,true);
    numbers(v,["endPrice"],path,0);
    // month: 달러선물 손절·재매수를 반영한 보유 월물, manual: 보유를 직접 고친 기록(futures-rebuy.js). 손절의 partial·plannedQty(부분 체결)는 trade에서 검사한다(rebuy.js futureCutPlan).
    // 손절 legs: 여러 월물에서 판 손절의 월물별 계약·판 시점 단순평균가(futures-rebuy.js futureCutLegs).
    records(v.cuts,`${path}.cuts`,(x,p)=>{trade(x,p);strings(x,["afterLine","month"],p);flags(x,["manual"],p);records(x.legs,`${p}.legs`,(l,q)=>{trade(l,q);strings(l,["month"],q);});},true);stages(v.stages,`${path}.stages`,["month"],["manual","rebuyEnd","directRebuy"]);
    records(v.stages,`${path}.stages`,(x,p)=>numbers(x,["directRound"],p,1,60,true));
    // cutRestart: 이어서 새 손절의 시작 위치(at, cuts 위치)와 그때까지 재매수한 계약(rebought), 그 뒤 지난 미복원을 되찾은 재매수(prior). 정수가 아니면 rebuy.js futureCutRestart가 무시한다.
    child(v,"cutRestart",path,(d,p)=>numbers(d,["at","rebought","prior"],p,0,10000,true));
    child(v,"directPlan",path,(d,p)=>{
      numbers(d,["startPrice","endPrice"],p,0.01);numbers(d,["rounds"],p,1,60,true);numbers(d,["contracts"],p,1,10000,true);strings(d,["condition"],p);
      if(!["up","down"].includes(d.condition))fail(`${p}.condition`);
      if(!Array.isArray(d.names)||d.names.length>60)fail(`${p}.names`);list(d.names,`${p}.names`,(x,k)=>{if(typeof x!=="string")fail(k);});
    });
    child(v,"notify",path,notify);child(v,"auto",path);
  }
  // 적용 때만 저장하는 이력(최대 200개). 필수 타입·실제 날짜·비율·문자열 길이를 검사하며 없던 배열을 만들지 않는다.
  function splitLog(value){
    if(value===undefined)return;
    if(!Array.isArray(value)||value.length>200)fail("splitLog");
    const date=s=>typeof s==="string"&&/^(?!0000)\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
    const ids=new Set();
    value.forEach((v,i)=>{
      const p=`splitLog[${i}]`;record(v,p);
      if(typeof v.id!=="string"||!v.id.trim()||v.id.length>128||ids.has(v.id))fail(`${p}.id`);ids.add(v.id);
      if(typeof v.ticker!=="string"||!/^[A-Z0-9][A-Z0-9.\/-]{0,31}$/.test(v.ticker)||["BTC-USD","KS200"].includes(v.ticker))fail(`${p}.ticker`);
      for(const k of ["from","to"])if(!Number.isInteger(v[k])||v[k]<1||v[k]>1000)fail(`${p}.${k}`);
      if(v.from===v.to)fail(`${p}.to`);
      if(!date(v.exDate))fail(`${p}.exDate`);
      if(typeof v.appliedAt!=="string"||v.appliedAt.length>40||!date(v.appliedAt.slice(0,10))||!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(v.appliedAt)||!Number.isFinite(Date.parse(v.appliedAt)))fail(`${p}.appliedAt`);
      for(const k of ["planner","assets"])if(typeof v[k]!=="boolean")fail(`${p}.${k}`);
      if(v.actionId!==undefined&&v.actionId!==`${v.ticker}:${v.exDate}:${v.from}:${v.to}`)fail(`${p}.actionId`);
      if(v.source!==undefined&&!["auto","manual"].includes(v.source))fail(`${p}.source`);
      if(v.dismissed!==undefined&&typeof v.dismissed!=="boolean")fail(`${p}.dismissed`);
      for(const [k,side] of [["plannerTrades","planner"],["assetsTrades","assets"]])if(v[k]!==undefined){
        if(!Array.isArray(v[k])||v[k].length>5000||!v[side]&&v[k].length)fail(`${p}.${k}`);
        const seen=new Set();
        v[k].forEach((x,j)=>{if(typeof x!=="string"||!x.trim()||x.length>256||seen.has(x))fail(`${p}.${k}[${j}]`);seen.add(x);});
      }
      if(!v.planner&&!v.assets&&v.dismissed!==true)fail(p);
    });
  }
  // 요율과 확인 시각은 하나의 선택값으로 병합한다. 입력 전에는 필드 자체가 없다.
  function futureMarginRateValid(v){
    if(!Array.isArray(v)||v.length!==2||typeof v[0]!=="number"||!(v[0]>0&&v[0]<=100))return false;
    const at=v[1];
    if(typeof at!=="string"||!/^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(at))return false;
    const time=Date.parse(at);
    return Number.isFinite(time)&&new Date(time).toISOString()===at;
  }
  const futureBuyEpoch=v=>typeof v==="string"&&v.length>=1&&v.length<=80&&!/[^A-Za-z0-9._-]/.test(v);
  function futureBuyArchive(f){
    const path="futures.buyPlanArchive",epoch=f.buyPlanEpoch,archive=f.buyPlanArchive;
    if(epoch===undefined&&archive===undefined)return;
    if(!futureBuyEpoch(epoch))fail("futures.buyPlanEpoch");
    if(!Array.isArray(archive)||!archive.length||archive.length>100)fail(path);
    const ids=new Set();let rows=0;
    for(const [i,item] of archive.entries()){
      const p=`${path}[${i}]`;
      record(item,p);
      if(!futureBuyEpoch(item.id)||ids.has(item.id))fail(`${p}.id`);
      ids.add(item.id);
      if(item.previousEpoch!==undefined&&(!futureBuyEpoch(item.previousEpoch)||item.previousEpoch===item.id))fail(`${p}.previousEpoch`);
      const at=item.archivedAt,date=new Date(typeof at==="string"?at:"");
      if(typeof at!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(at)||
         !Number.isFinite(date.getTime())||date.toISOString()!==(at.includes(".")?at:at.replace("Z",".000Z")))fail(`${p}.archivedAt`);
      if(item.buyPlan!==undefined){
        const b=item.buyPlan,k=`${p}.buyPlan`;
        record(b,k);
        numbers(b,["endPrice","manualEndPrice"],k,0);numbers(b,["contracts"],k,1,100,true);
        strings(b,["startLine","endLine"],k);
        for(const key of ["startLine","endLine"])if(typeof b[key]==="string"&&b[key].length>32)fail(`${k}.${key}`);
        if(b.units!==undefined&&(!Array.isArray(b.units)||b.units.length>4||new Set(b.units).size!==b.units.length||
           b.units.some(unit=>!["선","일선","주선","개월선"].includes(unit))))fail(`${k}.units`);
      }
      if(!Array.isArray(item.rounds)||!item.rounds.length||(rows+=item.rounds.length)>8000)fail(`${p}.rounds`);
      item.rounds.forEach((r,j)=>{
        const q=`${p}.rounds[${j}]`;record(r,q);
        if(typeof r.line!=="string"||!r.line.trim()||r.line.length>160)fail(`${q}.line`);
        if(!Number.isInteger(r.slot)||r.slot<0||r.slot>2)fail(`${q}.slot`);
        if(!Number.isFinite(r.executionPrice)||!(r.executionPrice>0))fail(`${q}.executionPrice`);
        if(typeof r.mergedMonth!=="string"||r.mergedMonth.length!==6||!/^(?!0000)\d{4}(?:0[1-9]|1[0-2])$/.test(r.mergedMonth))fail(`${q}.mergedMonth`);
      });
    }
    if(!ids.has(epoch))fail("futures.buyPlanEpoch");
  }
  const futuresPnlMonth=v=>typeof v==="string"&&/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(v);
  const futuresPnlContract=v=>typeof v==="string"&&/^(?!0000)\d{4}(0[1-9]|1[0-2])$/.test(v);
  const futuresPnlPrice=v=>typeof v==="number"&&v>0&&v<=1000000;
  const futuresWindowAmount=v=>typeof v==="number"&&Math.abs(v)<=Number.MAX_SAFE_INTEGER;
  const futuresWindowMonth=v=>futuresPnlMonth(v)&&v>="1990-01";
  const futuresWindowIndex=m=>Number(m.slice(0,4))*12+Number(m.slice(5))-1;
  const futuresWindowEvidenceLimit=36;
  function futuresWindowDay(v){
    if(typeof v!=="string"||!/^(?:199\d|[2-9]\d{3})-\d\d-\d\d$/.test(v))return false;
    const at=Date.parse(v+"T00:00:00Z");
    return Number.isFinite(at)&&new Date(at).toISOString().slice(0,10)===v;
  }
  function futuresWindowFields(f){
    const path="futures.baselinePnlWindow",w=f.baselinePnlWindow;
    if(w===undefined)return;
    record(w,path);
    const {start,asOf,amount,carry,months,adjustment,averages,preserveMonth,opening,unresolvedMonth,beforeFirstSession}=w;
    if(Object.keys(w).some(k=>!["start","asOf","amount","carry","months","adjustment","averages","preserveMonth","opening","unresolvedMonth","beforeFirstSession"].includes(k))||
       !futuresWindowMonth(start)||!futuresWindowDay(asOf)||
       futuresWindowIndex(new Date(Date.parse(asOf+"T00:00:00Z")+864e5).toISOString().slice(0,7))-futuresWindowIndex(start)!==11||
       (unresolvedMonth!==undefined&&(unresolvedMonth!==asOf.slice(0,7)||preserveMonth!==undefined))||
       (beforeFirstSession!==undefined&&(unresolvedMonth!==undefined||preserveMonth!==undefined||
         opening!==undefined||asOf.slice(0,7)!==
           new Date(Date.parse(asOf+"T00:00:00Z")+864e5).toISOString().slice(0,7)))||
       (preserveMonth!==undefined&&(preserveMonth!==true||new Date(Date.parse(asOf+"T00:00:00Z")+864e5).getUTCDate()!==1))||
       ![amount,carry,f.baselinePnl].every(futuresWindowAmount)||!futuresWindowAmount(amount+carry)||
       (adjustment!==undefined&&(!futuresWindowAmount(adjustment)||!futuresWindowAmount(f.baselinePnl-adjustment)))||
       !Array.isArray(averages)||averages.length>250||averages.some(row=>!Array.isArray(row)||row.length!==3||
         !futuresPnlContract(row[0])||!Number.isSafeInteger(row[1])||row[1]<1||!futuresWindowAmount(row[2])||row[2]<=0))fail(path);
    if(beforeFirstSession!==undefined&&beforeFirstSession!==true){
      record(beforeFirstSession,path);
      const {through,first,attributedThrough}=beforeFirstSession,month=asOf.slice(0,7);
      if(Object.keys(beforeFirstSession).some(k=>!["through","first","attributedThrough"].includes(k))||
         !futuresWindowDay(through)||through.slice(0,7)!==month||through>asOf||
         (first!==undefined&&(!futuresWindowDay(first)||first.slice(0,7)!==month||first<=through))||
         (attributedThrough!==undefined&&(!first||!futuresWindowDay(attributedThrough)||
            attributedThrough.slice(0,7)!==month||attributedThrough<first||attributedThrough>asOf)))fail(path);
    }
    if(opening!==undefined){
      record(opening,path);
      if(Object.keys(opening).some(k=>!["month","lots"].includes(k))||
         !futuresWindowMonth(opening.month)||opening.month<=asOf.slice(0,7)||
         (preserveMonth&&new Date(Date.parse(asOf+"T00:00:00Z")+864e5).toISOString().slice(0,7)!==opening.month))fail(path);
      record(opening.lots,path);
      const entries=Object.entries(opening.lots);
      if(entries.length>250||entries.some(([m,row])=>!futuresPnlContract(m)||!Array.isArray(row)||row.length!==2||
         !Number.isSafeInteger(row[0])||row[0]<0||!futuresWindowAmount(row[1])||preserveMonth&&row[1]!==0)||
         !futuresWindowAmount(entries.reduce((sum,[,row])=>sum+row[1],0)))fail(path);
    }
    if(months!==undefined){
      record(months,path);
      const entries=Object.entries(months).sort(([a],[b])=>a.localeCompare(b));
      if(!entries.length||entries.length>futuresWindowEvidenceLimit||entries.some(([m,value],i)=>
        !futuresWindowMonth(m)||!futuresWindowAmount(value)||
        futuresWindowIndex(start)-futuresWindowIndex(m)!==entries.length-i)||
        (entries.length<futuresWindowEvidenceLimit&&entries.reduce((sum,[,value])=>sum+value,0)!==carry))fail(path);
    }else if(carry!==0)fail(path);
  }
  function futuresPnlRawValid(v){
    return object(v)&&typeof v.baselinePnl==="number"&&Math.abs(v.baselinePnl)<=Number.MAX_SAFE_INTEGER&&
      Array.isArray(v.lots)&&v.lots.length<=250&&v.lots.every(l=>object(l)&&
        (l.month===null||futuresPnlContract(l.month))&&Number.isInteger(l.contracts)&&l.contracts>=1&&
        l.contracts<=10000&&futuresPnlPrice(l.price));
  }
  function futuresPnlFields(f){
    const path="futures.monthPnlStarts",starts=f.monthPnlStarts,c=f.monthPnlCheck;
    if(starts!==undefined){
      record(starts,path);
      if(Object.keys(starts).length>3)fail(path);
      for(const [month,start] of Object.entries(starts)){
        if(!futuresPnlMonth(month)||!object(start)||typeof start.at!=="string"||
           !Number.isFinite(Date.parse(start.at))||new Date(Date.parse(start.at)).toISOString()!==start.at||
           new Date(Date.parse(start.at)+9*36e5).toISOString().slice(0,7)!==month||
           !futuresPnlRawValid(start.raw)||!(start.confirmed===undefined||start.confirmed===true)||
           !(start.disputed===undefined||start.disputed===true&&start.confirmed===undefined))fail(path);
        if(start.settlements!==undefined){
          record(start.settlements,path);
          const contracts=new Set(start.raw.lots.map(l=>l.month));
          if(Object.keys(start.settlements).length>250||Object.entries(start.settlements).some(([m,v])=>
            !futuresPnlContract(m)||!contracts.has(m)||!futuresPnlPrice(v)))fail(path);
        }
      }
    }
    if(c!==undefined&&(!object(c)||!futuresPnlMonth(c.month)||!futuresPnlRawValid(c.raw)||
       c.blocked!==undefined&&c.blocked!==true))fail("futures.monthPnlCheck");
  }
  function futuresPnlFieldsValid(f){try{futuresPnlFields(f);return true;}catch{return false;}}
  function planner(data){
    record(data,"플래너");tree(data);
    splitLog(data.splitLog);
    if(!Array.isArray(data.plans))fail("plans");record(data.futures,"futures");
    records(data.plans,"plans",(p,path)=>{
      strings(p,["id","ticker","title","cardName","currency","startLabel","endLabel","note","sellTargetId"],path);
      // UI의 최대 250회와 기존 1회 기록을 함께 허용한다. 누락된 옛 필드는 그대로 둔다.
      if(p.stages!==undefined&&(p.stages===null||p.stages===""))fail(`${path}.stages`);
      numbers(p,["stages"],path,1,250,true);
      numbers(p,["startPrice","endPrice","valueKrw","valueBase","basisPrice","fx"],path);
      numbers(p,["salePct"],path,1,100,true);numbers(p,["endPct"],path,0,100);flags(p,["startAuto"],path);
      list(p.checked,`${path}.checked`,(v,k)=>{if(v!==null&&typeof v!=="boolean")fail(k);});
      records(p.holdings,`${path}.holdings`,(h,k)=>{strings(h,["name"],k);numbers(h,["shares"],k);});
      recordMap(p.fills,`${path}.fills`,trade);child(p,"auto",path);child(p,"notify",path,notify);child(p,"fullSell",path,(v,k)=>{numbers(v,["price"],k,0);strings(v,["condition"],k);}); // 이전 전액매도 기준가 입력(현재 화면에서 쓰지 않음) 기록 호환
      list(p.sellPriority,`${path}.sellPriority`,(v,k)=>{if(typeof v!=="string")fail(k);});
    });
    const f=data.futures;child(f,"notify","futures",notify);futureBuyArchive(f);futuresPnlFields(f);futuresWindowFields(f);
    if(f.marginRateRecord!==undefined&&!futureMarginRateValid(f.marginRateRecord))fail("futures.marginRateRecord");
    numbers(f,["targetPrice","baselinePnl","targetProfit","lossPrice","rollSpread"],"futures");strings(f,["note","targetLine"],"futures");
    records(f.positions,"futures.positions",(v,p)=>{trade(v,p);numbers(v,["contracts"],p,0);if(!absent(v.month)&&!["string","number"].includes(typeof v.month))fail(`${p}.month`);});
    records(f.levels,"futures.levels",(v,p)=>{trade(v,p);strings(v,["unit","label","name"],p);numbers(v,["days"],p,0,400,true);numbers(v,["contracts"],p,0,10000);records(v.tranches,`${p}.tranches`,trade);});
    records(f.rolls,"futures.rolls");child(f,"buyPlan","futures",(v,p)=>{numbers(v,["endPrice","manualEndPrice"],p);numbers(v,["contracts"],p,1,100,true);strings(v,["startLine","endLine"],p);list(v.units,`${p}.units`,(x,k)=>{if(typeof x!=="string")fail(k);});});
    child(f,"rebuy","futures",rebuy);child(data,"actions","플래너",(v,p)=>{records(v.buys,`${p}.buys`,trade);records(v.adobeSales,`${p}.adobeSales`,trade);});
    child(data,"rebuy","플래너",(v,p)=>{if(absent(v.items))rebuy(v,p);else records(v.items,`${p}.items`,rebuy);});
    child(data,"alerts","플래너",(v,p)=>{
      records(v.rules,`${p}.rules`,(r,k)=>{strings(r,["id","ticker","unit"],k);numbers(r,["period"],k,1,400,true);numbers(r,["tolerancePct"],k,0,10);flags(r,["enabled"],k);});
      records(v.subscriptions,`${p}.subscriptions`,(s,k)=>{strings(s,["id"],k);child(s,"subscription",k,(x,q)=>{strings(x,["endpoint"],q);child(x,"keys",q,(keys,t)=>strings(keys,["auth","p256dh"],t));});});
      flags(v,["krOpenReminder"],p);
    });
    child(data,"alertHistory","플래너",(v,p)=>{
      records(v.items,`${p}.items`);list(v.deletedIds,`${p}.deletedIds`,(x,k)=>{if(typeof x!=="string")fail(k);});
      if(v.deletedAt!==undefined){
        const field=`${p}.deletedAt`;record(v.deletedAt,field);
        for(const [key,value] of Object.entries(v.deletedAt))if(key.length>128||typeof value!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)||!Number.isFinite(Date.parse(value)))fail(field);
      }
    });
    strings(data,["selectedPlan","selectedRebuy","tab"],"플래너");
    return data;
  }
  // 완료 시각과 계좌 묶음을 한 값으로 검증한다. 누락된 옛 완료 기록에는 아무 값도 채우지 않는다.
  function purchaseCompletion(value){
    if(!Array.isArray(value)||![2,3].includes(value.length))return false;
    const [at,rows,units]=value, seen=new Set(), positive=(n,zero=false)=>typeof n==="number"&&Number.isFinite(n)&&n<=Number.MAX_SAFE_INTEGER&&(zero?n>=0:n>0);
    if(typeof at!=="string"||!/^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(at)||!Number.isFinite(Date.parse(at))||new Date(at).toISOString()!==at||
      !Array.isArray(rows)||!rows.length||rows.length>128)return false;
    if(value.length===3&&(!Array.isArray(units)||!units.length||units.length>200||units.some(x=>{
      if(typeof x!=="string"||!/^[A-Z0-9][A-Z0-9./-]{0,31}:(?!0000)\d{4}-\d\d-\d\d:[1-9]\d{0,3}:[1-9]\d{0,3}$/.test(x))return true;
      const [,day,from,to]=x.split(":");return +from>1000||+to>1000||from===to||
        !Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day;
    })))return false;
    return rows.every(row=>{
      if(!Array.isArray(row)||row.length!==5)return false;
      const [id,ticker,currency,qty,avg]=row;
      if(typeof id!=="string"||!id.trim()||id.length>128||seen.has(id)||typeof ticker!=="string"||!/^[A-Z0-9][A-Z0-9./-]{0,31}$/.test(ticker)||
        !["KRW","USD"].includes(currency)||qty!==null&&!positive(qty,true)||avg!==null&&!positive(avg)||qty===0&&avg!==null)return false;
      seen.add(id);return true;
    });
  }
  function assets(data){
    record(data,"자산");tree(data);
    child(data,"allocation","자산",(a,p)=>{
      numbers(a,["total","cashFx"],p);strings(a,["memo","savedAt"],p);
      for(const key of ["classes","cash"])records(a[key],`${p}.${key}`,(v,k)=>{strings(v,["id","name","region","currency"],k);numbers(v,["target","amount"],k);});
      records(a.groups,`${p}.groups`,(g,k)=>{
        strings(g,["id","name","classId"],k);numbers(g,["target"],k);
        records(g.sections,`${k}.sections`,(v,q)=>{strings(v,["name","classId"],q);numbers(v,["target"],q);});
        records(g.items,`${k}.items`,(v,q)=>{
          strings(v,["id","name","ticker","tradeTicker","section","note"],q);numbers(v,["target","amount","shares","base","tradePrice"],q);numbers(v,["averagePrice"],q,Number.MIN_VALUE);
          if(Object.hasOwn(v,"averageCurrency")&&v.averageCurrency!=="KRW")fail(`${q}.averageCurrency`);
          child(v,"buyPlan",q,(b,t)=>{
            const completion=(fill,f)=>{if(Object.hasOwn(fill,"completionSnapshot")&&!purchaseCompletion(fill.completionSnapshot))fail(`${f}.completionSnapshot`);};
            stages(b.stages,`${t}.stages`);records(b.stages,`${t}.stages`,completion);
            recordMap(b.buys,`${t}.buys`,(fill,f)=>{trade(fill,f);completion(fill,f);});
            child(b,"lines",t);child(b,"wait",t);child(b,"notify",t,notify);
            child(b,"avgDrop",t,(x,k)=>{
              if(Object.keys(x).length!==3||x.v!==1||typeof x.enabled!=="boolean"||
                typeof x.generation!=="string"||x.generation.length!==36||!/^[a-f0-9-]+$/.test(x.generation))fail(k);
            });
          });
        });
      });
      recordMap(a.trades,`${p}.trades`,(v,k)=>{
        records(v.items,`${k}.items`,(x,q)=>{trade(x,q);numbers(x,["exact"],q);flags(x,["avgFresh"],q);});
        if(Object.hasOwn(v,"splitBasis")){
          const q=`${k}.splitBasis`,basis=v.splitBasis;
          record(basis,q);
          numbers(basis,["qty"],q,Number.MIN_VALUE);
          const validIds=list=>Array.isArray(list)&&list.length<=200&&
            new Set(list).size===list.length&&
            list.every(id=>typeof id==="string"&&id.trim()&&id.length<=128);
          if(!(Number(basis.qty)>0)||!validIds(basis.planner)||
            Object.hasOwn(basis,"optional")&&(!validIds(basis.optional)||!basis.optional.length||
              basis.planner.length+basis.optional.length>200||
              basis.optional.some(id=>basis.planner.includes(id))))fail(q);
        }
      });
    });
    child(data,"ledger","자산",(v,p)=>records(v.years,`${p}.years`,(y,k)=>{
      numbers(y,["year"],k,1,9999,true);
      // 연간 선물 손익은 숫자, 메모는 문자열인지 검사하며 누락된 옛 필드는 그대로 둔다.
      numbers(y,["futures"],k);strings(y,["note"],k);
      // 옛 대출 계좌 표시 loan은 불리언인지 검사하고 계좌·잔액 인덱스를 보존한다.
      records(y.accounts,`${k}.accounts`,(a,q)=>{strings(a,["id","name"],q);flags(a,["loan"],q);});
      records(y.months,`${k}.months`,(m,q)=>{
        numbers(m,["m"],q,1,12,true);numbers(m,["pnl","total","futures"],q);
        // 계좌별 잔액은 배열과 숫자 형식만 검사하며 옛 숫자 문자열·null·빈칸을 보존한다.
        list(m.balances,`${q}.balances`);if(Array.isArray(m.balances))numbers(m.balances,Object.keys(m.balances),`${q}.balances`);
        // 손익 상세의 증권사·구분·통화·환율 기준·일자는 문자열, 손익·원화 환산액·환율은 숫자인지 검사한다.
        records(m.pnlEntries,`${q}.pnlEntries`,(e,t)=>{strings(e,["broker","label","currency","fxBasis","fxAt"],t);numbers(e,["amount","krw","fx"],t);});
        // RP 배열(계좌 인덱스): rp 원화 환산액·rpUsd 달러는 0 이상, rpFx 원/달러 환율은 양수. 빈칸은 null.
        for(const [key,ok] of [["rp",x=>x>=0],["rpUsd",x=>x>=0],["rpFx",x=>x>0]])if(m[key]!==undefined){
          if(!Array.isArray(m[key]))fail(`${q}.${key}`);
          for(const [i,x] of m[key].entries())if(x!==null&&(typeof x!=="number"||!Number.isFinite(x)||!ok(x)))fail(`${q}.${key}[${i}]`);
        }
      });
    }));
    child(data,"savings","자산",(v,p)=>{
      numbers(v,["startYear"],p,1,9999,true);numbers(v,["startAge"],p,0,200);
      records(v.actual,`${p}.actual`,(r,q)=>{strings(r,["ym","note"],q);numbers(r,["total"],q);});
      records(v.scenarios,`${p}.scenarios`,(s,k)=>{
        strings(s,["id","name"],k);numbers(s,["salary","giving","spending","growth","returnRate"],k);
        numbers(s,["spendingYear"],k,1,9999,true);numbers(s,["endAge"],k,0,200);
        records(s.stages,`${k}.stages`,(r,q)=>{numbers(r,["age"],q,0,200);numbers(r,["salary","giving","spending","growth","returnRate"],q);});
      });
    });
    child(data,"installments","자산",(v,p)=>{
      // 할부 공통 금액·수익률·기간·첫 납부는 숫자, 결제 연월·저장 시각은 문자열인지 검사한다.
      numbers(v,["price","returnRate","netAssets","years","firstMonth"],p);strings(v,["startYm","savedAt"],p);
      // 결제 방식은 객체 맵이며 개월수·옛 비용·할인율·한도는 숫자, 할인 적용은 불리언인지 검사한다.
      recordMap(v.methods,`${p}.methods`,(m,q)=>{numbers(m,["months","fee","discountRate","discountCap"],q);flags(m,["discountEnabled"],q);});
    });
    return data;
  }
  return {planner,assets,purchaseCompletion,futureMarginRateValid,futuresWindowAmount,futuresWindowMonth,futuresWindowDay,futuresWindowIndex,futuresWindowEvidenceLimit,futuresPnlMonth,futuresPnlContract,futuresPnlPrice,futuresPnlRawValid,futuresPnlFieldsValid};
})();
// 백업·복구 파일 이름 날짜(Asia/Seoul 기준 YYYY-MM-DD, 해석할 수 없는 시각은 빈 문자열).
function backupFileDay(at){
  const t=typeof at==="number"?at:typeof at==="string"&&at.trim()?Date.parse(at):Object.prototype.toString.call(at)==="[object Date]"?at.getTime():NaN,d=new Date(t);
  return Number.isFinite(d.getTime())?new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(d):"";
}
