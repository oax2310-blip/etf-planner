const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const code=fs.readFileSync(require('node:path').join(__dirname,'../js/assets-installments.js'),'utf8');

function fixture(){
  let durable=10,opened;
  const doc={installments:{price:10}},writes=[];
  const assetStore={installmentUnpersisted:()=>doc.installments.price!==durable};
  function editor(){
    const handlers=new Map(),label={textContent:''};
    const dialog={open:true,closed:0,label,
      addEventListener:(kind,handler)=>handlers.set(kind,handler),
      emit(kind,extra={}){handlers.get(kind)?.(extra);},
      querySelector:()=>label,
      close(){this.emit('beforetoggle',{newState:'closed'});this.open=false;this.closed++;}};
    return dialog;
  }
  opened=editor();
  const context=vm.createContext({doc,assetStore,el:()=>opened,
    saveSection(section){
      assert.equal(section,'installments');
      const intended=doc.installments.price;
      return new Promise((resolve,reject)=>writes.push({finish(ok){if(ok)durable=intended;resolve(ok);},reject}));
    }});
  const f=vm.runInContext(code+'\n({saveInstallmentLocal,finishInstallmentEditor,installmentSaveLabel})',context);
  return {...f,opened,writes,doc,openAnother:()=>opened=editor(),replaceDraft:value=>{doc.installments.price=value;},
    done:(node=opened)=>f.finishInstallmentEditor(node,{}),durable:()=>durable};
}
test('할부 저장과 완료: 저장 성공 뒤 처음 요청으로 닫고 성공 전에는 저장됐다고 표시하지 않는다',async()=>{
  const h=fixture();h.replaceDraft(12);
  const save=h.saveInstallmentLocal(),done=h.done();
  assert.equal(h.installmentSaveLabel(),'이 기기에 저장 중…');
  assert.equal(h.opened.label.textContent,'이 기기에 저장 중…');
  assert.equal(h.durable(),10);
  assert.equal(h.opened.open,true);
  h.writes[0].finish(true);assert.equal(await save,true);await done;
  assert.equal(h.durable(),12);
  assert.equal(h.opened.label.textContent,'이 기기에 저장됨');
  assert.equal(h.opened.closed,1);
});
test('할부 거부는 창을 유지하고 완료를 다시 누르면 실제 저장을 재시도한다',async()=>{
  const h=fixture();h.replaceDraft(12);
  const save=h.saveInstallmentLocal(),done=h.done();
  h.writes[0].reject(Error('synthetic quota'));assert.equal(await save,false);await done;
  assert.equal(h.durable(),10);
  assert.equal(h.opened.label.textContent,'이 기기에 저장하지 못했습니다');
  assert.equal(h.opened.open,true);
  const retry=h.done();assert.equal(h.writes.length,2);
  h.writes[1].finish(true);await retry;
  assert.equal(h.durable(),12);
  assert.equal(h.opened.open,false);
});
for(const variant of ['같은 창을 다시 열기','새 창','입력 추가','다른 저장 시작']){
  test('이전 할부 완료 결과가 현재 창을 닫지 않는다: '+variant,async()=>{
    const h=fixture();h.replaceDraft(12);
    const save=h.saveInstallmentLocal(),done=h.done();
    let current=h.opened,later;
    if(variant==='같은 창을 다시 열기'){current.close();current.open=true;}
    else if(variant==='새 창'){current=h.openAnother();}
    else if(variant==='입력 추가'){current.emit('input');}
    else{
      h.replaceDraft(13);
      later=h.saveInstallmentLocal();
    }
    h.writes[0].finish(true);await save;await done;
    assert.equal(current.open,true);
    if(later){assert.equal(h.installmentSaveLabel(),'이 기기에 저장 중…');h.writes[1].finish(true);await later;assert.equal(h.durable(),13);}
  });
}
