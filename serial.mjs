import {Lines,parseMode,parseMeasurement,oldFirmware,MODES} from "./core.mjs";

const encoder=new TextEncoder();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export class SerialMeter {
  constructor(port,{timeout=3000}={}){
    this.port=port;this.timeout=timeout;this.running=false;this.opened=false;
    this.pending=null;this.reader=null;this.writer=null;this.failure=null;this.lines=new Lines();
  }
  async open(baudRate=115200){
    await this.port.open({baudRate,dataBits:8,stopBits:1,parity:"none",flowControl:"none"});
    this.opened=true;
    try{
      this.reader=this.port.readable.getReader();
      this.writer=this.port.writable.getWriter();
      this.running=true;
      this.readTask=this.readLoop();
      this.id=await this.query("*IDN?",s=>/^OWON\s*,\s*XDM\d+/i.test(s));
      const model=this.id.split(",")[1]?.trim();
      if(!["XDM1041","XDM1241","XDM2041"].includes(model))throw Error("Modelo não validado nesta versão: "+model);
      this.swap=oldFirmware(this.id);
      this.mode=await this.readMode();
      return this.id;
    }catch(e){await this.close();throw e;}
  }
  async readLoop(){
    const decoder=new TextDecoder();
    try{
      while(this.running){
        const {value,done}=await this.reader.read();
        if(done){if(this.running)this.fail(new Error("Conexão serial encerrada."));break;}
        if(value) for(const line of this.lines.feed(decoder.decode(value,{stream:true}))){
          const p=this.pending;
          if(p && p.accept(line)){this.pending=null;clearTimeout(p.timer);p.resolve(line);}
        }
      }
    }catch(e){if(this.running)this.fail(e);}
  }
  fail(e){
    this.failure=e;this.running=false;
    const p=this.pending;this.pending=null;
    if(p){clearTimeout(p.timer);p.reject(e);}
  }
  async write(cmd){
    if(!this.running)throw this.failure||Error("Multímetro desconectado.");
    if(/[\r\n]/.test(cmd))throw Error("Comando inválido.");
    await this.writer.write(encoder.encode(cmd+"\n"));
  }
  query(cmd,accept){
    if(!this.running||this.pending)return Promise.reject(this.failure||Error("Serial indisponível ou ocupada."));
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>this.fail(Error("Sem resposta a "+cmd+". Reconecte o multímetro.")),this.timeout);
      this.pending={accept,resolve,reject,timer};
      this.write(cmd).catch(e=>this.fail(e));
    });
  }
  async readMode(){
    const line=await this.query("FUNC?",s=>parseMode(s,this.swap)!==null);
    return parseMode(line,this.swap);
  }
  async measure(){
    // Check the front-panel function every cycle so captures do not mix units.
    const mode=await this.readMode();
    const line=await this.query("MEAS?",s=>/^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|OL|OVERLOAD)$/i.test(s));
    this.mode=mode;
    return {mode,value:parseMeasurement(line),unit:MODES[mode].unit};
  }
  async configure(mode,range="AUTO"){
    if(!MODES[mode])throw Error("Modo inválido.");
    const m=MODES[mode];
    if(m.ranges&&!m.ranges.includes(range))throw Error("Escala inválida.");
    await this.write(m.cmd+(m.ranges?" "+range:""));
    await sleep(180);
    const actual=await this.readMode();
    if(actual!==mode)throw Error("Multímetro não confirmou o modo solicitado: "+actual);
    this.mode=actual;return actual;
  }
  async rate(rate){
    if(!["S","M","F"].includes(rate))throw Error("Taxa inválida.");
    await this.write("RATE "+rate);
    await sleep(100);
  }
  async close(){
    this.running=false;
    const p=this.pending;this.pending=null;
    if(p){clearTimeout(p.timer);p.reject(Error("Conexão encerrada."));}
    try{await this.reader?.cancel();}catch{}
    try{await this.readTask;}catch{}
    try{this.reader?.releaseLock();}catch{}
    try{await this.writer?.abort();}catch{}
    try{this.writer?.releaseLock();}catch{}
    if(this.opened){try{await this.port.close();}finally{this.opened=false;}}
  }
}
