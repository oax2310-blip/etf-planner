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
  // 13개는 선택지가 두 개씩인 경우만 전수 확인한다. 기존 혼합 선택의 제한과 비트 마스크는 유지한다.
  const exhaustiveSplitChoices=vars=>vars.length<=12||vars.length===13&&vars.every(v=>!v.mixed||v.opts.length===2);
  function splitPaths(){
    const empty={next:null,previous:new Map()};
    function prepend(next,{from,to},optional=false){
      const key=(optional?"?":"")+from+":"+to;
      if(!next.previous.has(key))next.previous.set(key,{from,to,next,optional,previous:new Map()});
      return next.previous.get(key);
    }
    return {empty,prepend,quantity:new Map(),price:new Map()};
  }
  const splitRatio=({from,to},digits)=>digits===6?to/from:from/to;
  function forwardValue(start,path,digits){
    let v=start;
    for(let step=path;step.next;step=step.next){
      v=round(v*splitRatio(step,digits),digits);
    }
    return v;
  }
  // 근사점 양옆에서 실제 단조 판정을 확인하고, 경계가 밖이면 탐색 구간을 넓힌다.
  // 중간값이 양끝과 같아지면 멈추므로 안전한 정수 범위 밖에서도 끝난다.
  function crossing(test,near){
    const pad=near*Number.EPSILON*4+Number.MIN_VALUE;
    let l=Math.max(0,near-pad),r=Math.min(Number.MAX_VALUE,near+pad);
    if(!(l<r)){l=0;r=Number.MAX_VALUE;}
    if(test(l)){
      l/=2;
      if(test(l)){
        if(l===0||test(0))return [-Infinity,0];
        l=0;
      }
    }
    if(!test(r)){
      r=Math.min(Number.MAX_VALUE,r*2+1);
      if(!test(r)){
        if(r===Number.MAX_VALUE||!test(Number.MAX_VALUE))return [Number.MAX_VALUE,Infinity];
        r=Number.MAX_VALUE;
      }
    }
    for(;;){
      const m=l+(r-l)/2;
      if(!(m>l&&m<r))return [l,r];
      if(test(m))r=m;else l=m;
    }
  }
  // 같은 끝부분의 역상을 재사용한다. 중간 구간에는 double을 모두 두어도,
  // 바로 앞 단계의 실제 반올림 결과만 이 구간에 들어갈 수 있다.
  function preimage(value,path,digits,cache){
    if(!path.next)return [value,value];
    if(cache.has(path))return cache.get(path);
    const bounds=preimage(value,path.next,digits,cache);
    const applied=bounds&&invertStep(bounds,path,digits);
    // 선택 이력은 적용·제외 역상의 합집합을 감싼다.
    const result=path.optional?(applied?[Math.min(bounds[0],applied[0]),Math.max(bounds[1],applied[1])]:bounds):applied;
    cache.set(path,result);
    return result;
  }
  function invertStep([lo,hi],step,digits){
    const r=splitRatio(step,digits),h=0.5*10**-digits;
    const f=x=>round(x*r,digits);
    const low=round(lo,digits);
    const first=crossing(x=>f(x)>=lo,Math.max(0,(low+(low<lo?h:-h))/r))[1];
    if(first>Number.MAX_VALUE||f(first)>hi)return null;
    const high=round(hi,digits);
    const last=crossing(x=>f(x)>hi,Math.max(0,(high+(high<=hi?h:-h))/r))[0];
    return [first,last];
  }
  function pathBounds(value,path,digits,cache){
    if(!cache.has(value))cache.set(value,new Map());
    return preimage(value,path,digits,cache.get(value));
  }
  function witnessMatch(pVal,aVal,pPath,aPath,digits,cache){
    if(!aPath.next)return forwardValue(aVal,pPath,digits)===pVal;
    if(!pPath.next)return forwardValue(pVal,aPath,digits)===aVal;
    const p=pathBounds(pVal,pPath,digits,cache);
    if(!p)return false;
    const a=pathBounds(aVal,aPath,digits,cache);
    if(!a)return false;
    const lo=Math.max(p[0],a[0]),hi=Math.min(p[1],a[1]);
    if(lo>hi)return false;
    const mid=lo+(hi-lo)/2;
    // 허용은 후보가 양쪽 결과에 정확히 도달할 때만 한다.
    return [mid,lo,hi,round(mid,digits)].some(c=>c>=0&&forwardValue(c,pPath,digits)===pVal&&forwardValue(c,aPath,digits)===aVal);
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
    splits.forEach((split,index)=>{
      const pScoped=Array.isArray(split.plannerTrades),aScoped=Array.isArray(split.assetsTrades);
      if(pScoped&&aScoped){
        fixed.set(index,[!!split.planner&&split.plannerTrades.includes(key),!!split.assets&&split.assetsTrades.includes(key)]);
        return;
      }
      if(locks?.has(split.id)){
        fixed.set(index,locks.get(split.id));
        return;
      }
      if(!pScoped&&!aScoped&&split.planner&&split.assets){
        vars.push({members:[[index,true,true]]});
        return;
      }
      if(!pScoped&&!aScoped&&!!split.planner!==!!split.assets){
        const code=linkTicker(split.ticker),opp=unpaired.findIndex(u=>u.code===code&&u.from===split.from&&u.to===split.to&&u.planner!==!!split.planner);
        if(opp>=0){
          const other=unpaired.splice(opp,1)[0];
          vars.push({members:[[other.index,other.planner,!other.planner],[index,!!split.planner,!split.planner]]});
        }else unpaired.push({index,code,from:split.from,to:split.to,planner:!!split.planner});
        return;
      }
      const pOpts=pScoped?[!!split.planner&&split.plannerTrades.includes(key)]:split.planner?[true,false]:[false];
      const aOpts=aScoped?[!!split.assets&&split.assetsTrades.includes(key)]:split.assets?[true,false]:[false];
      if(pOpts.length===1&&aOpts.length===1)fixed.set(index,[pOpts[0],aOpts[0]]);
      else vars.push({mixed:true,index,opts:pOpts.flatMap(p=>aOpts.map(a=>[p,a]))});
    });
    for(const u of unpaired)vars.push({members:[[u.index,u.planner,!u.planner]]});
    return {fixed,vars};
  }
  // 고정 이력 구간은 붙일 끝부분이 같으면 한 번만 계산한다.
  function buildSplitPath(splits,fixed,side,{empty,prepend},start=0,end=splits.length){
    const parts=[];
    let run=[];
    const flush=()=>{
      if(!run.length)return;
      const steps=run,cache=new Map();
      parts.push(path=>{
        if(!cache.has(path))cache.set(path,steps.reduce((next,step)=>prepend(next,step),path));
        return cache.get(path);
      });
      run=[];
    };
    for(let i=end-1;i>=start;i--){
      if(fixed.has(i)){
        if(fixed.get(i)[side])run.push(splits[i]);
      }else{
        flush();
        const split=splits[i];
        parts.push((path,state)=>state[i][side]?prepend(path,split):path);
      }
    }
    flush();
    return state=>parts.reduce((path,part)=>part(path,state),empty);
  }
  function enumerateAssignments(splits,{fixed,vars},paths,check,accept,possible){
    const state=splits.map((_,i)=>fixed.get(i)||[false,false]);
    const sequence=side=>paths?buildSplitPath(splits,fixed,side,paths):state=>splits.filter((_,i)=>state[i][side]);
    const plannerPath=sequence(0),assetsPath=sequence(1);
    const setChoice=(v,pick)=>{
      if(v.mixed)state[v.index]=pick;
      else{
        for(const [i,pOn,aOn] of v.members)state[i]=[pick&&pOn,pick&&aOn];
      }
    };
    const test=selection=>(!possible||possible(state,selection))&&check(plannerPath(state),assetsPath(state))&&accept(state);
    if(exhaustiveSplitChoices(vars)){
      const walk=(i,selection)=>{
        if(i===vars.length)return test(selection);
        const v=vars[i],opts=v.mixed?v.opts:[true,false];
        for(let j=0;j<opts.length;j++){
          setChoice(v,opts[j]);
          if(walk(i+1,selection|(j<<(2*i))))return true;
        }
        return false;
      };
      return walk(0,0);
    }
    for(const v of vars)setChoice(v,v.mixed?v.opts[0]:true);
    if(test())return true;
    for(const v of vars){
      setChoice(v,v.mixed?v.opts.at(-1):false);
      if(test())return true;
      setChoice(v,v.mixed?v.opts[0]:true);
    }
    return false;
  }
  // 서로 묶인 선택도 상한·하한을 구할 때는 각각 허용한다.
  function possiblePath(splits,{fixed,vars},side,{empty,prepend}){
    const required=splits.map((_,i)=>!!fixed.get(i)?.[side]);
    const optional=new Set();
    for(const v of vars){
      if(v.mixed){
        if(v.opts.every(pick=>pick[side]))required[v.index]=true;
        else if(v.opts.some(pick=>pick[side]))optional.add(v.index);
      }else{
        for(const member of v.members)if(member[side+1])optional.add(member[0]);
      }
    }
    let path=empty;
    for(let i=splits.length-1;i>=0;i--){
      if(required[i]||optional.has(i))path=prepend(path,splits[i],optional.has(i));
    }
    return path;
  }
  const intersects=(a,b)=>a&&b&&a[0]<=b[1]&&b[0]<=a[1];
  // 각 선택에 두 비트를 쓰며, 양쪽 구간에 걸친 선택은 두 마스크에 모두 포함한다.
  // 고정 이력 길이와 각 구간의 선택 수를 기준으로 계산량이 가장 작은 분할점을 고른다.
  function searchCheckpoint(splits,vars){
    const ranges=vars.map(v=>v.mixed?[v.index,v.index]:[v.members[0][0],v.members.at(-1)[0]]);
    let best=null,cost=Infinity;
    for(let i=1;i<splits.length;i++){
      let before=0,after=0,nBefore=0,nAfter=0;
      for(const [j,[first,last]] of ranges.entries()){
        if(first<i){before|=3<<(2*j);nBefore++;}
        if(last>=i){after|=3<<(2*j);nAfter++;}
      }
      if(nBefore===vars.length||nAfter===vars.length)continue;
      const work=i*2**nBefore+2*(splits.length-i)*2**nAfter;
      if(work<cost){best={index:i,before,after};cost=work;}
    }
    return best;
  }
  function splitRangeCheck(splits,choices,paths,checkpoint,pVal,aVal,digits,cache){
    const p=pathBounds(pVal,possiblePath(splits,choices,0,paths),digits,cache);
    const a=pathBounds(aVal,possiblePath(splits,choices,1,paths),digits,cache);
    if(!intersects(p,a))return null;
    if(!checkpoint)return ()=>true;

    const {fixed}=choices,{index,before,after}=checkpoint;
    const inputs=[Math.max(p[0],a[0]),Math.min(p[1],a[1])];
    const start=[0,1].map(side=>buildSplitPath(splits,fixed,side,paths,0,index));
    const end=[0,1].map(side=>buildSplitPath(splits,fixed,side,paths,index));
    const outputs=[pVal,aVal],prefixBounds=new Map(),suffixBounds=new Map(),forward=new Map();
    const forwardBounds=path=>{
      if(!forward.has(path))forward.set(path,inputs.map(x=>forwardValue(x,path,digits)));
      return forward.get(path);
    };
    // 중간 지점에서 실제 반올림으로 전진한 범위와 뒤쪽의 역상이 겹쳐야 한다.
    // 겹친 후보만 전체 이력의 정확 도달 검증으로 넘긴다.
    return (state,selection)=>{
      const head=selection&before,tail=selection&after;
      if(!prefixBounds.has(head))prefixBounds.set(head,start.map(path=>forwardBounds(path(state))));
      if(!suffixBounds.has(tail))suffixBounds.set(tail,end.map((path,i)=>pathBounds(outputs[i],path(state),digits,cache)));
      const [pStart,aStart]=prefixBounds.get(head),[pEnd,aEnd]=suffixBounds.get(tail);
      return intersects(pStart,pEnd)&&intersects(aStart,aEnd);
    };
  }
  function searchSplitPair(pair,original,record,qty,applied,splits,key,locks,paths,allowEqual,accept){
    const execution=original.kind==="sell"?original.value[1]?.execution:null;
    const choices=buildSplitChoices(splits,key,locks);
    if(execution?.group){
      return enumerateAssignments(splits,choices,null,
        (pSeq,aSeq)=>evaluateSplitGroup(pair,execution,qty,applied,pSeq,aSeq,paths,allowEqual),accept);
    }
    const [sourcePrice,appliedPrice]=tradePrices(original,record);
    let possible;
    if(choices.vars.length&&qty!==applied){
      const checkpoint=exhaustiveSplitChoices(choices.vars)?searchCheckpoint(splits,choices.vars):null;
      const quantity=splitRangeCheck(splits,choices,paths,checkpoint,qty,applied,6,paths.quantity);
      if(!quantity)return false;
      possible=quantity;
      if(sourcePrice!==null&&appliedPrice!==null){
        const price=splitRangeCheck(splits,choices,paths,checkpoint,sourcePrice,appliedPrice,4,paths.price);
        if(!price)return false;
        possible=(state,selection)=>quantity(state,selection)&&price(state,selection);
      }
    }
    const matches=new Map();
    const check=(pPath,aPath)=>{
      if(pPath===aPath)return allowEqual&&qty===applied&&(sourcePrice===null||appliedPrice===null||sourcePrice===appliedPrice);
      if(!matches.has(pPath))matches.set(pPath,new Map());
      const byAssets=matches.get(pPath);
      if(!byAssets.has(aPath)){
        byAssets.set(aPath,witnessMatch(qty,applied,pPath,aPath,6,paths.quantity)&&
          (sourcePrice===null||appliedPrice===null||witnessMatch(sourcePrice,appliedPrice,pPath,aPath,4,paths.price)));
      }
      return byAssets.get(aPath);
    };
    return enumerateAssignments(splits,choices,paths,check,accept,possible);
  }
  function evaluateSplitGroup(pair,execution,qty,applied,pSeq,aSeq,paths,allowEqual){
    const tickerOf=row=>linkTicker(row.ticker||assetTradeTicker(allocItemById(pair.assets?.allocation,row.targetId)));
    const rows=(execution.rows||[]).map(row=>({code:tickerOf(row),qty:plus(row.qty)})).filter(row=>row.qty!==null);
    if(!rows.length)return false;
    const diff=rows.some(({code})=>!sameSequence(pSeq.filter(s=>linkTicker(s.ticker)===code),aSeq.filter(s=>linkTicker(s.ticker)===code)));
    if(!diff)return allowEqual&&qty===applied;
    let lo=qty-rows.reduce((sum,row)=>sum+row.qty,0),hi=lo;
    const path=steps=>steps.reduceRight((next,step)=>paths.prepend(next,step),paths.empty);
    for(const {code,qty:rowQty} of rows){
      const pRow=pSeq.filter(s=>linkTicker(s.ticker)===code);
      const aRow=aSeq.filter(s=>linkTicker(s.ticker)===code);
      if(sameSequence(pRow,aRow)){lo+=rowQty;hi+=rowQty;continue;}
      // 플래너 행에 도달하는 원본의 양끝에 자산 쪽 실제 반올림을 적용한다.
      const source=pathBounds(rowQty,path(pRow),6,paths.quantity);
      if(!source)return false;
      const [rLo,rHi]=source.map(value=>forwardValue(value,path(aRow),6));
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
  const assignmentKey=state=>state.map(([p,a])=>Number(p)+2*Number(a)).join("");
  function inferLegacyEvidence(context,key,recordAt,targetSplits,paths){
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
      const sameIds=name==="remote"&&sSplits.length===targetIds.length&&sSplits.every((s,i)=>s.id===targetIds[i]);
      const remoteMatches=sameIds?new Set():null;
      let common=null;
      searchSplitPair(snap,sOrig,sRec,sQty,sApplied,sSplits,key,locks,paths,true,state=>{
        if(remoteMatches)remoteMatches.add(assignmentKey(state));
        if(!common)common=state.slice();
        else for(let i=0;i<state.length;i++){
          const first=common[i];
          if(first&&(state[i][0]!==first[0]||state[i][1]!==first[1]))common[i]=null;
        }
        return false;
      });
      if(common){
        common.forEach((choice,i)=>{if(choice)locks.set(sSplits[i].id,choice);});
        if(remoteMatches)remoteSameSplits=remoteMatches;
      }
    }
    return {locks,remoteSameSplits};
  }
  function splitExplainsQuantity(pair,key,original,record,qty,applied,context){
    const splits=relevantSplits(pair,original,record);
    if(!splits.length)return false;
    const paths=splitPaths();
    const {locks,remoteSameSplits}=inferLegacyEvidence(context,key,record.at,splits,paths);
    return searchSplitPair(pair,original,record,qty,applied,splits,key,locks,paths,false,
      state=>!remoteSameSplits||remoteSameSplits.has(assignmentKey(state)));
  }
  // 취소 후 잔존 반영과 구형 탭 경쟁의 서로 다른 체결을 게시 전에 감지한다.
  function assertTradePaired(pair,key,context){
    const record=trades(pair)[key], original=record&&target(pair.planner,key);
    if(!original)return;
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
  function assertPaired(pair,context){
    for(const key of keys(pair))assertTradePaired(pair,key,context);
  }
  async function assertPairedForSync(pair,context,verify){
    if(typeof MessageChannel!=="function")return assertPaired(pair,context);
    const list=keys(pair);
    let started=performance.now();
    for(const [i,key] of list.entries()){
      assertTradePaired(pair,key,context);
      if(i+1===list.length||performance.now()-started<16)continue;
      // 체결 중간에 화면과 입력 처리가 이어지도록 한 작업을 양보한다. 재개 전에 저장 세대를 확인한다.
      await new Promise(resolve=>{
        const {port1,port2}=new MessageChannel();
        port1.onmessage=()=>{port1.close();port2.close();resolve();};
        port2.postMessage(null);
      });
      verify();
      started=performance.now();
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
  return {overlap,assertPaired,assertPairedForSync};
})();
