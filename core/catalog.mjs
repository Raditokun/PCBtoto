import { physicalCatalog } from './physical.mjs';

const pin = (id, x, y, name = id) => ({ id, x, y, name });
const number = (label, value, unit, min, max) => ({ label, value, unit, min, max, kind: 'number' });
const choice = (label, value, options) => ({ label, value, options, kind: 'select' });
const flag = (label, value) => ({ label, value, kind: 'boolean' });
const pair = [pin('p1', -38, 0, 'Pin 1'), pin('p2', 38, 0, 'Pin 2')];
const polar = [pin('anode', -9.5, 22, 'Anode (+)'), pin('cathode', 9.5, 22, 'Cathode (−)')];
const supply = [pin('pos', 38, -17, 'Positive (+)'), pin('neg', 38, 20, 'Negative (−)')];
const gate = [pin('a', -39, -12, 'Input A'), pin('b', -39, 12, 'Input B'), pin('q', 41, 0, 'Output')];
const flip = inputs => [...inputs, pin('clk', -46, 13, 'Clock'), pin('q', 46, -12, 'Q'), pin('nq', 46, 12, 'Q̅')];

function part(name, category, prefix, pins, props, model = 'approximate', footprint = '') {
  return { name, category, prefix, pins, props, model, footprint };
}

export const categories = ['Passive', 'Semiconductors', 'Inputs', 'Sources', 'Logic', 'ICs', 'Boards', 'Outputs', 'Instruments', 'Prototyping', 'Custom'];

