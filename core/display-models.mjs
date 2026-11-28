const bit=(value,position)=>Boolean(value&(1<<position));
const ascii=value=>value>=32&&value<=126?String.fromCharCode(value):' ';

function lcdCommand(memory,data) {
  if(data===1){memory.ddram={};memory.address=0;memory.start=0;}
  else if(data===2){memory.address=0;memory.start=0;}
  else if((data&0xfc)===4){memory.increment=bit(data,1);memory.autoShift=bit(data,0);}
  else if((data&0xf8)===8)memory.on=bit(data,2);
  else if((data&0xe0)===0x20){memory.width=bit(data,4)?8:4;memory.nibble=null;}
  else if(data&0x80)memory.address=data&0x7f;
}

function writeLCD(memory,read) {
  const e=read('e');
  const previous=memory.e;
  memory.e=e;
  if(!previous||e||read('rw'))return;
  const rs=read('rs');
  const high=Array.from({length:4},(_,i)=>Number(read(`d${i+4}`))<<i).reduce((a,b)=>a|b,0);
  let value=0;
  if(memory.width===8) {
    value=high<<4;
    for(let i=0;i<4;i++)value|=Number(read(`d${i}`))<<i;
  } else if(memory.nibble===null) {
    memory.nibble=high;
    return;
  } else {
    value=(memory.nibble<<4)|high;
    memory.nibble=null;
  }
  if(rs) {
    memory.ddram[memory.address]=ascii(value);
    memory.address=(memory.address+(memory.increment?1:127))%128;
    if(memory.autoShift)memory.start=(memory.start+(memory.increment?1:39))%40;
  } else lcdCommand(memory,value);
}

const commandArguments={0x20:1,0x21:2,0x22:2,0x81:1,0x8d:1,0xa8:1,0xd3:1,0xd5:1,0xd9:1,0xda:1,0xdb:1};

function oledCommand(memory,value) {
  if(memory.command) {
    const {id,args,count}=memory.command;
    args.push(value);
    if(args.length<count)return;
    if(id===0x20)memory.mode=args[0]&3;
    if(id===0x21){memory.colStart=args[0]&127;memory.colEnd=Math.max(memory.colStart,args[1]&127);memory.col=memory.colStart;}
    if(id===0x22){memory.pageStart=args[0]&7;memory.pageEnd=Math.max(memory.pageStart,args[1]&7);memory.page=memory.pageStart;}
    memory.command=null;
    return;
  }
  if(commandArguments[value])memory.command={id:value,args:[],count:commandArguments[value]};
  else if(value===0xae||value===0xaf)memory.on=value===0xaf;
  else if(value===0xa6||value===0xa7)memory.invert=value===0xa7;
  else if((value&0xf8)===0xb0)memory.page=value&7;
  else if((value&0xf0)===0)memory.col=(memory.col&0x70)|(value&15);
  else if((value&0xf0)===0x10)memory.col=(memory.col&15)|((value&7)<<4);
}

function writeOLEDByte(memory,value) {
  const bus=memory.bus;
  if(bus.phase==='address') {
    bus.phase=value===0x78||value===0x7a?'control':'ignore';
  } else if(bus.phase==='control') {
    bus.data=bit(value,6);
    bus.single=bit(value,7);
    bus.phase='payload';
  } else if(bus.phase==='payload') {
    if(bus.data) {
      memory.pixels[memory.page*128+memory.col]=value;
      memory.stale=true;
      if(memory.mode===1) {
        if(++memory.page>memory.pageEnd){memory.page=memory.pageStart;memory.col=memory.col>=memory.colEnd?memory.colStart:memory.col+1;}
      } else if(++memory.col>memory.colEnd) {
        memory.col=memory.colStart;
        if(memory.mode===0)memory.page=memory.page>=memory.pageEnd?memory.pageStart:memory.page+1;
      }
    } else oledCommand(memory,value);
    if(bus.single)bus.phase='control';
  }
}

function writeOLED(memory,read) {
  const scl=read('scl'),sda=read('sda');
  const old=memory.bus;
  if(old.scl&&scl&&old.sda!==sda) {
    old.phase=sda?'idle':'address';
    old.bits=0;old.value=0;
  } else if(!old.scl&&scl&&!['idle','ignore'].includes(old.phase)) {
    // The ninth clock belongs to the acknowledgement slot. This listener only receives data.
    if(old.bits<8){old.value=((old.value<<1)|Number(sda))&255;old.bits++;}
    else {writeOLEDByte(memory,old.value);old.bits=0;old.value=0;}
  }
  old.scl=scl;old.sda=sda;
}

export function stepDisplay(part,values,memory) {
  const {kind,positive,negative}=part.model.analog;
  const n=part.nodes;
  const ground=values[n[negative]]??0;
  const rail=(values[n[positive]]??0)-ground;
  const lcd=kind==='hd44780';
  const active=rail>=(lcd?4.2:2.5)&&rail<=(lcd?5.6:5.5)&&part.connected[positive]&&part.connected[negative];
  if(!active){delete memory.display;return;}
  const read=pin=>part.connected[pin]&&((values[n[pin]]??0)-ground)>=rail*.55;
  if(lcd) {
    const lcdMemory=memory.display??={kind,on:false,e:read('e'),width:8,nibble:null,increment:true,address:0,autoShift:false,ddram:{},start:0};
    writeLCD(lcdMemory,read);
  } else {
    const oled=memory.display??={kind,on:false,invert:false,col:0,page:0,colStart:0,colEnd:127,pageStart:0,pageEnd:7,mode:2,pixels:new Uint8Array(1024),stale:true,bus:{scl:read('scl'),sda:read('sda'),phase:'idle',bits:0,value:0}};
    writeOLED(oled,read);
  }
}

export function displayReadout(memory) {
  const display=memory.display;
  if(!display)return undefined;
  if(display.kind==='hd44780')return {kind:display.kind,on:display.on,lines:[0,64].map(start=>Array.from({length:16},(_,i)=>display.on?display.ddram[start+(display.start+i)%40]??' ':' ').join(''))};
  if(display.stale){display.image=Array.from(display.pixels,value=>value.toString(16).padStart(2,'0')).join('');display.stale=false;}
  return {kind:display.kind,on:display.on,invert:display.invert,pixels:display.image};
}
