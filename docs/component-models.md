# Component model guide

Search by part number in **Components**, select a placed part, and open **Part specifications** for the package, supply range, polarity, and manufacturer reference. Pin numbers appear in the **Connections** inspector and are accepted as CDL terminal aliases. The catalog uses the named package and a representative part variant. Compare the order against the exact manufacturer and package suffix before wiring a physical part.

| Group | Catalog coverage |
| --- | --- |
| Gates | `7400`, `7402`, `7404`, `7408`, `7432`, and `7486`, plus the corresponding `74ls`, `74hc`, and `74hct` forms. Use `sn74hc00` for the new breadboard DIP geometry. `74hc00` also accepts its original geometry and aliases. |
| Flip-flops | `7474`, `74hc74`, `74hct74`, `7476`, `74ls76`, and `74hc112`. The modeled D devices sample on the rising edge, the JK devices on the falling edge. Preset and clear are asynchronous. |
| Decoders and displays | `cd4511`, `7447`, `7448`, common-anode `seven_ca`, and common-cathode `seven_cc`. The 7447 outputs sink current when active and are high impedance when inactive. Use one series resistor per segment. |
| Counters | `7490`, `7493`, `cd4017`, and `74hc393`. The 7490 and 7493 expose separate clock pins for their internal sections. Make the external stage connection appropriate for the count sequence you need. |
| Multiplexers and shift registers | `74151`, `74153`, `74157`, `74hc595`, and `74hc165`. The 74HC595 models shift, latch, clear, and output enable separately. |
| Timers | `ne555`, `tlc555`, and `ne556`, with trigger, threshold, control, reset, and discharge terminals. The external R and C connections set the astable or one-shot behavior. |
| Amplifiers and regulators | `lm358`, `lm741`, `7805`, `7812`, and `lm317`. The LM317 model uses the adjustment pin when it is connected. |
| Transistors | `2n3904`, `2n3906`, `bc547b`, and `bc557b` in TO-92. The 2N3904 and 2N3906 entries use E–B–C numbering. The BC547B and BC557B entries use C–B–E numbering. |
| Passives and indicators | Electrolytic, ceramic, and film capacitors, axial and 0603 resistors, 1N4148 and 1N4007 diodes, and 3 mm and 5 mm LEDs. Available component fields include value, tolerance, current, voltage, power, and polarity. |
| Parallel LCD and I²C OLED | `lcd` listens for common HD44780 character writes and commands on a 4- or 8-bit parallel bus. `oled` listens for SSD1306 I²C writes at `0x3C` or `0x3D` and renders display RAM. These models accept wired input signals and timed stimuli. |

Generic gates, flip-flops, counters, displays, and source components remain in the library. Use physical ICs to simulate real supply pins, thresholds, and output loading. Use the generic models for simple logic diagrams.

## Simulation scope

- TTL, LS, HC, HCT, and CD4000-style CMOS use representative voltage thresholds, propagation delays, and load characteristics. Supply disconnect produces `Z` for modeled physical digital outputs. The engine tracks event times separately from scope samples. Flip-flop timing violations mark the affected state `X`. Delay and timing defaults are adjustable approximations for a family, and exact worst-case specifications depend on the manufacturer, supply, temperature, and load.
- The 7476 entry approximates the original master/slave device with falling-edge behavior. The 7476 and 7448 reference links point to datasheets for their compatible LS-series package pinouts. The 7447/7448 entries model their decimal glyphs, blanking, and lamp test. Some non-decimal BCD glyphs are approximations.
- NE555, TLC555, and NE556 use threshold comparators, latches, a discharge switch, and a finite output stage. The analog models omit temperature behavior, detailed IC protection, and frequency-dependent op-amp behavior. The transformer models coupled inductance without a saturation or thermal core model.
- LCD support includes basic command and ASCII character writes. OLED support includes basic addressing, display enable/inversion, and bitmap writes. Busy status, readback, I²C acknowledgements, and device-specific display commands are outside these models.
- The SPICE importer reads diode and bipolar-transistor `.MODEL` statements. Its approximations use selected `IS`, `N`, `RS`, or `BF` parameters. Manufacturer `.SUBCKT` files need a SPICE engine with subcircuit support.
- KiCad import maps supported footprints into editable reference geometry. Pads are represented by circular equivalents, and arbitrary pad shapes, tracks with arcs, and full project or schematic metadata are outside this exchange. The local DRC uses approximate component body envelopes. Copper pours use a bounded clearance grid and remove disconnected islands. Check exact geometry and fabricator rules before manufacture.

## Manufacturer references

- [Texas Instruments SN74HC112](https://www.ti.com/lit/ds/symlink/sn74hc112.pdf) and [SN74HC74](https://www.ti.com/lit/ds/symlink/sn74hc74.pdf) describe physical pin assignments, recommended supply conditions, and timing.
- [Texas Instruments CD4511B](https://www.ti.com/lit/ds/symlink/cd4511b.pdf) and [SN74LS47](https://www.ti.com/lit/ds/symlink/sn74ls47.pdf) show the two decoder output arrangements and display applications.
- [Texas Instruments NE555](https://www.ti.com/lit/ds/symlink/ne555.pdf), [TLC555](https://www.ti.com/lit/ds/symlink/tlc555.pdf), and [NE556](https://www.ti.com/lit/ds/symlink/ne556.pdf) show pin functions and timer applications.
- [Texas Instruments SN74HC595](https://www.ti.com/lit/ds/symlink/sn74hc595.pdf) and [SN74HC165](https://www.ti.com/lit/ds/symlink/sn74hc165.pdf) document the shift and parallel interface signals.
- [ON Semiconductor SN74LS76A](https://www.futurlec.com/Datasheet/74ls/74LS76.pdf) and [Fairchild DM74LS48](https://www.futurlec.com/Datasheet/74ls/74LS48.pdf) datasheets are archived manufacturer copies.
