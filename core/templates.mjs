import { parseCDL } from './project.mjs';

const blink = `circuit "LED Blink Circuit"
board on

# Components
part P1 pulse at 228 266 voltage=5
part R1 resistor at 380 198 resistance=220
part D1 led at 503.5 210 color=red
part S1 switch at 608 286

# Connections
wire P1.pos @D10 color=red via=266,220;317,220
wire @D14 @E18 color=amber via=418,259;472,259
wire @E19 @F23 color=green via=513,274;589,274
wire @H25 @H6 color=blue via=627,351;266,351
probe "LED forward voltage" D1.anode D1.cathode
port output "LED drive" D1.anode

sim duration=2 step=0.01
`;

const rc = `circuit "RC Low-Pass Filter"
board off

part V1 ac at 225 240 amplitude=5 frequency=10 offset=0
part R1 resistor at 420 190 resistance=1000
part C1 capacitor at 555 246 capacitance=10
part GND1 ground at 425 340
wire V1.pos R1.p1 color=red
wire R1.p2 C1.p1 color=green
wire C1.p2 GND1.gnd color=blue
wire V1.neg GND1.gnd color=blue
probe "Filter output" C1.p1 C1.p2
port input "Input" V1.pos
port output "Output" C1.p1
sim duration=0.25 step=0.001
`;

const counter = `circuit "4-Bit Ripple Counter"
board off

part V1 voltage at 152 142 voltage=5
part CLK1 clock at 152 272 frequency=1
part GND1 ground at 235 416
module Bit resistance=220
  part U jk at 0 0
  part R resistor at 0 88 resistance=$resistance
  part D led at 0 151 color=green
  wire U.q R.p1 color=amber
  wire R.p2 D.anode color=green
end
use Bit B0 at 325 192
use Bit B1 at 470 192
use Bit B2 at 615 192
use Bit B3 at 760 192
wire V1.neg GND1.gnd color=blue
wire CLK1.neg GND1.gnd color=blue
wire CLK1.pos B0-U.clk color=purple
wire B0-U.q B1-U.clk color=purple
wire B1-U.q B2-U.clk color=purple
wire B2-U.q B3-U.clk color=purple
${[0,1,2,3].map(i => `wire V1.pos B${i}-U.j color=red\nwire V1.pos B${i}-U.k color=red\nwire B${i}-D.cathode GND1.gnd color=blue\nprobe "Q${i}" B${i}-U.q\nport output "Bit ${i}" B${i}-U.q`).join('\n')}
sim duration=16 step=0.05
`;

export const templates = {
  blink: { name: 'LED Blink Circuit', description: 'A pulsed LED with a current-limiting resistor and slide switch.', source: blink },
  rc: { name: 'RC Low-Pass Filter', description: 'A first-order RC filter with a measurable cutoff frequency.', source: rc },
  counter: { name: '4-Bit Ripple Counter', description: 'Four JK flip-flops with LEDs and an adjustable clock.', source: counter }
};

export function fromTemplate(key) {
  if (!Object.hasOwn(templates, key)) throw new Error(`Unknown template ${key}`);
  return parseCDL(templates[key].source);
}
