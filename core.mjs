// VoltScope Web - UPStation Games. SCPI and trigger behavior adapted from
// VoltScope Bench / rusty_meter (Markus Krause, MIT; see LICENSE).
export const MODES = {
  "VDC": {cmd:"CONF:VOLT:DC",unit:"V",func:"VOLT",ranges:["AUTO","50E-3","500E-3","5","50","500","1000"]},
  "VAC": {cmd:"CONF:VOLT:AC",unit:"V",func:"VOLT AC",ranges:["AUTO","500E-3","5","50","500","750"]},
  "ADC": {cmd:"CONF:CURR:DC",unit:"A",func:"CURR",ranges:["AUTO","500E-6","5E-3","50E-3","500E-3","5","10"]},
  "AAC": {cmd:"CONF:CURR:AC",unit:"A",func:"CURR AC",ranges:["AUTO","500E-6","5E-3","50E-3","500E-3","5","10"]},
  "RES": {cmd:"CONF:RES",unit:"Ω",func:"RES",ranges:["AUTO","500","5E3","50E3","500E3","5E6","50E6"]},
  "CAP": {cmd:"CONF:CAP",unit:"F",func:"CAP",ranges:["AUTO","50E-9","500E-9","5E-6","50E-6","500E-6","5E-3","50E-3"]},
  "FREQ": {cmd:"CONF:FREQ",unit:"Hz",func:"FREQ"},
  "PER": {cmd:"CONF:PER",unit:"s",func:"PER"},
  "DIOD": {cmd:"CONF:DIOD",unit:"V",func:"DIOD"},
  "CONT": {cmd:"CONF:CONT",unit:"Ω",func:"CONT"},
  "TEMP": {cmd:"CONF:TEMP:RTD PT100",unit:"°C",func:"TEMP"}
};
export function oldFirmware(id) {
  const [vendor,model,,version=""] = id.split(",").map(x=>x.trim());
  const m = version.match(/^V?(\d+)\.(\d+)\.(\d+)/i);
  return vendor==="OWON" && ["XDM1041","XDM1241"].includes(model) && !!m &&
    (+m[1]<4 || (+m[1]===4 && +m[2]<3));
}
export function parseMode(line, swap=false) {
  const fn = line.trim().replace(/^"|"$/g,"").toUpperCase();
  if(swap && fn==="DIOD") return "CONT";
  if(swap && fn==="CONT") return "DIOD";
  return Object.keys(MODES).find(k=>MODES[k].func===fn) || null;
}
export function parseMeasurement(line) {
  const s=line.trim();
  if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return null;
  const v=Number(s);
  return Number.isFinite(v) && Math.abs(v)<1e30 ? v : null;
}
export class Lines {
  constructor(){this.rest="";}
  feed(chunk){
    this.rest+=chunk;
    const lines=this.rest.split(/\r\n|\n|\r/);
    this.rest=lines.pop();
    if(this.rest.length>16384) throw new Error("Resposta serial sem delimitador.");
    return lines.map(s=>s.trim()).filter(Boolean);
  }
}
export const DEFAULT_TRIGGER={mode:"rising",start:0.2,stop:0.1,pre:0.5,post:0.5,max:10};
export function validateTrigger(c) {
  if(!["rising","falling","absolute"].includes(c.mode) ||
    !["start","stop","pre","post","max"].every(k=>Number.isFinite(c[k])) ||
    c.pre<0 || c.post<0 || c.max<0.1 || c.max>600 || c.pre>60 || c.post>600)
    throw new Error("Configuração de trigger inválida.");
}
export function summarize(name, samples, index=0, mode=null, source="serial") {
  if(!samples.length || samples.some(s=>!Number.isFinite(s.value)||!Number.isFinite(s.time_s)||s.unit!==samples[0].unit))
    throw new Error("Amostras inválidas ou unidades diferentes.");
  let min=Infinity,max=-Infinity,duration=0;
  for(const s of samples){min=Math.min(min,s.value);max=Math.max(max,s.value);duration=Math.max(duration,s.time_s);}
  return {capture_index:index,capture_name:name,unit:samples[0].unit,mode,source,
    min_value:min,max_value:max,final_value:samples.at(-1).value,duration_s:duration,
    samples:samples.map((s,i)=>({sample_index:i,...s}))};
}
export class Trigger {
  constructor(){this.cancel();}
  cancel(){this.state="idle";this.pre=[];this.samples=[];this.pending=null;}
  arm(name,config,mode,source="serial"){
    if(this.state!=="idle") throw new Error("Há uma captura ativa ou pendente.");
    validateTrigger(config);
    if(!name.trim()) throw new Error("Informe o nome da captura.");
    this.name=name.trim();this.config={...config};this.mode=mode;this.source=source;
    this.pre=[];this.samples=[];this.pending=null;this.state="armed";this.zero=null;this.postStart=null;
  }
  now(name,sample,mode,source="serial"){
    if(this.state!=="idle") throw new Error("Há uma captura ativa ou pendente.");
    this.pending=summarize(name,[{time_s:0,value:sample.value,unit:sample.unit}],0,mode,source);
    this.state="review";return this.pending;
  }
  feed(t,value,unit,mode){
    if(!["armed","capturing","post"].includes(this.state)) return null;
    if(mode!==this.mode) throw new Error("Modo de medição alterado durante a captura.");
    if(!Number.isFinite(t)||!Number.isFinite(value)) return null;
    const c=this.config;
    if(this.state==="armed"){
      this.pre.push({time_s:t,value,unit});
      while(this.pre.length && (t-this.pre[0].time_s>c.pre || this.pre.length>100000)) this.pre.shift();
      const hit=c.mode==="rising"?value>c.start:c.mode==="falling"?value<c.start:Math.abs(value)>Math.abs(c.start);
      if(hit){
        this.zero=t;this.samples=this.pre.map(s=>({...s,time_s:s.time_s-t}));this.pre=[];
        this.state="capturing";
      }
      return null;
    }
    this.samples.push({time_s:t-this.zero,value,unit});
    if(t-this.zero>=c.max || this.samples.length>=100000) return this.finish();
    if(this.state==="capturing" && Math.abs(value)<=Math.abs(c.stop)){
      this.state="post";this.postStart=t;
    }
    if(this.state==="post" && t-this.postStart>=c.post) return this.finish();
    return null;
  }
  finish(){
    if(!this.samples.length) throw new Error("Nenhuma amostra capturada.");
    this.pending=summarize(this.name,this.samples,0,this.mode,this.source);
    this.state="review";return this.pending;
  }
}
export function importNames(text,existing=[]){
  return [...new Set([...existing,...text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)])];
}
export function sessionCSV(captures){
  const header=["capture_index","capture_name","row_type","sample_index","time_s","value","unit","min_value","max_value","final_value","duration_s","source","mode"];
  const escape=x=>{
    let s=String(x??"");
    if(typeof x==="string" && /^[\s]*[=+\-@]/.test(s)) s="'"+s;
    return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
  };
  const rows=[header];
  for(const c of captures){
    rows.push([c.capture_index,c.capture_name,"summary","","","",c.unit,c.min_value,c.max_value,c.final_value,c.duration_s,c.source,c.mode]);
    for(const s of c.samples) rows.push([c.capture_index,c.capture_name,"sample",s.sample_index,s.time_s,s.value,s.unit,"","","","",c.source,c.mode]);
  }
  return rows.map(r=>r.map(escape).join(",")).join("\r\n")+"\r\n";
}
