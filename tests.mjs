import test from "node:test";
import assert from "node:assert/strict";
import {MODES,oldFirmware,parseMode,parseMeasurement,Lines,Trigger,DEFAULT_TRIGGER,validateTrigger,importNames,sessionCSV} from "./core.mjs";
import {SerialMeter} from "./serial.mjs";

test("SCPI parser and firmware workaround",()=>{
 assert.equal(parseMode('"VOLT AC"'),"VAC");
 assert.equal(parseMode("DIOD",true),"CONT");
 assert.equal(parseMode("CONT",true),"DIOD");
 assert.equal(oldFirmware("OWON,XDM1241,SN,V4.2.0"),true);
 assert.equal(oldFirmware("OWON,XDM1241,SN,V4.3.0"),false);
 assert.equal(parseMeasurement("1.234E-3"),0.001234);
 for(const s of ["OL","9.9E37","NaN","Infinity","1.2 V",""])assert.equal(parseMeasurement(s),null);
});
test("fragmented serial response",()=>{
 const p=new Lines();
 assert.deepEqual(p.feed("1.2"),[]);
 assert.deepEqual(p.feed("3\r"),["1.23"]);
 assert.deepEqual(p.feed("\n4\r\n5\n"),["4","5"]);
});
test("trigger pre/post buffers and summary",()=>{
 const t=new Trigger();t.arm("1V8",DEFAULT_TRIGGER,"VDC","demo");
 for(const [time,value] of [[0,0],[.3,0],[.6,1.8],[.8,1.7],[1,0],[1.6,0]])t.feed(time,value,"V","VDC");
 assert.equal(t.state,"review");assert.equal(t.pending.max_value,1.8);
 assert.equal(t.pending.final_value,0);assert.equal(t.pending.source,"demo");
 assert.ok(t.pending.samples[0].time_s<0);
 assert.equal(t.pending.samples.find(s=>s.time_s===0).value,1.8);
 assert.throws(()=>t.arm("another",DEFAULT_TRIGGER,"VDC"));
});
test("trigger max duration, modes, mode change and invalid config",()=>{
 const t=new Trigger();
 for(const [mode,value] of [["rising",1],["falling",-1],["absolute",-1]]){
  t.arm("test",{...DEFAULT_TRIGGER,mode,max:.2},"VDC");
  t.feed(0,value,"V","VDC");t.feed(.3,value,"V","VDC");
  assert.equal(t.state,"review");t.cancel();
 }
 assert.throws(()=>validateTrigger({...DEFAULT_TRIGGER,max:0}));
 t.arm("rail",DEFAULT_TRIGGER,"VDC");
 assert.throws(()=>t.feed(0,1,"A","ADC"));t.cancel();
 assert.equal(t.now("rail",{value:1.8,unit:"V"},"VDC","demo").samples.length,1);
});
test("VREG deduplication and CSV escaping",()=>{
 assert.deepEqual(importNames("A\nB\nA",["A"]),["A","B"]);
 const t=new Trigger();t.now('=cmd',{value:1,unit:"V"},"VDC","demo");
 assert.ok(sessionCSV([t.pending]).includes("'=cmd"));
 assert.ok(sessionCSV([t.pending]).includes("demo"));
});
function fakePort({noMeasure=false}={}){
 let controller;const encoder=new TextEncoder(),decoder=new TextDecoder();
 let mode="VOLT";const commands=[];
 const port={
  async open(options){port.options=options;port.readable=new ReadableStream({start(c){controller=c;}});
   port.writable=new WritableStream({write(bytes){const cmd=decoder.decode(bytes).trim();commands.push(cmd);
    let response=null;
    if(cmd==="*IDN?")response="OWON,XDM1241,TEST,V4.3.0";
    if(cmd==="FUNC?")response='"'+mode+'"';
    if(cmd==="MEAS?"&&!noMeasure)response="1.8000E+0";
    if(cmd.startsWith("CONF:VOLT:AC"))mode="VOLT AC";
    if(response!==null){const mid=Math.floor(response.length/2);controller.enqueue(encoder.encode(response.slice(0,mid)));controller.enqueue(encoder.encode(response.slice(mid)+"\r\n"));}
   }});
  },
  async close(){port.closed=true;}
 };
 return {port,commands};
}
test("mocked serial identify, mode, fragmented measurements, configure, rate and close",async()=>{
 const {port,commands}=fakePort();const m=new SerialMeter(port,{timeout:500});
 await m.open();assert.equal(port.options.baudRate,115200);assert.equal(port.options.dataBits,8);
 assert.deepEqual(await m.measure(),{mode:"VDC",value:1.8,unit:"V"});
 assert.equal(await m.configure("VAC","5"),"VAC");await m.rate("F");
 assert.deepEqual(await m.measure(),{mode:"VAC",value:1.8,unit:"V"});
 assert.ok(commands.includes("CONF:VOLT:AC 5"));assert.ok(commands.includes("RATE F"));
 await m.close();assert.equal(port.closed,true);
});
test("mocked serial timeout stops acquisition",async()=>{
 const {port}=fakePort({noMeasure:true});const m=new SerialMeter(port,{timeout:50});
 await m.open();await assert.rejects(m.measure(),/Sem resposta/);assert.equal(m.running,false);await m.close();
});
