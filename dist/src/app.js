import {missions,TYPES,initial,example,evaluate,truthTable,testVectors,validate} from "./model.js";
import {expose,tool} from "./ui.js";
import {FILE_BYTES,copyDraft,exportCircuit,importCircuit,recordCompletion} from "./records.js";
import {createHistory} from "./history.js";
import {STATE_KEY,readState,writeState,eraseState} from "./storage.js";
import {withProgressLock as lock,reportProgress,clearProgress} from "./progress.js";

function withProgressLock(action) {
  return lock(action, () => { $("#status").textContent = "기기 기록을 갱신하지 못했습니다. 다시 시도하세요."; });
}

function confirmRemoval(message, remove) {
  if (!window.HTMLDialogElement?.prototype.showModal) {
    if (window.confirm(message)) remove();
    return;
  }
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "removal-question");
  const question = document.createElement("p");
  question.id = "removal-question";
  question.textContent = message;
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "취소";
  cancel.autofocus = true;
  cancel.onclick = () => dialog.close();
  const accept = document.createElement("button");
  accept.type = "button";
  accept.textContent = "전체 삭제";
  accept.onclick = () => { dialog.close(); remove(); };
  dialog.append(question, cancel, accept);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
}

const $=s=>document.querySelector(s),NS="http://www.w3.org/2000/svg";
let mission="difference",circuit=initial(),selected="G1",inputs={A:0,B:1},hintCount=0,assisted=false;
let importRequest=0;
const opened=readState().state;
const knownDrafts=new Map(Object.entries(opened.drafts).map(([id,draft])=>[id,JSON.stringify(draft)]));
const drafts=new Map(),solved=new Set(Object.keys(opened.achievements)),missionKeys=Object.keys(missions),histories=new Map();
// Compare the editor with the last explicit save/load for each visited mission.
const baselines=new Map(), dirtyMissions=new Set();
function updateDraftStatus(markClean=false){
  const edit=JSON.stringify([circuit,inputs]);
  if(markClean||!baselines.has(mission))baselines.set(mission,edit);
  if(baselines.get(mission)===edit)dirtyMissions.delete(mission);
  else dirtyMissions.add(mission);
  $("#draftStatus").textContent=dirtyMissions.size
    ? "저장하지 않은 회로 · "+[...dirtyMissions].map(key=>missions[key].name).join(", ") : "";
}
window.addEventListener("beforeunload",event=>{
  if(!dirtyMissions.size)return;
  event.preventDefault();
  event.returnValue=true;
});
function history(){if(!histories.has(mission))histories.set(mission,createHistory());return histories.get(mission);}
function snapshot(){return {circuit:structuredClone(circuit),inputs:{...inputs},hintCount,assisted};}
function startingInputs(key){return Object.fromEntries(missions[key].inputs.map(k=>[k,key==="difference"&&k==="B"?1:0]));}
function restore(next){importRequest++;circuit=structuredClone(next.circuit);inputs={...next.inputs};hintCount=next.hintCount;assisted=next.assisted;if(!circuit.gates.some(g=>g.id===selected))selected=circuit.gates[0]?.id??null;}
function install(key,next){copyDraft(next,key);if(key!==mission)changeMission(key);history().push(snapshot());restore(next);render();}
const meanings={AND:"두 입력이 모두 1일 때만 1입니다.",OR:"한 입력이라도 1이면 1입니다.",XOR:"두 입력이 서로 다를 때만 1입니다.",NOT:"입력의 0과 1을 뒤집습니다.",NAND:"AND의 결과를 뒤집습니다.",NOR:"OR의 결과를 뒤집습니다.",XNOR:"두 입력이 같을 때만 1입니다."};
const investigations={
  difference:"XOR를 OR로 바꾸면 어떤 입력에서만 틀릴까요? 검증 전에 한 반례를 적고, 첫 반례를 적용해 두 게이트의 차이를 확인하세요. 편집 되돌리기로 회로를 복구하세요.",
  adder:"SUM과 CARRY 출력을 서로 바꿔 보세요. 0+0만 확인하면 이 실수를 찾을 수 있을까요? 반례의 두 출력이 각각 합의 어느 자리인지 설명하고 연결을 복구하세요.",
  majority:"찬성 두 명의 쌍 중 하나를 회로에서 빼 보세요. 빠진 쌍만 찬성하는 입력과 세 명 모두 찬성하는 입력을 비교하세요. 모든 입력에서 같은 결과를 내는 더 작은 회로도 찾아보세요.",
  access:"관리자 예외를 티켓 조건 바깥에 OR로 연결하면 티켓 없는 관리자도 들어갑니다. 올바른 회로와 이 회로를 구분하는 입력을 먼저 고른 뒤 전체 진리표로 확인하세요.",
  fullAdder:"Cin을 상수 0으로 바꾼 회로에서 실패하는 입력을 예측하세요. Cin=0인 사례만으로는 왜 이 배선 실수를 발견할 수 없는지 설명하고 올림 경로를 복구하세요.",
  adder3:"7+0+1 사례에서 낮은 자리부터 올림 신호를 추적하세요. 중간 올림 하나를 0으로 연결하면 어느 출력부터 틀릴지 예측한 뒤 검증하세요. 이 회로는 전파 시간을 계산하지 않습니다.",
  alu2:"0−1과 3+1의 두 비트 결과는 각각 3과 0으로 순환합니다. FLAG가 빌림과 올림을 각각 뜻하는 이유를 마지막 올림 신호와 M으로 설명하세요. 모드만 뒤집어 같은 A·B를 비교하세요.",
  parity:"데이터 0000·P=0에서 데이터 한 비트만 바꾼 뒤 두 비트를 바꿔 보세요. ERROR가 두 비트 변경을 놓치는 반례를 직접 만들고, ERROR=0이 원본 데이터 보장을 뜻하지 않는 이유를 설명하세요.",
  decoder:"EN=0으로 두고 주소만 바꾸면 네 출력은 모두 0이어야 합니다. EN 연결 하나를 빼고 실패하는 주소를 찾으세요. EN=1에서 두 출력이 동시에 켜지는 회로도 거절되는지 확인하세요.",
  mux4:"채널 2를 선택하고 D2는 고정한 채 D0·D1·D3를 바꿔 보세요. OUT이 달라지면 잘못된 배선입니다. 선택선 S0·S1을 뒤바꾼 회로를 구분하는 입력도 찾아보세요.",
  comparator:"높은 비트가 다를 때 낮은 비트를 바꿔도 GT·LT는 그대로여야 합니다. 두 수를 서로 바꾸면 GT와 LT는 교환되고 EQ는 유지됩니다. 두 관계를 깨뜨리는 배선을 찾아 복구하세요.",
  priority:"R3=1을 유지한 채 낮은 요청을 모두 바꿔 보세요. GRANT3만 켜져야 합니다. 그 다음 R3=0·R2=1로 같은 실험을 하며 낮은 요청을 차단하는 신호를 추적하세요.",
  nandMux:"NAND 두 입력에 같은 신호를 연결하면 NOT이 됩니다. 선택선 반전을 두 경로가 공유하게 만든 뒤, S=0·1에서 선택되지 않은 입력을 바꿔도 OUT이 유지되는지 확인하세요.",
};
function el(tag,text,attrs={}){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;for(const [k,v]of Object.entries(attrs))node.setAttribute(k,v);return node;}
function svg(tag,attrs,text){const node=document.createElementNS(NS,tag);for(const [k,v]of Object.entries(attrs))node.setAttribute(k,v);if(text!==undefined)node.textContent=text;$("#circuit").append(node);return node;}
function options(select,refs,value){select.replaceChildren(...refs.map(ref=>el("option",ref,{value:ref})));select.value=value;}
function summary(){const rows=truthTable(circuit,mission),m=missions[mission];return {mission,circuit:structuredClone(circuit),inputs:{...inputs},outputNames:[...m.outputNames],outputs:evaluate(circuit,inputs,mission).outputs,passed:rows.filter(r=>r.correct).length,total:rows.length,gateLimit:m.gateLimit,exampleLoaded:assisted,solved:[...solved]};}
function changeMission(key,withExample=false){
  if(!Object.hasOwn(missions,key))throw new TypeError("Unknown mission");
  if(withExample){changeMission(key);const state=commit(example(key),{assisted:true,hintCount:0,inputs:Object.fromEntries(missions[key].inputs.map(k=>[k,0]))});$("#status").textContent="예시 회로 · 연습";return state;}
  if(key===mission)return summary();
  importRequest++;
  const saved=drafts.get(key),next=saved?.circuit??initial(key);
  validate(next,key);
  drafts.set(mission,{circuit:structuredClone(circuit),inputs:{...inputs},selected,hintCount,assisted});
  mission=key;circuit=structuredClone(next);selected=saved?.selected??"G1";
  inputs={...saved?.inputs??Object.fromEntries(missions[key].inputs.map(k=>[k,0]))};
  hintCount=saved?.hintCount??0;assisted=Boolean(saved?.assisted);
  render();$("#status").textContent="과제를 변경했습니다.";
  return summary();
}
function applyInputs(next){inputs={...next};render();$("#status").textContent="입력을 적용했습니다.";}
function selectGate(id){selected=id;render();$("#gateList").querySelector('[data-gate="'+id+'"]')?.focus();}
function verifyMission(){
  const s=summary(),m=missions[mission];
  if(s.passed!==s.total){const first=truthTable(circuit,mission).find(r=>!r.correct);$("#status").textContent=s.passed+" / "+s.total+" 통과. 첫 반례: "+m.inputs.map(k=>k+"="+first.inputs[k]).join(", ")+". 목표 "+first.expected.join(" · ")+", 현재 "+first.actual.join(" · ")+". '첫 반례 적용'으로 신호를 추적하세요.";return;}
  let saved=false,badge=true;
  if(!assisted){
    const stored=readState();
    if(stored.ok){const next=recordCompletion(stored.state,mission,snapshot());saved=writeState(next);if(saved){solved.clear();Object.keys(next.achievements).forEach(k=>solved.add(k));badge=reportProgress(solved.size,missionKeys.length);}}
  }
  render();$("#status").textContent=s.total+"개 조합 통과 · "+(assisted?"연습 완료":saved?"직접 해결 저장":"직접 해결 · 저장 불가")+(circuit.gates.length<=m.targetGates?" · 간결화 목표 달성":" · 간결화 목표 ≤ "+m.targetGates+"개")+(!badge?" · 갤러리 요약 저장 불가":"");
}
function commit(next,metadata={}){validate(next,mission);if(JSON.stringify(circuit)!==JSON.stringify(next)||Object.keys(metadata).length){history().push(snapshot());restore({...snapshot(),...metadata,circuit:next});}render();const state=summary();$("#status").textContent=state.passed+" / "+state.total+" 조합 통과";return state;}
function updateGate(id,change){const next=structuredClone(circuit),gate=next.gates.find(g=>g.id===id);if(!gate)throw new TypeError("Unknown gate");Object.assign(gate,change);return commit(next);}
function renderCompletion() {
  $("#mission").replaceChildren(...missionKeys.map((key,i)=>el("option",String(i+1).padStart(2,"0")+" · "+missions[key].level+" · "+missions[key].name+(solved.has(key)?" ✓":""),{value:key})));$("#mission").value=mission;
  $("#progress").textContent="저장된 직접 해결 "+solved.size+" / "+missionKeys.length;
}
function updateEraseButton(stored = readState()) {
  $("#eraseLocal").disabled = stored.ok && !Object.keys(stored.state.drafts).length &&
    !Object.keys(stored.state.achievements).length;
}
function refreshCompletion(stored = readState()) {
  updateEraseButton(stored);
  if (!stored.ok) return;
  // Keep each draft's baseline until the user explicitly loads that circuit.
  const ids = Object.keys(stored.state.achievements);
  if (ids.length === solved.size && ids.every(id => solved.has(id))) return;
  solved.clear();
  ids.forEach(id => solved.add(id));
  renderCompletion();
}
window.addEventListener("storage", e => {
  if (e.key === STATE_KEY || e.key === null) refreshCompletion();
});
window.addEventListener("focus", () => refreshCompletion());
window.addEventListener("pageshow", () => refreshCompletion());
function render(){
  updateDraftStatus();
  updateEraseButton();
  const m=missions[mission],live=evaluate(circuit,inputs,mission),rows=truthTable(circuit,mission),passed=rows.filter(r=>r.correct).length;
  renderCompletion();
  $("#missionName").textContent=m.name;$("#missionDescription").textContent=m.description;$("#missionIO").textContent=m.io;$("#score").textContent=passed+" / "+rows.length;
  $("#investigation").textContent=investigations[mission];
  $("#gateBudget").textContent=circuit.gates.length+" / "+m.gateLimit+"개 게이트 · 목표 ≤ "+m.targetGates+"개 · "+(assisted?"연습":"직접 도전");
  $("#undo").disabled=history().size===0;$("#undo").textContent="편집 되돌리기 ("+history().size+")";
  $("#nextMission").disabled=mission===missionKeys.at(-1);
  $("#inputSwitches").replaceChildren(...m.inputs.map(key=>{const b=el("button",key+"  "+inputs[key],{"aria-label":"입력 "+key,"aria-pressed":String(inputs[key]===1),"data-input":key});b.addEventListener("click",()=>{inputs[key]^=1;render();$("#inputSwitches").querySelector('[data-input="'+key+'"]')?.focus();});return b;}));
  $("#gateList").replaceChildren(...circuit.gates.map(g=>{const b=el("button",g.id+" "+g.type,{"aria-pressed":String(selected===g.id),"aria-label":g.id+" 게이트 선택","data-gate":g.id});b.addEventListener("click",()=>selectGate(g.id));return b;}));
  const gate=circuit.gates.find(g=>g.id===selected),index=circuit.gates.findIndex(g=>g.id===selected);
  $("#selectedGate").textContent=gate?gate.id+" 편집":"게이트 없음";
  options($("#gateType"),m.allowedTypes,gate?.type??m.allowedTypes[0]);const refs=[...m.inputs,"0","1",...circuit.gates.slice(0,Math.max(0,index)).map(g=>g.id)];
  options($("#sourceA"),refs,gate?.a??m.inputs[0]);options($("#sourceB"),refs,gate?.b??m.inputs[1]);
  $("#gateType").disabled=!gate;$("#sourceA").disabled=!gate;$("#sourceB").disabled=!gate||gate.type==="NOT";$("#removeGate").disabled=!gate;$("#addGate").disabled=circuit.gates.length>=m.gateLimit;$("#gateMeaning").textContent=gate?meanings[gate.type]:"게이트를 추가하거나 입력을 출력에 직접 연결할 수 있습니다.";
  $("#wiringRule").textContent="입력·상수·앞쪽 게이트만 연결 가능 · "+m.allowedTypes.join(" · ");
  $("#sourceLinks").replaceChildren(...(gate?[...new Set(gate.type==="NOT"?[gate.a]:[gate.a,gate.b])].map(ref=>{const b=el("button",ref+" = "+live.values[ref],{"aria-label":ref+" 신호 선택"});b.disabled=!circuit.gates.some(g=>g.id===ref)&&!m.inputs.includes(ref);b.addEventListener("click",()=>{if(m.inputs.includes(ref))$("#inputSwitches").querySelector('[data-input="'+ref+'"]')?.focus();else selectGate(ref);});return b;}):[]));
  $("#outputEditor").replaceChildren(...circuit.outputs.map((value,i)=>{const label=el("label",m.outputNames[i]+" 출력"),select=el("select",undefined,{"aria-label":m.outputNames[i]+" 출력 연결"});options(select,[...m.inputs,"0","1",...circuit.gates.map(g=>g.id)],value);select.addEventListener("change",()=>{const next=structuredClone(circuit);next.outputs[i]=select.value;commit(next);$("#outputEditor").querySelectorAll("select")[i]?.focus();});label.append(select);return label;}));
  $("#lamps").replaceChildren(...live.outputs.map((v,i)=>{const div=el("div",undefined,{class:"lamp"+(v?" on":"")});div.append(el("i"),el("span",m.outputNames[i]),el("b",String(v)));return div;}));
  $("#truthOrder").textContent="출력 순서: "+m.outputNames.join(" · ")+" · 전체 "+rows.length+"개 조합";
  $("#truthHead").replaceChildren(el("tr"));$("#truthHead tr").append(...[...m.inputs,"목표","현재","검증"].map(t=>el("th",t,{scope:"col"})));
  const visibleRows=$("#onlyFailures").checked?rows.filter(r=>!r.correct):rows;
  $("#truthBody").replaceChildren(...visibleRows.map(r=>{const row=el("tr",undefined,{class:r.correct?"pass":"fail"});row.append(...[...m.inputs.map(k=>r.inputs[k]),r.expected.join(" · "),r.actual.join(" · "),r.correct?"통과":"불일치"].map(v=>el("td",String(v))));return row;}));
  $("#tableSummary").textContent=visibleRows.length+"개 행 표시 · 불일치 "+(rows.length-passed)+"개";$("#counterexample").disabled=passed===rows.length;
  $("#vectorList").replaceChildren(...testVectors(circuit,mission).map((v,index)=>{const b=el("button",undefined,{class:"vector","aria-label":v.label+" 입력 적용"});b.append(el("strong",v.label),el("span",m.inputs.map(k=>k+"="+v.inputs[k]).join(" ")),el("span","목표 "+v.expected.join(" · ")+" / 현재 "+v.actual.join(" · ")+" · "+(v.correct?"통과":"불일치")));b.addEventListener("click",()=>{
    applyInputs(v.inputs);
    $("#vectorList").children[index]?.focus();
  });return b;}));
  $("#hintList").replaceChildren(...m.hints.slice(0,hintCount).map(h=>el("li",h)));$("#showHint").disabled=hintCount>=m.hints.length;$("#showHint").textContent=hintCount>=m.hints.length?"힌트 "+hintCount+" / "+m.hints.length:"다음 힌트 ("+hintCount+" / "+m.hints.length+")";
  draw(live.values);
}
function draw(values){
  $("#circuit").replaceChildren();
  const m=missions[mission],positions=new Map(),depths=new Map([...m.inputs,"0","1"].map(key=>[key,0]));
  for(const g of circuit.gates) depths.set(g.id,1+Math.max(depths.get(g.a),g.type==="NOT"?0:depths.get(g.b)));
  const maxDepth=Math.max(1,...depths.values()),columns=new Map();
  for(const g of circuit.gates){const depth=depths.get(g.id);if(!columns.has(depth))columns.set(depth,[]);columns.get(depth).push(g);}
  const width=Math.max(520,350+maxDepth*140),height=Math.max(360,m.inputs.length*60+70,m.outputs*92+70,Math.max(1,...[...columns.values()].map(c=>c.length))*76+70);
  $("#circuit").setAttribute("viewBox","0 0 "+width+" "+height);
  $("#circuit").style.minWidth=(width>600?width*.7:0)+"px";$("#circuit").style.height=Math.max(260,height*.7)+"px";
  const sourceRefs=[...m.inputs,...["0","1"].filter(ref=>circuit.gates.some(g=>g.a===ref||g.b===ref)||circuit.outputs.includes(ref))];
  sourceRefs.forEach((ref,i)=>positions.set(ref,{x:60,y:55+i*(height-110)/Math.max(1,sourceRefs.length-1)}));
  for(const [depth,gates]of columns)gates.forEach((g,i)=>positions.set(g.id,{x:170+(depth-1)*140,y:height/2+(i-(gates.length-1)/2)*76}));
  const line=(ref,to,offset=0,target="출력")=>{const p=positions.get(ref);if(!p)return;const wire=svg("path",{d:`M${p.x+35} ${p.y} C${(p.x+to.x)/2} ${p.y},${(p.x+to.x)/2} ${to.y+offset},${to.x-40} ${to.y+offset}`,fill:"none",stroke:values[ref]?"#b8ee85":"#496053","stroke-width":values[ref]?3:2});const title=document.createElementNS(NS,"title");title.textContent=ref+" → "+target+" = "+values[ref];wire.append(title);};
  for(const g of circuit.gates){const p=positions.get(g.id);line(g.a,p,g.type==="NOT"?0:-10,g.id+" 첫 입력");if(g.type!=="NOT")line(g.b,p,10,g.id+" 두 번째 입력");}
  circuit.outputs.forEach((ref,i)=>line(ref,{x:width-85,y:height/2+(i-(m.outputs-1)/2)*92},0,m.outputNames[i]));
  for(const ref of sourceRefs){const p=positions.get(ref);svg("circle",{cx:p.x,cy:p.y,r:22,fill:values[ref]?"#b8ee85":"#233d2c",stroke:"#75977c"});svg("text",{x:p.x,y:p.y+6,"text-anchor":"middle",fill:values[ref]?"#172b1c":"#c5d8ca","font-size":18},ref);}
  for(const g of circuit.gates){const p=positions.get(g.id);const node=svg("rect",{x:p.x-40,y:p.y-25,width:80,height:50,rx:8,fill:"#203927",stroke:g.id===selected?"#e4b56b":values[g.id]?"#b8ee85":"#698171","stroke-width":g.id===selected?3:1,role:"button",tabindex:0,"aria-label":g.id+" "+g.type+" 게이트 편집","aria-pressed":String(g.id===selected)});node.addEventListener("click",()=>selectGate(g.id));node.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();selectGate(g.id);}});svg("text",{x:p.x,y:p.y+6,"text-anchor":"middle",fill:"#d4e5d7","font-size":18,"font-weight":700,class:"node-label"},g.type);svg("text",{x:p.x,y:p.y+42,"text-anchor":"middle",fill:"#97b19c","font-size":15,class:"node-label"},g.id+" = "+values[g.id]);}
  circuit.outputs.forEach((ref,i)=>{const y=height/2+(i-(m.outputs-1)/2)*92;svg("circle",{cx:width-85,cy:y,r:23,fill:values[ref]?"#b8ee85":"#203927",stroke:"#75977c"});svg("text",{x:width-85,y:y+6,"text-anchor":"middle",fill:values[ref]?"#172b1c":"#c5d8ca","font-size":18},String(values[ref]));svg("text",{x:width-85,y:y-35,"text-anchor":"middle",fill:"#b3c9b7","font-size":14},m.outputNames[i]);});
}
$("#mission").addEventListener("change",e=>changeMission(e.target.value));
for(const [id,key]of [["gateType","type"],["sourceA","a"],["sourceB","b"]])$("#"+id).addEventListener("change",e=>updateGate(selected,{[key]:e.target.value}));
$("#addGate").addEventListener("click",()=>{const used=new Set(circuit.gates.map(g=>g.id));let i=1;while(used.has("G"+i))i++;const next=structuredClone(circuit),m=missions[mission];next.gates.push({id:"G"+i,type:m.allowedTypes[0],a:m.inputs[0],b:m.inputs[1]});commit(next);selectGate("G"+i);});
$("#removeGate").addEventListener("click",()=>{const next=structuredClone(circuit),removed=selected;next.gates=next.gates.filter(g=>g.id!==removed);for(const g of next.gates){if(g.a===removed)g.a="0";if(g.b===removed)g.b="0";}next.outputs=next.outputs.map(v=>v===removed?"0":v);commit(next);$("#status").textContent="게이트를 삭제했습니다. 해당 연결은 상수 0으로 바뀝니다.";});
$("#reset").addEventListener("click",()=>{commit(initial(mission),{hintCount:0,assisted:false,inputs:startingInputs(mission)});selected="G1";render();$("#status").textContent="초기 회로·입력 · 직접 도전";});
$("#example").addEventListener("click",()=>{commit(example(mission),{assisted:true});selected="G1";render();$("#status").textContent="예시 회로 · 연습";});
$("#undo").addEventListener("click",()=>{const previous=history().undo();if(previous){restore(previous);render();$("#status").textContent="편집을 되돌렸습니다.";}});
$("#saveLocal").addEventListener("click", async () => {
  const target=mission, next=copyDraft(snapshot(),target), text=JSON.stringify(next);
  let expected=knownDrafts.get(target), confirmed=false;
  for(;;){
    const result=await withProgressLock(()=>{
      const stored=readState();
      if(!stored.ok)return {failed:true};
      const latest=JSON.stringify(stored.state.drafts[target]);
      if(mission!==target||JSON.stringify(copyDraft(snapshot(),mission))!==text)return {changed:true};
      if(latest!==expected&&latest!==text)return {conflict:true,latest};
      stored.state.drafts[target]=next;
      if(!writeState(stored.state))return {failed:true};
      knownDrafts.set(target,text);
      updateDraftStatus(true);
      updateEraseButton(stored);
      $("#status").textContent="이 과제의 회로를 기기에 저장했습니다.";
      return {saved:true};
    });
    if(!result||result.saved)return;
    if(result.failed){
      $("#status").textContent="저장 불가 · 브라우저 저장 설정이나 저장 데이터를 확인하세요.";
      return;
    }
    if(confirmed||result.changed){
      $("#status").textContent="확인하는 동안 초안이 바뀌었습니다. 다시 확인해 주세요.";
      return;
    }
    if(!confirm("다른 탭에서 이 과제의 초안이 변경되었습니다. 현재 회로로 교체할까요?")){
      $("#status").textContent="저장을 취소했습니다. 현재 회로는 JSON으로 내보낼 수 있습니다.";
      return;
    }
    expected=result.latest;
    confirmed=true;
    await new Promise(resolve=>setTimeout(resolve,0));
  }
});
$("#loadLocal").addEventListener("click",()=>{const stored=readState();if(!stored.ok){$("#status").textContent="저장 데이터를 읽을 수 없습니다.";return;}refreshCompletion(stored);const saved=stored.state.drafts[mission];if(!saved){$("#status").textContent="이 과제의 저장 회로가 없습니다.";return;}install(mission,saved);updateDraftStatus(true);knownDrafts.set(mission,JSON.stringify(saved));$("#status").textContent="저장 회로를 불러왔습니다.";});
$("#eraseLocal").addEventListener("click", () => {
  $("#eraseLocal").focus({preventScroll:true});
  const snapshot = readState();
  const count = Object.keys(snapshot.state.drafts).length;
  const wins = Object.keys(snapshot.state.achievements).length;
  const message = snapshot.ok ? `저장 회로 ${count}개와 완료 기록 ${wins}개를 모두 지울까요?` : "읽을 수 없는 저장 회로와 기록을 삭제할까요?";
  confirmRemoval(message, () => withProgressLock(() => {
    if (JSON.stringify(snapshot) !== JSON.stringify(readState())) {
      $("#status").textContent = "기록이 바뀌어 삭제를 취소했습니다. 다시 확인하세요.";
      return;
    }
    const erased = eraseState();
    if (erased) { solved.clear(); knownDrafts.clear(); }
    const cleared = erased && clearProgress();
    render();
    $("#status").textContent = erased && cleared ? "저장 회로·완료 기록·갤러리 요약을 삭제했습니다." : "삭제 미완료 · 브라우저 저장 설정을 확인하세요.";
  }));
});
$("#exportCircuit").addEventListener("click",()=>{const text=exportCircuit(mission,circuit),url=URL.createObjectURL(new Blob([text],{type:"application/json"})),a=el("a",undefined,{href:url,download:"logic-foundry-"+mission+".json"});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);$("#status").textContent="회로 JSON을 내보냈습니다.";});
$("#verify").addEventListener("click",()=>{
  const target=mission, attempt=JSON.stringify(snapshot());
  withProgressLock(()=>{
    if(target===mission&&JSON.stringify(snapshot())===attempt)verifyMission();
  });
});
$("#importCircuit").addEventListener("change",async e=>{
  const request=++importRequest,file=e.target.files?.[0];
  if(!file)return;
  try{
    if(e.target.files.length!==1||file.size>FILE_BYTES)throw new TypeError("File limit");
    const text=await file.text();
    if(request!==importRequest)return;
    const loaded=importCircuit(text);
    install(loaded.mission,{circuit:loaded.circuit,inputs:Object.fromEntries(missions[loaded.mission].inputs.map(k=>[k,0])),hintCount:0,assisted:true});
    $("#status").textContent="가져온 회로 · 연습";
  }catch{
    if(request===importRequest)$("#status").textContent="가져오기 실패 · JSON 형식·과제·배선·16 KiB 제한을 확인하세요.";
  }finally{
    if(e.target.files?.[0]===file)e.target.value="";
  }
});
$("#showHint").addEventListener("click",()=>{hintCount=Math.min(hintCount+1,missions[mission].hints.length);render();});
$("#onlyFailures").addEventListener("change",render);
$("#counterexample").addEventListener("click",()=>{const row=truthTable(circuit,mission).find(r=>!r.correct);if(row)applyInputs(row.inputs);});
$("#nextMission").addEventListener("click",()=>{const next=missionKeys[missionKeys.indexOf(mission)+1];if(next)changeMission(next);});
render();
expose([
  tool("read_logic_state","Read this circuit, binary inputs and exhaustive verification counts.",{},()=>summary(),true),
  tool("change_logic_gate","Change an existing gate through the page's bounded acyclic gate editor.",{id:{type:"string"},type:{type:"string",enum:TYPES},a:{type:"string"},b:{type:"string"}},input=>{const {id,...change}=input;return updateGate(id,change);}),
  tool("load_logic_example","Load a mission example from the visible challenge catalog. Counts as assisted practice, not an independent solve.",{mission:{type:"string",enum:missionKeys}},input=>changeMission(input.mission,true))
]);
