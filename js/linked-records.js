// 저장소에서 체결 원본과 계좌 반영 키를 같은 선택으로 처리한다.
const linkedRecords=(()=>{
  const trades=pair=>pair?.assets?.allocation?.trades||{};
  const keys=(...pairs)=>[...new Set(pairs.flatMap(pair=>Object.keys(trades(pair))))].filter(plannerTradeKey);
  function sale(plan,index){return [!!plan.checked?.[index],plan.fills?.[index]??null];}
  function cut(item,index){return item.cuts?.[index]??null;}
  function buy(stage,index){
    return stage.done&&index===0?[stage.shares,stage.execPrice,stage.partial,stage.plannedShares]:stage.buys?.[index]??null;
  }
  function owners(planner,kind){
    if(kind==="sell")return planner?.plans||[];
    const rebuy=planner?.rebuy;
    return Array.isArray(rebuy?.items)?rebuy.items:rebuy?[rebuy]:[];
  }
  function target(planner,key){
    const [kind,...parts]=key.split(":"),slot=parts.pop(),index=Number(slot),ref=parts.join(":");
    if(!ref||!/^\d+$/.test(slot)||!Number.isSafeInteger(index))return null;
    const found=owners(planner,kind).filter(item=>typeof item.id==="string"&&item.id&&
      (kind==="rebuy"?ref.startsWith(item.id+":"):ref===item.id));
    // 끝의 회차 앞에는 가져온 ID나 단계 이름에 있는 콜론도 들어갈 수 있다.
    if(new Set(found.map(item=>item.id)).size!==found.length)throw Error("같은 ID의 체결 기록이 있어 계좌 반영을 동기화하지 않았습니다.");
    if(kind!=="rebuy"){
      const item=found[0];
      return item?{item,index,kind,ticker:item.ticker,value:kind==="sell"?sale(item,index):cut(item,index)}:null;
    }
    const matches=found.flatMap(item=>(item.stages||[]).filter(stage=>item.id+":"+stage.name===ref)
      .map(stage=>({item:stage,index,kind,ticker:item.ticker,value:buy(stage,index)})));
    if(matches.length>1)throw Error("재매수 체결 단계를 하나로 확인할 수 없어 계좌 반영을 동기화하지 않았습니다.");
    return matches[0]??null;
  }
  function slot(array,index,value){
    const next=[...(array||[])];next[index]=value;
    while(next.length&&next.at(-1)==null)next.pop();
    return next;
  }
  function apply(target,source){
    if(!target)return;
    const {item,index,kind}=target,value=source?.value;
    if(kind==="sell"){
      (item.checked??=[])[index]=value?.[0]||false;
      if(value?.[1])(item.fills??={})[index]=value[1];
      else if(item.fills){delete item.fills[index];if(!Object.keys(item.fills).length)delete item.fills;}
    }else if(kind==="cut")item.cuts=slot(item.cuts,index,value??null);
    else if(source?.item.done||item.done&&index===0){
      for(const field of ["done","shares","execPrice","partial","plannedShares"]){
        if(source?.item[field]!==undefined)item[field]=source.item[field];else delete item[field];
      }
      const buys=slot(item.buys,index,source?.item.buys?.[index]??null);
      if(buys.length)item.buys=buys;else delete item.buys;
    }else{
      const buys=slot(item.buys,index,value??null);
      if(buys.length)item.buys=buys;else delete item.buys;
    }
  }
  function executionAmounts(original){
    const {kind,value}=original;
    if(kind==="sell"){
      const fill=value[1];
      // 통합·추종 ETF 매도에서 바깥 qty·value는 기준 ETF로 환산한 표시값이다.
      return fill?.execution?{qty:fill.execution.qty}:fill;
    }
    return {qty:Array.isArray(value)?value[0]:value?.shares};
  }
  const round=(n,digits)=>Number(n.toFixed(digits));
  const sameSequence=(a,b)=>a.length===b.length&&a.every((s,i)=>s.from===b[i].from&&s.to===b[i].to);
  function invertInterval(value,steps,eps){
    let lo=value,hi=value;
    for(const {from,to} of [...steps].reverse()){
      lo=Math.max(0,(lo-eps)*from/to);
      hi=(hi+eps)*from/to;
    }
    return [lo,hi];
  }
  function scaleInterval(value,backSteps,forwardSteps,eps){
    let [lo,hi]=invertInterval(value,backSteps,eps);
    for(const {from,to} of forwardSteps){
      lo=Math.max(0,lo*to/from-eps);
      hi=hi*to/from+eps;
    }
    return [lo,hi];
  }
  function forwardValue(start,steps,digits){
    let v=start;
    for(const {from,to} of steps)v=round(v*(to/from),digits);
    return v;
  }
  // 단조 판정 test가 0에서 거짓일 때 [마지막 거짓, 첫 참]을 double 이분 탐색으로 찾는다. a·b는 경계 근사값이다.
  // 중간값이 양끝과 같아지면 멈추므로 값의 크기(안전한 정수 범위 밖, 무한대)와 관계없이 끝난다.
  function crossing(test,a,b){
    if(test(0))return [-Infinity,0];
    let l=test(a/2)?0:a/2,r=Math.min(b*2+1,Number.MAX_VALUE);
    if(!test(r))r=Number.MAX_VALUE;
    if(!test(r))return [r,Infinity];
    for(;;){
      const m=l+(r-l)/2;
      if(!(m>l&&m<r))return [l,r];
      if(test(m))r=m;else l=m;
    }
  }
  // forwardValue(x,steps,digits)===value인 원본 x의 구간. 단계 f(x)=round(x·to/from,digits).
  // 뒤에서부터 각 단계의 입력 구간을 forwardValue와 같은 round로 판정해 정확히 구한다(…5 동점, 큰 값의 곱셈 오차 포함).
  // 근사 [(L−h)/r,(U+h)/r](h=0.5·10^-digits)는 탐색 시작점으로만 쓴다. 중간 단계 입력은 앞 단계 반올림 결과라
  // digits자리 격자로 좁히고, 첫 단계 입력(원본)은 가져온 기록 호환을 위해 자릿수를 가정하지 않는 실수(double) 구간으로 둔다.
  // 격자 번호를 정수로 세지 않아 안전한 정수 범위를 넘는 값에서도 멈추지 않는다. 결과가 없으면 null.
  function preimage(value,steps,digits){
    const h=0.5*10**-digits;
    let lo=value,hi=value;
    for(let i=steps.length-1;i>=0;i--){
      const r=steps[i].to/steps[i].from,a=Math.max(0,(lo-h)/r),b=(hi+h)/r;
      const input=i===0?x=>x:x=>round(x,digits),f=x=>round(input(x)*r,digits);
      const first=crossing(x=>f(x)>=lo,a,b)[1],last=crossing(x=>f(x)>hi,a,b)[0];
      if(!(first<=last))return null;
      lo=input(first);hi=input(last);
      if(!(lo<=hi))return null;
    }
    return [lo,hi];
  }
  // 공통·역순 분할의 단계별 반올림 오차를 보존하되, 실제 동일 원본값에서 양쪽 결과로 도달하는지 정확히 검증한다.
  function witnessMatch(pVal,aVal,pSteps,aSteps,digits){
    if(!aSteps.length)return forwardValue(aVal,pSteps,digits)===pVal;
    if(!pSteps.length)return forwardValue(pVal,aSteps,digits)===aVal;
    const p=preimage(pVal,pSteps,digits),a=preimage(aVal,aSteps,digits);
    if(!p||!a)return false;
    const lo=Math.max(p[0],a[0]),hi=Math.min(p[1],a[1]);
    if(lo>hi+Number.EPSILON*8*Math.max(1,hi))return false;
    const mid=(lo+hi)/2;
    // 구간 계산은 후보를 좁히는 데만 쓰고, 허용은 후보가 양쪽 결과에 정확히 도달할 때만 한다.
    return [mid,lo,hi,round(mid,digits)].some(c=>c>=0&&forwardValue(c,pSteps,digits)===pVal&&forwardValue(c,aSteps,digits)===aVal);
  }
  function tradePrices(original,record){
    const execution=original.kind==="sell"?original.value[1]?.execution:null;
    const sourcePrice=original.kind==="sell"
      ?plus(execution?execution.price:original.value[1]?.price)
      :plus(Array.isArray(original.value)?original.value[1]:original.value?.price);
    return [sourcePrice,plus(record.price)];
  }
  function buildSplitChoices(splits,key,locks){
    const fixed=new Map(),vars=[],unpaired=[];
    const entries=splits.map((split,index)=>{
      const pScoped=Array.isArray(split.plannerTrades),aScoped=Array.isArray(split.assetsTrades);
      if(pScoped&&aScoped){
        fixed.set(index,[!!split.planner&&split.plannerTrades.includes(key),!!split.assets&&split.assetsTrades.includes(key)]);
        return {split,index,kind:"fixed"};
      }
      if(locks?.has(split.id)){
        fixed.set(index,locks.get(split.id));
        return {split,index,kind:"fixed"};
      }
      if(!pScoped&&!aScoped&&split.planner&&split.assets){
        vars.push({members:[[index,true,true]]});
        return {split,index,kind:"both"};
      }
      if(!pScoped&&!aScoped&&!!split.planner!==!!split.assets){
        const code=linkTicker(split.ticker),opp=unpaired.findIndex(u=>u.code===code&&u.from===split.from&&u.to===split.to&&u.planner!==!!split.planner);
        if(opp>=0){
          const other=unpaired.splice(opp,1)[0];
          vars.push({members:[[other.index,other.planner,!other.planner],[index,!!split.planner,!split.planner]]});
        }else unpaired.push({index,code,from:split.from,to:split.to,planner:!!split.planner});
        return {split,index,kind:"one"};
      }
      const pOpts=pScoped?[!!split.planner&&split.plannerTrades.includes(key)]:split.planner?[true,false]:[false];
      const aOpts=aScoped?[!!split.assets&&split.assetsTrades.includes(key)]:split.assets?[true,false]:[false];
      if(pOpts.length===1&&aOpts.length===1)fixed.set(index,[pOpts[0],aOpts[0]]);
      else vars.push({mixed:true,index,opts:pOpts.flatMap(p=>aOpts.map(a=>[p,a]))});
      return {split,index,kind:"mixed"};
    });
    for(const u of unpaired)vars.push({members:[[u.index,u.planner,!u.planner]]});
    return {entries,fixed,vars};
  }
  function enumerateAssignments(splits,key,locks,check){
    const {fixed,vars}=buildSplitChoices(splits,key,locks);
    const buildState=chosen=>{
      const state=splits.map((_,i)=>fixed.get(i)||[false,false]);
      for(let i=0;i<vars.length;i++){
        const v=vars[i],pick=chosen[i];
        if(v.mixed)state[v.index]=pick;
        else if(pick)for(const [idx,pOn,aOn] of v.members)state[idx]=[pOn,aOn];
      }
      return state;
    };
    const matches=[];
    const test=chosen=>{
      const state=buildState(chosen),pSeq=[],aSeq=[];
      for(let i=0;i<splits.length;i++){
        if(state[i][0])pSeq.push(splits[i]);
        if(state[i][1])aSeq.push(splits[i]);
      }
      if(check(pSeq,aSeq))matches.push(state);
    };
    if(!vars.length){test([]);return matches;}
    if(vars.length<=12){
      const cur=new Array(vars.length);
      const walk=i=>{
        if(i===vars.length){test(cur);return;}
        const opts=vars[i].mixed?vars[i].opts:[true,false];
        for(const o of opts){cur[i]=o;walk(i+1);}
      };
      walk(0);
      return matches;
    }
    const allOn=vars.map(v=>v.mixed?v.opts[0]:true);
    test(allOn);
    for(let i=0;i<vars.length;i++){
      const alt=allOn.slice();
      alt[i]=vars[i].mixed?vars[i].opts.at(-1):false;
      test(alt);
    }
    return matches;
  }
  function evaluateSplitPair(pair,original,record,qty,applied,pSeq,aSeq,allowEqual=false){
    const execution=original.kind==="sell"?original.value[1]?.execution:null;
    const tickerOf=row=>linkTicker(row.ticker||assetTradeTicker(allocItemById(pair.assets?.allocation,row.targetId)));
    if(!execution?.group){
      const [sourcePrice,appliedPrice]=tradePrices(original,record);
      if(sameSequence(pSeq,aSeq)){
        return allowEqual&&qty===applied&&(sourcePrice===null||appliedPrice===null||sourcePrice===appliedPrice);
      }
      if(!witnessMatch(qty,applied,pSeq,aSeq,6))return false;
      if(sourcePrice===null||appliedPrice===null)return true;
      const inv=s=>({from:s.to,to:s.from});
      return witnessMatch(sourcePrice,appliedPrice,pSeq.map(inv),aSeq.map(inv),4);
    }
    const rows=(execution.rows||[]).map(row=>({code:tickerOf(row),qty:plus(row.qty)})).filter(row=>row.qty!==null);
    if(!rows.length)return false;
    const diff=rows.some(({code})=>!sameSequence(pSeq.filter(s=>linkTicker(s.ticker)===code),aSeq.filter(s=>linkTicker(s.ticker)===code)));
    if(!diff)return allowEqual&&qty===applied;
    let lo=qty-rows.reduce((sum,row)=>sum+row.qty,0),hi=lo;
    for(const {code,qty:rowQty} of rows){
      const pRow=pSeq.filter(s=>linkTicker(s.ticker)===code);
      const aRow=aSeq.filter(s=>linkTicker(s.ticker)===code);
      const [rLo,rHi]=scaleInterval(rowQty,pRow,aRow,0.0000005);
      lo+=rLo;hi+=rHi;
    }
    return applied>=lo-1e-8&&applied<=hi+1e-8;
  }
  function relevantSplits(pair,original,record){
    const execution=original.kind==="sell"?original.value[1]?.execution:null;
    const at=Date.parse(record.at);
    const tickerOf=row=>linkTicker(row.ticker||assetTradeTicker(allocItemById(pair.assets?.allocation,row.targetId)));
    const tickers=execution?.group
      ?new Set((execution.rows||[]).filter(r=>plus(r.qty)!==null).map(tickerOf).filter(Boolean))
      :new Set([execution?tickerOf(execution):linkTicker(original.ticker)].filter(Boolean));
    return (pair.planner?.splitLog||[]).filter(split=>split&&!split.dismissed&&!(Date.parse(split.appliedAt)<at)&&tickers.has(linkTicker(split.ticker)));
  }
  // 옛 splitLog(plannerTrades·assetsTrades 없음)는 동기화 기준(base)·원격(remote)의 실제 체결 상태와 대조해
  // 이미 적용·제외가 확정된 이력을 고정하고, 같은 이력에서 더 적은 분할로 되돌아가는 구형 탭 혼입을 막는다.
  function inferLegacyEvidence(context,key,recordAt,targetSplits){
    const locks=new Map();
    let remoteSameSplits=null;
    const hasLegacy=targetSplits.some(s=>!Array.isArray(s.plannerTrades)||!Array.isArray(s.assetsTrades));
    if(!hasLegacy||!context)return {locks,remoteSameSplits};
    const targetIds=targetSplits.map(s=>s.id);
    for(const [name,snap] of [["base",context.base],["remote",context.remote]]){
      if(!snap?.planner||!snap?.assets)continue;
      const sRec=trades(snap)[key],sOrig=sRec&&target(snap.planner,key);
      if(!sOrig||sRec.at!==recordAt)continue;
      const sAmt=executionAmounts(sOrig),sQty=plus(sAmt?.qty),sApplied=plus(sRec.qty);
      if(sQty===null||sApplied===null)continue;
      const sSplits=relevantSplits(snap,sOrig,sRec);
      if(!sSplits.length)continue;
      const matches=enumerateAssignments(sSplits,key,locks,(pSeq,aSeq)=>evaluateSplitPair(snap,sOrig,sRec,sQty,sApplied,pSeq,aSeq,true));
      if(!matches.length)continue;
      for(let i=0;i<sSplits.length;i++){
        const first=matches[0][i];
        if(matches.every(m=>m[i][0]===first[0]&&m[i][1]===first[1]))locks.set(sSplits[i].id,first);
      }
      if(name==="remote"&&sSplits.length===targetIds.length&&sSplits.every((s,i)=>s.id===targetIds[i])){
        remoteSameSplits=matches;
      }
    }
    return {locks,remoteSameSplits};
  }
  function splitExplainsQuantity(pair,key,original,record,qty,applied,context){
    const splits=relevantSplits(pair,original,record);
    if(!splits.length)return false;
    const {locks,remoteSameSplits}=inferLegacyEvidence(context,key,record.at,splits);
    const matches=enumerateAssignments(splits,key,locks,(pSeq,aSeq)=>evaluateSplitPair(pair,original,record,qty,applied,pSeq,aSeq,false));
    if(!matches.length)return false;
    if(remoteSameSplits){
      const same=m=>remoteSameSplits.some(r=>r.length===m.length&&r.every((x,i)=>x[0]===m[i][0]&&x[1]===m[i][1]));
      return matches.some(same);
    }
    return true;
  }
  // 취소 후 잔존 반영과 구형 탭 경쟁의 서로 다른 체결을 게시 전에 감지한다.
  function assertPaired(pair,context){
    for(const key of keys(pair)){
      const record=trades(pair)[key], original=record&&target(pair.planner,key);
      if(!original)continue;
      if(original.kind==="sell"?!original.value.some(Boolean):original.value===null){
        throw Error("취소된 체결의 계좌 반영이 남아 동기화를 보류했습니다. 이전 화면을 닫고 체결과 자산 기록을 확인해 주세요.");
      }
      // 반영의 체결 입력값만 비교한다. 계좌의 items 증감은 환산·반올림·보유량 한도로 달라질 수 있다.
      const amounts=executionAmounts(original), qty=plus(amounts?.qty), applied=plus(record.qty);
      const value=plus(amounts?.value), appliedValue=plus(record.value);
      if(value!==null&&appliedValue!==null&&value!==appliedValue||
        qty!==null&&applied!==null&&qty!==applied&&!splitExplainsQuantity(pair,key,original,record,qty,applied,context)){
        throw Error("체결과 계좌 반영에 기록한 수량 또는 금액이 달라 동기화를 보류했습니다. 이전 화면을 닫고 체결과 자산 기록을 확인해 주세요.");
      }
    }
  }
  function overlap(local,remote,base){
    const units=keys(local,remote,base).map(key=>{
      const [l,r,b]=[local,remote,base].map(pair=>{
        const original=target(pair?.planner,key),record=trades(pair)[key];
        return {original,record,value:[original?.ticker??null,original?.value??null,record??null]};
      });
      const same=recordsSync.same, conflict=!same(l.value,r.value)&&!same(l.value,b.value)&&!same(r.value,b.value);
      return {key,l,r,b,conflict};
    });
    return {changed:units.some(({l,r})=>!recordsSync.same(l.value,r.value)),
      conflicts:units.filter(unit=>unit.conflict).map(({key})=>[key.startsWith("sell:")?"plans":"rebuy",key]),
      select(planner,side){
        const choices=new Map();
        for(const {key,l,r,b,conflict} of units){
          if(recordsSync.same(l.value,r.value)&&recordsSync.same(l.value,b.value))continue;
          const selected=conflict?(side==="local"?l:r):recordsSync.same(l.value,b.value)?r:l;
          const dest=target(planner,key);
          if(selected.record&&(!selected.original||!dest||selected.original.ticker!==dest.ticker))throw Error("체결 원본과 계좌 반영을 함께 선택할 수 없어 동기화를 보류했습니다.");
          apply(dest,selected.original);choices.set(key,selected.record);
        }
        return choices;
      }};
  }
  return {overlap,assertPaired};
})();
