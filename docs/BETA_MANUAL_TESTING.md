# Beta physical and usability testing

**Status.** Assembly, measurements, and human usability sessions are pending. The coordinates below come from verified Generate Only layouts.

## Before building

- Use a solderless 170-point breadboard with the usual two banks of five-hole strips and no rails, insulated jumpers, a multimeter, and a 5 V current-limited bench supply. Set the current limit to 25 mA. Use at least ¼ W resistors and capacitors rated at least 10 V. Use a high-impedance scope and a function generator for the RC timing check. Keep mains connections away from the breadboard.
- In the editor, import the linked `.cdl`, select **Generate Breadboard → 170 tie points → Generate Only**, and open **Access points**. Save the applied layout as Project JSON. Use the displayed mappings for the build. If they differ from this table, record the build ID and follow the preview consistently. In a hole address, `@B.` is the board ID.
- Keep power off while seating leads or moving jumpers. Check part values, band or notch orientation, and continuity with power off. The two sides of the center gap are isolated. With no parts powered, check that the supply and return are not shorted. Verify that any grounded instrument return goes to the circuit return.

## Five assemblies

For two-pin resistors and capacitors the table lists `p1/p2`. For the diode, pin 2 is the banded cathode. Orient the NE555 by its pin-1 dot or notch, then check each numbered lead against the preview.

| Circuit and parts | Seats and jumpers | Connections and measurements |
| --- | --- | --- |
| [5 V divider](../benchmarks/beta/fixtures/divider.cdl), two 10 kΩ resistors | RT F1/D1, RB A1/A5. No jumpers. | Connect 5 V to G1 and return to B5. A DC meter from B1 to B5 should read about 2.5 V. Target 2.35–2.65 V. B1 is also the protected Tap junction. |
| [Wheatstone bridge](../benchmarks/beta/fixtures/bridge.cdl), three 1 kΩ and one 1.2 kΩ resistor | RA A1/A5, RB B5/B9, RC D1/F1, RD G1/G5. Jumper E9–F5. | Connect 5 V to B1 and return to A9. Measure H1 relative to C5 with a high-impedance meter. Nominal +0.227 V. Target +0.17 to +0.29 V with 1% resistors. |
| [RC charging](../benchmarks/beta/fixtures/rc-charge.cdl), 10 kΩ and 1 µF nonpolar capacitor | R C5/C1, C B1/B2. No jumpers. | Drive B5 from a 0–5 V square wave at 10 Hz and connect generator and scope returns to D2. Verify the generator amplitude at the board with a high-impedance load. Scope D1 should rise to about 3.16 V 10 ms after a rising edge. Target 2.8–3.5 V with a measured capacitor within ±10%. |
| [Silicon diode](../benchmarks/beta/fixtures/forward-diode.cdl), 1N4148 and 1 kΩ | R C5/C1, D A1/A4. No jumpers. | Connect 5 V to B5 and return to B4. Measure B1 relative to B4. Expect roughly 0.55–0.9 V. Measure the voltage drop across the resistor to infer roughly 4.1–4.5 mA. |
| [NE555 astable](../benchmarks/beta/fixtures/astable.cdl), DIP-8 NE555, 3.3 kΩ, 6.8 kΩ and 100 nF ceramic | U pins 1–8 in E1/E2/E3/E4/F4/F3/F2/F1. RA I6/I2, RB G7/G3, C A2/A1. Jumpers D2–H3, H1–H6, D4–F6, H2–H7. | Connect 5 V to G1 and return to D1. Scope output at D3, and timing capacitor at D2, both relative to D1. Expect about 850 Hz, a high phase near 60%, and timing-capacitor peaks near 1.7 and 3.3 V. Target 700–1000 Hz and distinguish a clipped or flat output from frequency variation. [TI NE555](https://www.ti.com/product/NE555) |

## Assembly log

Fill one row per actual build. Keep original results if you repeat a build after correcting wiring.

| Circuit and build version | Board and supply setting | Part ratings and orientation checked | Measurement point, instrument, actual result | Pass or fail | Problems and reproduction | Project JSON or photo, if shareable |
| --- | --- | --- | --- | --- | --- | --- |
| Pending | | | | | | |

## Volunteer workflow

Ask at least three people to start a new schematic or import coordinate-free CDL, simulate with a driven copy, generate a breadboard, inspect access points, and Apply. Have each person make and undo an edit, recheck, export Project JSON, and open it in another browser profile or computer. At least one person should start from the [CDL reference](../README.md#cdl-reference) and the [fixture instructions](../benchmarks/beta/README.md#author-from-a-fresh-checkout) without coaching or prior chats. Give each person an existing fixture or let them bring a supported circuit.

[Copy the feedback template](BETA_FEEDBACK_TEMPLATE.md). Return anonymized feedback and five completed assembly rows to the owner. A volunteer may contribute both records.