export const catalog = {
  resistor: part('Resistor', 'Passive', 'R', pair, { resistance: number('Resistance', 220, 'Ω', 0.001, 1e12), power: number('Power rating', 0.25, 'W', 0.001, 10000), tolerance:number('Tolerance',5,'%',.1,100) }, 'electrical', 'Axial resistor'),
  capacitor: part('Capacitor', 'Passive', 'C', [pin('p1', -9.5, 23, 'Pin 1'), pin('p2', 9.5, 23, 'Pin 2')], { capacitance: number('Capacitance', 100, 'µF', 0.000001, 1e9) }, 'electrical', 'Radial capacitor'),
  inductor: part('Inductor', 'Passive', 'L', pair, { inductance: number('Inductance', 10, 'mH', 0.000001, 1e9) }, 'electrical', 'Axial resistor'),
  potentiometer: part('Potentiometer', 'Passive', 'RV', [pin('a', -19, 26, 'End A'), pin('w', 0, 26, 'Wiper'), pin('b', 19, 26, 'End B')], { resistance: number('Resistance', 10000, 'Ω', 0.01, 1e12), position: number('Wiper position', 0.5, '', 0, 1) }, 'electrical', '3-pin header'),
  transformer: part('Transformer', 'Passive', 'T', [pin('p1', -37, -17), pin('p2', -37, 17), pin('s1', 37, -17), pin('s2', 37, 17)], {}, 'visual'),
  led: part('LED', 'Semiconductors', 'D', polar, { color: choice('LED color', 'red', ['red', 'green', 'blue', 'amber', 'white']), current: number('Max current', 20, 'mA', 0.1, 10000) }, 'approximate', '2-pin LED'),
  diode: part('Diode', 'Semiconductors', 'D', [pin('anode', -38, 0, 'Anode (+)'), pin('cathode', 38, 0, 'Cathode (−)')], { forward: number('Forward knee', 0.7, 'V', 0.01, 20) }, 'approximate', 'Axial resistor'),
  zener: part('Zener diode', 'Semiconductors', 'DZ', [pin('anode', -38, 0, 'Anode (+)'), pin('cathode', 38, 0, 'Cathode (−)')], { forward: number('Forward knee', 0.7, 'V', 0.01, 20), breakdown: number('Breakdown', 5.1, 'V', 0.1, 1000) }, 'approximate', 'Axial resistor'),
  bjt: part('NPN transistor', 'Semiconductors', 'Q', [pin('c', -19, 24, 'Collector'), pin('b', 0, 24, 'Base'), pin('e', 19, 24, 'Emitter')], {}, 'visual', '3-pin header'),
  mosfet: part('N-MOSFET', 'Semiconductors', 'Q', [pin('g', -19, 24, 'Gate'), pin('d', 0, 24, 'Drain'), pin('s', 19, 24, 'Source')], { threshold: number('Gate threshold', 2.5, 'V', 0.1, 50), onResistance: number('On resistance', 0.1, 'Ω', 0.001, 1e6) }, 'approximate', '3-pin header'),
  switch: part('Slide switch', 'Inputs', 'S', [pin('p1', -19, 34, 'Pin 1'), pin('p2', 19, 34, 'Pin 2')], { closed: flag('Closed', true) }, 'electrical', '2-pin header'),
  button: part('Push button', 'Inputs', 'SW', [pin('p1', -19, 25, 'Pin 1'), pin('p2', 19, 25, 'Pin 2')], { closed: flag('Pressed', false) }, 'electrical', '2-pin header'),
  tactile4: {...part('4-pin tactile switch', 'Inputs', 'SW', [
    pin('p1',-19,-9.5,'Contact A1'),pin('p1b',-19,9.5,'Contact A2'),
    pin('p2',19,-9.5,'Contact B1'),pin('p2b',19,9.5,'Contact B2')
  ], {closed:flag('Pressed',false)}, 'electrical', 'Tactile 4-pin grid'),
    primitive:'button',terminalLinks:[['p1','p1b'],['p2','p2b']]},
  sensor: part('Analog sensor', 'Inputs', 'U', supply, { voltage: number('Output voltage', 2.5, 'V', 0, 50) }, 'approximate'),
  keypad: part('Matrix keypad', 'Inputs', 'KP', ['r1','r2','r3','r4','c1','c2','c3','c4'].map((id, i) => pin(id, (i - 3.5) * 11, 29, id.toUpperCase())), {}, 'visual'),
  joystick: part('Joystick', 'Inputs', 'JS', [pin('vcc', -22, 28),pin('gnd', -11, 28),pin('x', 0, 28),pin('y', 11, 28),pin('sw', 22, 28)], {}, 'visual'),
  pulse: part('Pulse generator', 'Sources', 'P', supply, { voltage: number('High voltage', 5, 'V', -1000, 1000), frequency: number('Frequency', 2, 'Hz', 0.01, 100000), duty: number('Duty cycle', 0.5, '', 0.01, 0.99) }, 'electrical', '2-pin header'),
  clock: part('Logic clock', 'Sources', 'CLK', supply, { voltage: number('High voltage', 5, 'V', 0, 15), frequency: number('Frequency', 1, 'Hz', 0.01, 100000), duty: number('Duty cycle', 0.5, '', 0.01, 0.99) }, 'electrical', '2-pin header'),
  voltage: part('DC voltage source', 'Sources', 'V', supply, { voltage: number('Voltage', 5, 'V', -1000, 1000) }, 'electrical', '2-pin header'),
  ac: part('AC voltage source', 'Sources', 'VAC', supply, { amplitude: number('Amplitude', 1, 'V', 0, 1000), frequency: number('Frequency', 50, 'Hz', 0.01, 100000), offset: number('DC offset', 0, 'V', -1000, 1000) }, 'electrical', '2-pin header'),
  ground: part('Ground', 'Sources', 'GND', [pin('gnd', 0, -15, 'Reference')], {}, 'electrical'),
  not: part('NOT gate', 'Logic', 'U', [pin('a', -39, 0, 'Input'), pin('q', 41, 0, 'Output')], {}),
  and: part('AND gate', 'Logic', 'U', gate, {}),
  or: part('OR gate', 'Logic', 'U', gate, {}),
  nand: part('NAND gate', 'Logic', 'U', gate, {}),
  nor: part('NOR gate', 'Logic', 'U', gate, {}),
  xor: part('XOR gate', 'Logic', 'U', gate, {}),
  xnor: part('XNOR gate', 'Logic', 'U', gate, {}),
  dff: part('D flip-flop', 'Logic', 'U', flip([pin('d', -46, -13, 'Data')]), {}),
  jk: part('JK flip-flop', 'Logic', 'U', flip([pin('j', -46, -16, 'J'), pin('k', -46, -2, 'K')]), {}),
  mux: part('2:1 multiplexer', 'Logic', 'U', [...gate, pin('sel', 0, 30, 'Select')], {}),
  decoder: part('2-to-4 decoder', 'Logic', 'U', [pin('a', -40, -10), pin('b', -40, 10), ...[0,1,2,3].map(i => pin(`q${i}`, 43, (i - 1.5) * 12))], {}),
  counter: part('4-bit counter', 'Logic', 'U', [pin('clk', -40, -10, 'Clock'), pin('reset', -40, 10, 'Reset'), ...[0,1,2,3].map(i => pin(`q${i}`, 43, (i - 1.5) * 12))], {}),
  register: part('4-bit register', 'Logic', 'U', [pin('clk', 0, 30, 'Clock'), ...[0,1,2,3].flatMap(i => [pin(`d${i}`, -42, (i - 1.5) * 12), pin(`q${i}`, 42, (i - 1.5) * 12)])], {}),
  timer: part('NE555 timer', 'ICs', 'U', [pin('gnd', -38, -22), pin('trig', -38, -7), pin('out', -38, 7), pin('reset', -38, 22), pin('ctrl', 38, 22), pin('thresh', 38, 7), pin('disch', 38, -7), pin('vcc', 38, -22)], {}, 'visual', 'DIP-8'),
  opamp: part('LM358 op-amp', 'ICs', 'U', [pin('out1', -38, -22), pin('in1n', -38, -7), pin('in1p', -38, 7), pin('vee', -38, 22), pin('in2p', 38, 22), pin('in2n', 38, 7), pin('out2', 38, -7), pin('vcc', 38, -22)], {}, 'visual', 'DIP-8'),
  regulator: part('7805 regulator', 'ICs', 'U', [pin('in', -19, 24, 'Input'), pin('gnd', 0, 24, 'Ground'), pin('out', 19, 24, 'Output')], {}, 'visual', '3-pin header'),
  '74hc00': part('74HC00 quad NAND', 'ICs', 'U', ['1a','1b','1y','2a','2b','2y','gnd','3y','3a','3b','4y','4a','4b','vcc'].map((id, i) => pin(id, i < 7 ? -42 : 42, ((i < 7 ? i : 13-i) - 3) * 9, id.toUpperCase())), {}, 'approximate', 'DIP-14'),
  arduino: part('Arduino Uno R3', 'Boards', 'MCU', [...Array.from({ length: 14 }, (_, i) => pin(`d${i}`, (i - 6.5) * 9, -36, `D${i}`)), ...Array.from({ length: 6 }, (_, i) => pin(`a${i}`, (i - 1) * 9, 36, `A${i}`)), pin('vin', -50, 36, 'VIN'), pin('gnd', -39, 36, 'GND'), pin('v5', -28, 36, '5V'), pin('v3', -17, 36, '3.3V')], {}, 'visual'),
  nano: part('Arduino Nano', 'Boards', 'MCU', ['d1','d0','reset1','gnd1','d2','d3','d4','d5','d6','d7','d8','d9','d10','d11','d12','vin','gnd2','reset2','v5','a7','a6','a5','a4','a3','a2','a1','a0','aref','v3','d13'].map((id,i) => pin(id, (i % 15 - 7) * 7, i < 15 ? -23 : 23, id.toUpperCase())), {}, 'visual'),
  esp32: part('ESP32 DevKit V1 (30)', 'Boards', 'MCU', ['en','vp','vn','gpio34','gpio35','gpio32','gpio33','gpio25','gpio26','gpio27','gpio14','gpio12','gpio13','gnd1','vin','gpio23','gpio22','tx0','rx0','gpio21','gpio19','gpio18','gpio5','gpio17','gpio16','gpio4','gpio2','gpio15','gnd2','v3'].map((id,i) => pin(id, (i % 15 - 7) * 7, i < 15 ? -23 : 23, id.toUpperCase())), {}, 'visual'),
  atmega: part('ATmega328P DIP', 'Boards', 'MCU', ['reset','pd0','pd1','pd2','pd3','pd4','vcc','gnd1','pb6','pb7','pd5','pd6','pd7','pb0','pb1','pb2','pb3','pb4','pb5','avcc','aref','gnd2','pc0','pc1','pc2','pc3','pc4','pc5'].map((id,i) => pin(id, ((i < 14 ? i : 27-i) - 6.5) * 7, i < 14 ? 22 : -22, id.toUpperCase())), {}, 'visual'),
  pico: part('Raspberry Pi Pico', 'Boards', 'MCU', ['gp0','gp1','gnd1','gp2','gp3','gp4','gp5','gnd2','gp6','gp7','gp8','gp9','gnd3','gp10','gp11','gp12','gp13','gnd4','gp14','gp15','gp16','gp17','gnd5','gp18','gp19','gp20','gp21','gnd6','gp22','run','gp26','gp27','agnd','gp28','adc_vref','v3','v3_en','gnd7','vsys','vbus'].map((id,i) => pin(id, ((i < 20 ? i : 39-i) - 9.5) * 5.9, i < 20 ? 23 : -23, id.toUpperCase())), {}, 'visual'),
  seven: part('Seven-segment display', 'Outputs', 'DS', ['e','d','com1','c','dp','b','a','com2','f','g'].map((id,i) => pin(id, (i % 5 - 2) * 11, i < 5 ? 33 : -33, id.toUpperCase())), {}, 'visual'),
  lcd: part('LCD 16×2', 'Outputs', 'LCD', ['vss','vdd','vo','rs','rw','e','d0','d1','d2','d3','d4','d5','d6','d7','a','k'].map((id,i) => pin(id, (i - 7.5) * 7, -27, id.toUpperCase())), {}, 'visual'),
  oled: part('I²C OLED', 'Outputs', 'DS', [pin('gnd', -16, -31), pin('vcc', -5, -31), pin('scl', 6, -31), pin('sda', 17, -31)], {}, 'visual'),
  buzzer: part('Piezo buzzer', 'Outputs', 'BZ', polar, {}, 'visual', '2-pin header'),
  motor: part('DC motor', 'Outputs', 'M', pair, { resistance: number('Winding resistance', 20, 'Ω', 0.01, 1e9) }, 'approximate', '2-pin header'),
  servo: part('RC servo', 'Outputs', 'SV', [pin('gnd', 36, -11), pin('vcc', 36, 0), pin('signal', 36, 11)], {}, 'visual', '3-pin header'),
  relay: part('SPDT relay', 'Outputs', 'K', [pin('coil1', -35, -12), pin('coil2', -35, 12), pin('nc', 35, -17), pin('com', 35, 0), pin('no', 35, 17)], { coil: number('Coil resistance', 70, 'Ω', 0.01, 1e9), threshold: number('Pull-in voltage', 3.5, 'V', 0.1, 1000) }, 'approximate'),
  voltmeter: part('Voltmeter', 'Instruments', 'VM', supply, {}, 'electrical'),
  ammeter: part('Ammeter', 'Instruments', 'AM', supply, {}, 'electrical'),
  multimeter: part('Multimeter', 'Instruments', 'MM', supply, { mode: choice('Mode', 'voltage', ['voltage', 'current']) }, 'electrical'),
  scope: part('Oscilloscope', 'Instruments', 'OSC', supply, {}, 'electrical'),
  analyzer: part('Logic analyzer', 'Instruments', 'LA', [pin('gnd', -30, 22), ...[0,1,2,3].map(i => pin(`d${i}`, -12 + i * 15, 22, `D${i}`))], {}, 'electrical'),
  header: part('3-pin connector', 'Prototyping', 'J', [pin('p1', -19, 0), pin('p2', 0, 0), pin('p3', 19, 0)], {}, 'visual', '3-pin header')
};

