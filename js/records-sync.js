// 플래너와 자산은 같은 커밋을 읽고, 바뀐 파일은 한 번의 ref 갱신으로 공개한다.
const recordsSync=(()=>{
  const files={planner:"etf-planner-data.json",assets:"etf-planner-assets.json"};
  const baseKeys={planner:"etf-planner-sync-base:",assets:"etf-planner-assets-sync-base:"};
  const localKeys={planner:"etf-exit-planner-standalone-v1",assets:"etf-planner-assets-v1"};
  const parts=Object.keys(files), maxRetries=3;
  let active=null;
  const retry=()=>Error("다른 기기가 계속 저장 중입니다. 잠시 뒤 다시 동기화해 주세요.");
  const stale=()=>Object.assign(Error("다른 화면에서 기록을 바꿨습니다. 다시 확인합니다."),{stale:true});
  const same=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
  const stamp=()=>[tradeStorage.revision(),...parts.map(part=>tradeStorage.read(localKeys[part]))];
  const verify=expected=>{if(tradeStorage.pending()||stamp().some((value,index)=>value!==expected[index]))throw stale();};
  const encode=text=>{
    const bytes=new TextEncoder().encode(text),chunks=[];
    for(let i=0;i<bytes.length;i+=0x8000)chunks.push(String.fromCharCode(...bytes.subarray(i,i+0x8000)));
    return btoa(chunks.join(""));
  };
  const request=(cfg,expected,method,path,body,write=false)=>
    tradeStorage.request(signal=>repoSecurity.recordsRequest(cfg,method,path,body,signal),
      {expected:expected[0],write,beforeSend:()=>{
        verify(expected);
        if(write)repoSecurity.assertRecordsRequest(cfg,method,path);
      }});
  async function json(cfg,expected,method,path,body){
    const response=await request(cfg,expected,method,path,body);
    if(!response.ok)throw Error(`기록 동기화 실패 (${response.status})`);
    return response.json();
  }
  async function branch(cfg,expected){
    const repo=await json(cfg,expected,"GET","");
    if(!repo.private||repo.full_name?.toLowerCase()!==cfg.repo.toLowerCase())throw Error("연결한 비공개 데이터 저장소를 확인해 주세요.");
    if(!repo.default_branch||!(/^[A-Za-z0-9._/-]+$/).test(repo.default_branch))throw Error("데이터 저장소의 기본 브랜치를 확인해 주세요.");
    return repo.default_branch.split("/").map(encodeURIComponent).join("/");
  }
  async function readHead(cfg,expected,ref){
    const response=await request(cfg,expected,"GET",`/git/ref/heads/${ref}`);
    if(response.status===404||response.status===409)throw Error("데이터 저장소의 기본 브랜치를 먼저 초기화해 주세요.");
    if(!response.ok)throw Error(`기록 읽기 실패 (${response.status})`);
    return (await response.json()).object.sha;
  }
  async function readTree(cfg,expected,head){
    const tree=(await json(cfg,expected,"GET",`/git/commits/${head}`)).tree.sha;
    const listing=await json(cfg,expected,"GET",`/git/trees/${tree}`);
    if(listing.truncated)throw Error("데이터 저장소의 파일 목록을 모두 읽지 못했습니다.");
    const shas=Object.fromEntries(parts.map(part=>{
      const entry=listing.tree.find(item=>item.path===files[part]);
      if(entry&&(entry.type!=="blob"||entry.mode!=="100644"))throw Error("기록 파일 형식을 확인할 수 없습니다.");
      return [part,entry?.sha??null];
    }));
    return {head,tree,shas};
  }
  async function readPair(cfg,expected,{shas}){
    const entries=await Promise.all(parts.map(async part=>{
      if(!shas[part])return [part,null];
      const blob=await json(cfg,expected,"GET",`/git/blobs/${shas[part]}`);
      if(blob.encoding!=="base64")throw Error("기록 파일 인코딩을 확인할 수 없습니다.");
      return [part,JSON.parse(repoSecurity.decodeBase64Text(blob.content))];
    }));
    return Object.fromEntries(entries);
  }
  async function transaction(cfg,expected,decide,accept){
    const ref=await branch(cfg,expected);
    let parent=await readTree(cfg,expected,await readHead(cfg,expected,ref)), remote=await readPair(cfg,expected,parent), next=await decide(remote);
    for(let attempt=0;next;attempt++){
      verify(expected);
      const changed=parts.filter(part=>next[part]!==undefined&&!same(next[part],remote[part]));
      if(!changed.length)return accept(next,expected);
      // 같은 커밋 SHA의 트리와 블롭은 바뀌지 않는다. ref가 움직인 경우에만 목록을 다시 읽는다.
      const head=await readHead(cfg,expected,ref);
      if(head!==parent.head){
        const latest=await readTree(cfg,expected,head);
        if(!same(latest.shas,parent.shas)){
          if(attempt>=maxRetries)throw retry();
          parent=latest;remote=await readPair(cfg,expected,parent);next=await decide(remote);continue;
        }
        parent=latest;
      }
      const entries=await Promise.all(changed.map(async part=>{
        const content=encode(JSON.stringify(next[part],null,2)+"\n");
        const {sha}=await json(cfg,expected,"POST","/git/blobs",{encoding:"base64",content});
        return {path:files[part],mode:"100644",type:"blob",sha};
      }));
      const tree=await json(cfg,expected,"POST","/git/trees",{base_tree:parent.tree,tree:entries});
      const commit=await json(cfg,expected,"POST","/git/commits",{message:"기록 동기화",tree:tree.sha,parents:[parent.head]});
      const result=await request(cfg,expected,"PATCH",`/git/refs/heads/${ref}`,{sha:commit.sha,force:false},true);
      if(result.ok)return accept(next,expected);
      if(result.status!==409&&result.status!==422)throw Error(`기록 저장 실패 (${result.status})`);
      if(attempt>=maxRetries)throw retry();
      const currentHead=await readHead(cfg,expected,ref);
      if(currentHead===parent.head)throw Error(`기록 저장 실패 (${result.status})`);
      const current=await readTree(cfg,expected,currentHead);
      if(!same(current.shas,parent.shas)){
        remote=await readPair(cfg,expected,current);next=await decide(remote);
      }
      parent=current;
    }
  }
  function run(cfg,expected,decide,accept){
    const previous=active, work={};
    work.promise=Promise.resolve(previous?.promise).catch(()=>{}).then(()=>{
      verify(expected);return transaction(cfg,expected,decide,accept);
    }).finally(()=>{if(active===work)active=null;});
    active=work;
    return work.promise;
  }
  const pairKey=cfg=>`etf-planner-records-sync-base:${cfg.repo}`;
  const base=(cfg,part)=>{
    const pair=JSON.parse(localStorage.getItem(pairKey(cfg))||"null");
    return pair&&Object.hasOwn(pair,part)?pair[part]:JSON.parse(localStorage.getItem(baseKeys[part]+cfg.repo)||"null");
  };
  function markBase(cfg,pair){
    localStorage.setItem(pairKey(cfg),JSON.stringify({...JSON.parse(localStorage.getItem(pairKey(cfg))||"null"),...pair}));
  }
  return {run,stamp,verify,base,markBase,localKeys,same};
})();
