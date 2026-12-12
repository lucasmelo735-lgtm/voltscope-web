import {MODES,Trigger,importNames,summarize,sessionCSV} from "./core.mjs";
import {SerialMeter} from "./serial.mjs";

const $=id=>document.getElementById(id);
const STORAGE="voltscope-web-session-v1";
const MAX_SAMPLES=100000, MAX_LIVE=20000;
const trigger=new Trigger();
let history=[],last=null,manual=null,manualFinished=null,preview=null;
let source=null,meter=null,generation=0,connecting=false,closing=false,operation=null,timer=null,clock=0,currentMode=null,demoMode="VDC";
let session={session_name:"Recording Session",vregs:[],captures:[],next:1};
let selected=null, storageError=false;
const fmt=v=>Number.isFinite(v)?(v!==0&&(Math.abs(v)<0.001||Math.abs(v)>=1e7)?v.toExponential(5):Number(v.toPrecision(7)).toString()):"—";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function notice(message,error=false){$("notice").textContent=message;$("notice").classList.toggle("error",error);}
function setStatus(label,detail,kind=""){$("connection").textContent=label;$("device").textContent=detail;$("dot").className="dot "+kind;}
function activeTrigger(){return ["armed","capturing","post"].includes(trigger.state);}
function locked(){return trigger.state!=="idle"||!!manual;}
function busy(){return connecting||closing||!!operation;}
function updateButtons(){
  const live=!!source&&!busy();
  $("connect").disabled=!!source||busy();$("demo").disabled=!!source||busy();$("disconnect").disabled=!source||closing||connecting;
  $("baud").disabled=!!source||busy();
  for(const id of ["mode","range","rate","applyMode","applyRate"])$(id).disabled=!live||locked();
  $("applyRate").disabled=!live||locked()||source==="demo";
  $("arm").disabled=!live||locked()||!last;
  $("captureNow").disabled=$("arm").disabled;
  $("cancel").disabled=!activeTrigger();
  $("manualStart").disabled=!live||locked()||!last;
  $("manualStop").disabled=!manual;
  $("manualExport").disabled=!manualFinished;
  for(const id of ["confirm","redo","discard"])$(id).disabled=trigger.state!=="review";
  for(const id of ["captureName","condition","start","stop","pre","post","maxTime"])$(id).disabled=locked();
  for(const id of ["importVregs","vregPaste","resetSession","restore","sessionName"])$(id).disabled=locked();
  $("manualStatus").textContent=manual?"Gravando · "+manual.samples.length:manualFinished?"Finalizada":"Inativa";
  $("triggerStatus").textContent=({idle:"Inativo",armed:"Armado",capturing:"Capturando",post:"Pós-trigger",review:"Revisão pendente"})[trigger.state];
}
function fillModes(){
  for(const [k,m] of Object.entries(MODES)){
    const o=document.createElement("option");o.value=k;o.textContent=k+" · "+m.unit;$("mode").append(o);
  }
  $("mode").value="VDC";fillRanges();
}
function fillRanges(){
  $("range").replaceChildren();
  for(const r of MODES[$("mode").value].ranges||["—"]){
    const o=document.createElement("option");o.value=r;o.textContent=r==="AUTO"?"Automática":r;$("range").append(o);
  }
}
function clearLive(){
  history=[];last=null;$("reading").textContent="—";$("unit").textContent="";renderLive();
}
function stopManual(reason="Gravação finalizada."){
  if(!manual)return;
  const m=manual;manual=null;
  if(m.samples.length)manualFinished=summarize(m.name,m.samples,1,m.mode,m.source);
  notice(reason);updateButtons();
}
function cancelActive(reason){
  if(activeTrigger()){trigger.cancel();preview=null;renderCapture();}
  if(manual)stopManual(reason);
  if(reason)notice(reason,true);
  renderSession();
}
function ingest(t,reading){
  if(currentMode!==reading.mode){
    if(currentMode!==null && (activeTrigger()||manual))cancelActive("Função do multímetro alterada. Captura interrompida para não misturar unidades.");
    currentMode=reading.mode;clearLive();
    $("mode").value=currentMode;fillRanges();
  }
  $("liveMode").textContent=reading.mode;
  $("unit").textContent=reading.unit;
  if(reading.value===null||!Number.isFinite(reading.value)){
    last=null;$("reading").textContent="OL";history.push({time_s:t,value:null,unit:reading.unit});
    if(activeTrigger()||manual)cancelActive("Leitura inválida ou fora de escala. Captura interrompida.");
  }else{
    last={time_s:t,value:reading.value,unit:reading.unit};
    history.push(last);$("reading").textContent=fmt(reading.value);
    if(activeTrigger()){
      try{
        const done=trigger.feed(t,reading.value,reading.unit,reading.mode);
        if(done){preview=done;notice("Captura concluída. Confira e confirme, refaça ou descarte.");renderSession();}
      }catch(e){cancelActive(e.message);}
    }
    if(manual){
      manual.samples.push({...last,time_s:t-manual.start});
      if(manual.samples.length>=MAX_SAMPLES)stopManual("Limite de amostras atingido. Exporte a gravação.");
    }
  }
  while(history.length&&(history.length>MAX_LIVE||t-history[0].time_s>120))history.shift();
  renderLive();renderCapture();updateButtons();
}
async function connect(){
  if(!navigator.serial||!window.isSecureContext){notice("Web Serial indisponível. Use Chrome ou Edge no computador, em HTTPS ou localhost.",true);return;}
  const id=++generation;connecting=true;updateButtons();setStatus("Conectando","Selecione a porta serial do OWON.");
  let candidate=null;
  try{
    const port=await navigator.serial.requestPort();
    if(id!==generation)return;
    candidate=new SerialMeter(port);meter=candidate;
    const identity=await candidate.open(Number($("baud").value));
    if(id!==generation){await candidate.close().catch(()=>{});return;}
    source="serial";clock=performance.now()/1000;currentMode=null;clearLive();
    setStatus("Conectado",identity,"connected");
    notice("Multímetro identificado. A função atual será lida antes de cada amostra.");
    $("readingLabel").textContent="LEITURA ATUAL";
  }catch(e){
    if(candidate)await candidate.close().catch(()=>{});
    if(id===generation){meter=null;setStatus("Desconectado","OWON XDM");notice(e.message||String(e),true);}
  }finally{
    if(id===generation){connecting=false;updateButtons();if(source==="serial")poll(id);}
  }
}
async function poll(id){
  while(id===generation&&source==="serial"){
    try{
      if(operation){
        const op=operation;
        if(op.type==="mode"){
          await meter.configure(op.mode,op.range);
          currentMode=null;clearLive();notice("Função confirmada pelo multímetro; escala solicitada: "+op.range+".");
        }else{await meter.rate(op.rate);notice("Comando de taxa enviado ao multímetro.");}
        if(id!==generation)return;
        operation=null;updateButtons();
      }
      const reading=await meter.measure();
      if(id!==generation)return;
      ingest(performance.now()/1000-clock,reading);
      await sleep(65);
    }catch(e){
      if(id===generation)await disconnect(e.message||String(e));
      return;
    }
  }
}
function startDemo(){
  const id=++generation;source="demo";demoMode="VDC";currentMode=null;clock=performance.now()/1000;clearLive();
  $("readingLabel").textContent="LEITURA SIMULADA";
  setStatus("Simulação ativa","Dados fictícios · nenhum hardware conectado","demo");
  notice("Modo demonstração. Todas as capturas serão identificadas como simuladas.");
  const tick=()=>{
    if(id!==generation||source!=="demo")return;
    const t=performance.now()/1000-clock,phase=t%5;
    const high=phase>=1&&phase<3.6;
    const amplitude=({VDC:1.8,VAC:12,ADC:.15,AAC:.2,RES:47,CAP:0.000001,FREQ:1000,PER:.001,DIOD:.65,CONT:1.3,TEMP:32})[demoMode];
    const value=high?amplitude*(1+.002*Math.sin(t*30)):0;
    ingest(t,{mode:demoMode,unit:MODES[demoMode].unit,value});
    timer=setTimeout(tick,100);
  };tick();
}
async function disconnect(reason){
  ++generation;const old=meter;meter=null;source=null;connecting=false;closing=true;operation=null;
  clearTimeout(timer);timer=null;cancelActive(reason||"");
  currentMode=null;clearLive();$("liveMode").textContent="—";$("readingLabel").textContent="LEITURA ATUAL";
  setStatus("Desconectado","OWON XDM1041 / XDM1241 / XDM2041 (experimental)");updateButtons();
  try{if(old)await old.close();}catch(e){reason=reason||e.message;}
  closing=false;notice(reason||"Conexão encerrada.",!!reason);updateButtons();renderSession();
}
function setOperation(type){
  if(!source||locked()||busy())return;
  if(type==="mode"){
    const mode=$("mode").value,range=$("range").value;
    if(source==="demo"){demoMode=mode;currentMode=null;clearLive();return;}
    if(["ADC","AAC","RES","CONT","DIOD","CAP"].includes(mode)&&!window.confirm("Confira a conexão das pontas de prova e as condições da placa antes de mudar para "+mode+". Continuar?"))return;
    operation={type,mode,range};
  }else if(source==="serial"){operation={type,rate:$("rate").value};}
  updateButtons();
}
function draw(canvas,points,{triggerLine=false,windowSeconds=null}={}){
  const rect=canvas.getBoundingClientRect();if(rect.width<10||rect.height<10)return;
  const dpr=Math.min(window.devicePixelRatio||1,2),w=Math.round(rect.width),h=Math.round(rect.height);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
  const ctx=canvas.getContext("2d");if(!ctx)return;ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);const L=68,R=w-12,T=16,B=h-32;
  if(R<=L||B<=T)return;
  ctx.font="11px ui-monospace, monospace";ctx.strokeStyle="#243745";ctx.fillStyle="#8da2b2";
  const valid=points.filter(p=>Number.isFinite(p.value));
  if(!valid.length){ctx.fillText("Aguardando amostras…",L,T+20);return;}
  let lo=Infinity,hi=-Infinity;
  for(const p of valid){lo=Math.min(lo,p.value);hi=Math.max(hi,p.value);}
  if(lo===hi){const pad=Math.max(Math.abs(lo)*.02,1e-9);lo-=pad;hi+=pad;}else{const pad=(hi-lo)*.08;lo-=pad;hi+=pad;}
  let xmin=points[0].time_s,xmax=points.at(-1).time_s;
  if(windowSeconds!==null)xmin=Math.max(0,xmax-windowSeconds);
  if(xmin===xmax)xmax=xmin+1;
  const x=t=>L+(t-xmin)/(xmax-xmin)*(R-L),y=v=>B-(v-lo)/(hi-lo)*(B-T);
  ctx.lineWidth=1;ctx.textAlign="right";
  for(let i=0;i<=4;i++){const py=T+(B-T)*i/4;ctx.beginPath();ctx.moveTo(L,py);ctx.lineTo(R,py);ctx.stroke();ctx.fillText(fmt(hi-(hi-lo)*i/4),L-6,py+4);}
  ctx.textAlign="center";
  for(let i=0;i<=5;i++){const px=L+(R-L)*i/5;ctx.beginPath();ctx.moveTo(px,T);ctx.lineTo(px,B);ctx.stroke();ctx.fillText((xmin+(xmax-xmin)*i/5).toFixed(1)+"s",px,B+18);}
  ctx.save();ctx.beginPath();ctx.rect(L,T,R-L,B-T);ctx.clip();
  if(triggerLine&&xmin<=0&&xmax>=0){ctx.strokeStyle="#e5b76e";ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(x(0),T);ctx.lineTo(x(0),B);ctx.stroke();ctx.setLineDash([]);}
  ctx.strokeStyle="#6ee7b7";ctx.fillStyle="#6ee7b7";ctx.lineWidth=1.6;ctx.beginPath();let started=false;
  for(const p of points){if(!Number.isFinite(p.value)){started=false;continue;}if(started)ctx.lineTo(x(p.time_s),y(p.value));else{ctx.moveTo(x(p.time_s),y(p.value));started=true;}}ctx.stroke();
  if(valid.length===1){ctx.beginPath();ctx.arc(x(valid[0].time_s),y(valid[0].value),3,0,Math.PI*2);ctx.fill();}
  ctx.restore();
}
function renderLive(){
  const windowSeconds=Number($("window").value);
  const end=history.at(-1)?.time_s??0;
  const visible=history.filter(p=>end-p.time_s<=windowSeconds),valid=visible.filter(p=>Number.isFinite(p.value));
  let min=Infinity,max=-Infinity,sum=0;
  for(const p of valid){min=Math.min(min,p.value);max=Math.max(max,p.value);sum+=p.value;}
  $("min").textContent=fmt(min);$("max").textContent=fmt(max);$("avg").textContent=fmt(valid.length?sum/valid.length:NaN);$("count").textContent=valid.length;
  const recent=history.filter(p=>end-p.time_s<=5);
  const span=recent.length>1?end-recent[0].time_s:0;
  $("sampleRate").textContent=(span>0?((recent.length-1)/span).toFixed(1):"0")+" amostras/s";
  draw($("liveChart"),visible,{windowSeconds});
}
function renderCapture(){
  const pending=trigger.pending||preview,points=activeTrigger()?trigger.samples:pending?.samples||[];
  draw($("captureChart"),points,{triggerLine:true});
  let summary=pending;
  if(activeTrigger()&&points.length){
    let min=Infinity,max=-Infinity;
    for(const p of points){min=Math.min(min,p.value);max=Math.max(max,p.value);}
    summary={min_value:min,max_value:max,final_value:points.at(-1).value,duration_s:Math.max(0,points.at(-1).time_s)};
  }
  $("capMin").textContent=fmt(summary?.min_value);$("capMax").textContent=fmt(summary?.max_value);
  $("capFinal").textContent=fmt(summary?.final_value);$("capDuration").textContent=summary?summary.duration_s.toFixed(2)+" s":"—";
}
function config(){
  const c={mode:$("condition").value};
  for(const [key,id] of Object.entries({start:"start",stop:"stop",pre:"pre",post:"post",max:"maxTime"}))c[key]=$(id).valueAsNumber;
  return c;
}
function captureName(){
  const name=$("captureName").value.trim();
  if(!name||name.length>128)throw Error("Informe um nome de captura válido.");
  if(session.captures.some(c=>c.capture_name===name)&&!window.confirm("Já existe uma captura confirmada com esse nome. Substituí-la após a confirmação da nova?"))return null;
  return name;
}
function arm(now=false){
  if(!source||!last||locked()||busy())return;
  try{
    const name=captureName();if(!name)return;
    preview=null;selected=session.vregs.includes(name)?name:null;
    if(now){preview=trigger.now(name,last,currentMode,source);notice("Leitura capturada. Confirme ou descarte.");}
    else{trigger.arm(name,config(),currentMode,source);notice("Trigger armado. Aguardando a condição inicial.");}
    renderCapture();renderSession();updateButtons();
  }catch(e){notice(e.message,true);}
}
function saveSession(){
  try{localStorage.setItem(STORAGE,JSON.stringify(session));storageError=false;}
  catch{storageError=true;notice("Não foi possível salvar localmente. Exporte JSON para preservar a sessão.",true);}
}
function choose(name){
  if(locked())return;selected=name;$("captureName").value=name;renderSession();
}
function cell(tr,value){const td=document.createElement("td");td.textContent=value;tr.append(td);return td;}
function action(parent,label,fn,disabled=false){const b=document.createElement("button");b.textContent=label;b.disabled=disabled;b.addEventListener("click",fn);parent.append(b);return b;}
function renderSession(){
  $("progress").textContent=session.captures.length+" capturas · "+session.vregs.filter(v=>session.captures.some(c=>c.capture_name===v)).length+"/"+session.vregs.length+" VREGs";
  $("vregs").replaceChildren();$("captures").replaceChildren();
  for(const name of session.vregs){
    const c=session.captures.find(c=>c.capture_name===name);
    const b=action($("vregs"),name+(c?" · "+fmt(c.final_value)+" "+c.unit:""),()=>choose(name),locked());
    b.classList.toggle("selected",name===selected);b.classList.toggle("done",!!c);
    b.addEventListener("dblclick",()=>{if(!locked()&&source&&last){choose(name);arm(false);}});
  }
  for(const c of session.captures){
    const tr=document.createElement("tr");cell(tr,c.capture_name);cell(tr,fmt(c.min_value)+" "+c.unit);
    cell(tr,fmt(c.max_value)+" "+c.unit);cell(tr,fmt(c.final_value)+" "+c.unit);
    cell(tr,({serial:"Hardware",demo:"Simulação",imported:"Importada"})[c.source]||"Desconhecida");
    const td=cell(tr,"");action(td,"Ver",()=>{preview=c;renderCapture();},locked());
    action(td,"Remover",()=>{if(window.confirm("Remover a captura "+c.capture_name+"?")){session.captures=session.captures.filter(x=>x!==c);if(preview===c)preview=null;saveSession();renderSession();renderCapture();}},locked());
    $("captures").append(tr);
  }
  $("empty").hidden=session.captures.length>0;
  for(const id of ["exportCSV","exportJSON","exportTXT"])$(id).disabled=!session.captures.length;
  updateButtons();
}
function review(which){
  if(trigger.state!=="review")return;
  if(which==="confirm"){
    const c={...trigger.pending,capture_index:session.next++};
    session.captures=session.captures.filter(x=>x.capture_name!==c.capture_name);session.captures.push(c);
    preview=c;trigger.cancel();
    const next=session.vregs.find(n=>!session.captures.some(x=>x.capture_name===n));
    if(next){selected=next;$("captureName").value=next;}
    notice("Captura confirmada.");saveSession();
  }else{trigger.cancel();preview=null;notice(which==="redo"?"Pronto para repetir a captura.":"Captura descartada.");}
  renderSession();renderCapture();updateButtons();
}
function download(filename,content,type){
  const url=URL.createObjectURL(new Blob([content],{type})),a=document.createElement("a");
  a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function safeName(s){return s.replace(/[^a-zA-Z0-9_.-]+/g,"_").slice(0,80)||"voltscope";}
function exportSession(kind){
  const base=safeName(session.session_name),cs=session.captures;
  if(kind==="csv")download(base+".csv","\uFEFF"+sessionCSV(cs),"text/csv;charset=utf-8");
  else if(kind==="json")download(base+".json",JSON.stringify({...session,schema_version:1,created_at:new Date().toISOString()},null,2),"application/json");
  else download(base+".txt","VoltScope Web - "+session.session_name+"\n"+cs.map(c=>[c.capture_name,c.source,"min "+fmt(c.min_value)+" "+c.unit,"max "+fmt(c.max_value)+" "+c.unit,"final "+fmt(c.final_value)+" "+c.unit,c.duration_s.toFixed(3)+" s"].join(" | ")).join("\n"),"text/plain;charset=utf-8");
}
function normalizeSession(data){
  if(!data||typeof data!=="object"||!Array.isArray(data.captures)||data.captures.length>1000)throw Error("Formato de sessão inválido.");
  const vregs=importNames((Array.isArray(data.vregs)?data.vregs:[]).map(v=>typeof v==="string"?v:v?.name||"").join("\n")).filter(n=>n.length<=128).slice(0,1000);
  const captures=[];let total=0,index=0;
  for(const c of data.captures){
    if(typeof c?.capture_name!=="string"||!c.capture_name.trim()||c.capture_name.length>128||!Array.isArray(c.samples)||!c.samples.length||c.samples.length>MAX_SAMPLES)throw Error("Captura inválida no JSON.");
    total+=c.samples.length;if(total>500000)throw Error("Sessão grande demais para esta versão.");
    const samples=c.samples.map(s=>{
      if(typeof s?.unit!=="string"||s.unit.length>20||!Number.isFinite(s.value)||!Number.isFinite(s.time_s))throw Error("Amostra inválida.");
      return {value:s.value,time_s:s.time_s,unit:s.unit};
    });
    const mode=Object.hasOwn(MODES,c.mode)?c.mode:null;
    const original=["serial","demo","imported"].includes(c.source)?c.source:"imported";
    const cap=summarize(c.capture_name,samples,++index,mode,original);
    if(captures.some(x=>x.capture_name===cap.capture_name))throw Error("Nomes de captura duplicados no JSON.");
    captures.push(cap);
  }
  return {session_name:typeof data.session_name==="string"?data.session_name.slice(0,128):"Recording Session",vregs,captures,next:index+1};
}
function installSession(data){session=normalizeSession(data);selected=session.vregs.find(n=>!session.captures.some(c=>c.capture_name===n))||session.vregs[0]||null;$("captureName").value=selected||"VREG_CAPTURE";$("sessionName").value=session.session_name;preview=null;renderSession();renderCapture();}
function init(){
  fillModes();
  try{const data=localStorage.getItem(STORAGE);if(data)installSession(JSON.parse(data));}catch{notice("A sessão local não pôde ser restaurada. Importe um backup JSON.",true);}
  const on=(id,fn,event="click")=>$(id).addEventListener(event,fn);
  on("connect",connect);on("demo",startDemo);on("disconnect",()=>disconnect());
  on("mode",fillRanges,"change");on("applyMode",()=>setOperation("mode"));on("applyRate",()=>setOperation("rate"));
  on("window",renderLive,"change");on("clearGraph",clearLive);
  on("arm",()=>arm(false));on("captureNow",()=>arm(true));
  on("cancel",()=>{trigger.cancel();preview=null;notice("Captura cancelada.");renderSession();renderCapture();});
  for(const id of ["confirm","redo","discard"])on(id,()=>review(id));
  on("manualStart",()=>{if(source&&last&&!locked()){manual={start:last.time_s,name:$("sessionName").value.trim()||"Recording",mode:currentMode,source,samples:[]};manualFinished=null;notice("Gravação contínua iniciada.");renderSession();}});
  on("manualStop",()=>{stopManual();renderSession();});
  on("manualExport",()=>{if(manualFinished)download("voltscope_recording.csv","\uFEFF"+sessionCSV([manualFinished]),"text/csv;charset=utf-8");});
  on("importVregs",()=>{if(locked())return;session.vregs=importNames($("vregPaste").value,session.vregs).filter(n=>n.length<=128).slice(0,1000);$("vregPaste").value="";if(!selected&&session.vregs.length){selected=session.vregs[0];$("captureName").value=selected;}saveSession();renderSession();});
  on("sessionName",()=>{session.session_name=$("sessionName").value.trim()||"Recording Session";saveSession();},"change");
  on("exportCSV",()=>exportSession("csv"));on("exportJSON",()=>exportSession("json"));on("exportTXT",()=>exportSession("txt"));
  on("restore",()=>$("jsonFile").click());
  on("jsonFile",async()=>{const f=$("jsonFile").files[0];$("jsonFile").value="";if(!f||locked())return;if(f.size>30e6){notice("Arquivo muito grande.",true);return;}try{const data=JSON.parse(await f.text());if(locked())return;if(!window.confirm("Substituir a sessão atual pela sessão importada?"))return;installSession(data);notice("Sessão importada.");saveSession();}catch(e){notice(e.message,true);}},"change");
  on("resetSession",()=>{if(locked()||!window.confirm("Criar nova sessão? Exporte a atual antes de continuar."))return;installSession({session_name:"Recording Session",vregs:[],captures:[]});saveSession();});
  on("captureName",()=>{selected=session.vregs.includes($("captureName").value)?$("captureName").value:null;renderSession();},"change");
  window.addEventListener("resize",()=>{renderLive();renderCapture();});
  if(navigator.serial)navigator.serial.addEventListener("disconnect",e=>{if(meter&&e.target===meter.port)disconnect("Multímetro removido.");});
  if("serviceWorker" in navigator&&window.isSecureContext)navigator.serviceWorker.register("./sw.js").catch(()=>{});
  renderSession();renderLive();renderCapture();
}
init();