// Existing CDL IDs keep their terminal names and geometry.
const legacy555 = catalog.timer;
const legacy358 = catalog.opamp;
const legacy7805 = catalog.regulator;
const legacyHC00 = catalog['74hc00'];
Object.assign(catalog,physicalCatalog);
function upgradeLegacy(legacy, target) {
  return { ...target, ...legacy, model:target.model, props:target.props,
    pins:legacy.pins.map(pin=>({ ...target.pins.find(physical=>physical.id===pin.id),...pin })) };
}
catalog.timer=upgradeLegacy(legacy555,catalog.ne555);
catalog.opamp=upgradeLegacy(legacy358,catalog.lm358);
catalog.regulator={...upgradeLegacy(legacy7805,catalog['7805']),footprint:'TO-220-3'};
catalog.sn74hc00=catalog['74hc00'];
catalog['74hc00']=upgradeLegacy(legacyHC00,catalog['74hc00']);
catalog.bjt={...catalog.bjt,model:'approximate',analog:{kind:'bjt',polarity:'NPN'},props:catalog['2n3904'].props};
catalog.transformer={...catalog.transformer,model:'approximate',analog:{kind:'transformer'},props:{ratio:number('Secondary / primary turns ratio',1,'',.01,100),magnetizing:number('Magnetizing inductance',10,'mH',.01,1e8)}};
for(const id of ['lcd','oled'])catalog[id]={...catalog[id],model:'approximate',analog:{kind:id==='lcd'?'hd44780':'ssd1306',positive:id==='lcd'?'vdd':'vcc',negative:id==='lcd'?'vss':'gnd'},props:{current:number('Powered load',id==='lcd'?2:15,'mA',.01,1000)}};

