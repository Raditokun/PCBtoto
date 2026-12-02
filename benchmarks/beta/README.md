# Beta circuit fixtures

Each fixture is an original exercise written from the natural-language intent in [cases.json](fixtures/cases.json). The CDL is the source of record for component values, polarity, and connectivity. The manifest gives the expected behavior, external drive, analysis settings, and fixed tolerances. Cases are in six groups of five. The first three in each group belong to development. The last two form the 12-case holdout. Keep the raw snapshots when revising the suite.

The exercises use standard circuit topologies and factual device behavior. The CDL and numerical test vectors were authored for this repository. No schematic artwork or source text was copied. The references below are for background and pin verification. OpenStax identifies the license for its book content on its site. Manufacturer materials follow each publisher's terms.

| Group | Reference basis |
| --- | --- |
| Resistive | Kirchhoff's current and voltage laws, equivalent resistance, and bridge balance. [OpenStax Kirchhoff's Rules](https://openstax.org/books/university-physics-volume-2/pages/10-3-kirchhoffs-rules) |
| Reactive | First-order RC response and series RLC impedance. [OpenStax RC circuits](https://openstax.org/books/university-physics-volume-2/pages/10-5-rc-circuits) · [OpenStax series RLC circuits](https://openstax.org/books/university-physics-volume-2/pages/15-3-rlc-series-circuits-with-ac) |
| Semiconductor | Forward-drop approximation, load current, emitter voltage, and emitter-degenerated gain. [Diodes and transistor pinouts in the catalog](../../core/physical.mjs) · [onsemi 2N3904 datasheet](https://www.onsemi.com/pdf/datasheet/2n3904-d.pdf) |
| Op-amp | Negative feedback and resistor ratios with inputs and outputs inside the amplifier range. [TI LM358](https://www.ti.com/product/LM358) |
| Timer | RC charging between internal thresholds, short triggering, reset, and the two independent channels of the NE556. [TI NE555](https://www.ti.com/product/NE555) · [TI NE556](https://www.ti.com/product/NE556) |
| Digital | Boolean truth tables, clocked storage and decoded outputs. [TI SN74HC74](https://www.ti.com/product/SN74HC74) · [TI SN74HC595](https://www.ti.com/product/SN74HC595) · [TI CD4017B](https://www.ti.com/product/CD4017B) |

## Reproduce

```sh
node benchmarks/beta/run.mjs --out .ohmwork/beta-results.json
node benchmarks/beta/run.mjs --case rc-charge --out .ohmwork/beta-rc-charge.json
```

A testbench connects all named inputs to ideal sources with a shared `Return`. A scalar drive is a DC voltage, an array begins with a DC level followed by timed changes in seconds, and an object specifies an AC source. For DC the sample is the operating point. Transient readings use the nearest stored frame. Timer durations use threshold crossings of 2.5 V. Digital edges with timing bounds use the simulator event time. See [the measurement code](circuits.mjs) for the full convention.

## Author from a fresh checkout

Start with the behavior and write expected values or logic states before writing CDL. Find part names, valid properties, and pin names with `node tools/cli.mjs catalog` and use the [CDL reference](../../README.md#cdl-reference). Use `board off`, physical device IDs, and `net GND` at the circuit return. Give external supply and signals input ports and give measured nodes probes or output ports. Preserve the logical source. Place voltage or waveform sources only in a simulation copy and connect all returns.

Import both files through the editor. Select DC, transient, or AC for the simulation copy and check the results against the expected behavior. Generate from the logical source, verify the preview, and reopen the applied project. For a headless logical check, call `parseCDL(source, { logical: true })`; for the CLI, export Project JSON from the editor or use a positioned CDL file. Generation validates the implementation of the logical connections. Checking values, pinout, and behavior determines whether the design itself is correct.