export const featured = ['resistor', 'capacitor', 'led', 'button', 'voltage', 'arduino', 'potentiometer', 'diode', 'pulse', 'switch', 'inductor', 'ground'];
export const wireColors = { red: '#ef5555', amber: '#f1ae42', green: '#58c383', blue: '#4a9aef', purple: '#ad82fa', white: '#e7e9ef', black: '#323640' };
export const ledColors = { red: '#eb4b47', green: '#4fe181', blue: '#49a6ff', amber: '#ffc257', white: '#f4f7ff' };
export const logicTypes = ['not', 'and', 'or', 'nand', 'nor', 'xor', 'xnor', 'dff', 'jk', 'mux', 'decoder', 'counter', 'register', '74hc00'];
const dip = (count,width = 7.62) => Array.from({length:count},(_,i)=>[i<count/2?0:width,(i<count/2?i:count-1-i)*2.54]);
export const footprints = {
  'Axial resistor': [[0, 0], [7.62, 0]], 'Radial capacitor': [[0, 0], [2.54, 0]], '2-pin LED': [[0, 0], [2.54, 0]],
  '2-pin header': [[0, 0], [2.54, 0]], '3-pin header': [[0, 0], [2.54, 0], [5.08, 0]],
  'Tactile 4-pin grid': [[0,0],[0,2.54],[5.08,0],[5.08,2.54]],
  'DIP-8': [[0,0],[0,2.54],[0,5.08],[0,7.62],[7.62,7.62],[7.62,5.08],[7.62,2.54],[7.62,0]],
  'DIP-14':dip(14),'DIP-16':dip(16),'DIP-20':dip(20),'DIP-28':dip(28,15.24),'DIP-40':dip(40,15.24),
  'Socket DIP-8':dip(8),'Socket DIP-14':dip(14),'Socket DIP-16':dip(16),'Socket DIP-20':dip(20),'Socket DIP-28':dip(28,15.24),'Socket DIP-40':dip(40,15.24),
  'Display-10':dip(10,7.62),'TO-92-3':[[0,0],[2.54,0],[5.08,0]],'TO-220-3':[[0,0],[2.54,0],[5.08,0]],
  'Axial 7.62 mm':[[0,0],[7.62,0]],'Axial 10.16 mm':[[0,0],[10.16,0]],'DO-35':[[0,0],[7.62,0]],'DO-41':[[0,0],[10.16,0]],
  'Radial 2.50 mm':[[0,0],[2.5,0]],'Radial 5.00 mm':[[0,0],[5,0]],'LED 3 mm':[[0,0],[2.54,0]],'LED 5 mm':[[0,0],[2.54,0]],
  'SMD 0603':[[0,0],[1.55,0]],'SMD 0805':[[0,0],[1.9,0]],'SOT-23':[[0,0],[1.9,0],[.95,2.2]],'SOIC-8':[[0,0],[0,1.27],[0,2.54],[0,3.81],[5.4,3.81],[5.4,2.54],[5.4,1.27],[5.4,0]]
};

export const smdFootprints = new Set(['SMD 0603','SMD 0805','SOT-23','SOIC-8']);

export const defaultProps = definition => Object.fromEntries(Object.entries(definition.props).map(([key, field]) => [key, field.value]));
