# Pitwall visual design system refinement

This Sprint 6 pass refines the existing race workflow, with the dual-car deck as the primary operating surface. The work uses the existing 2022 Monaco and Hungary scenarios and the two user-supplied hero photos.

## Design research

| Reference | Principle applied in Pitwall |
| --- | --- |
| Apple | Borrow the clear display hierarchy of MacBook Pro and the HIG distinction between content surfaces and floating controls. Use solid, quiet telemetry wells and reserve a legible frosted material for transient menus. Keep segmented options aligned and the tyre menu anchored to its trigger. [MacBook Pro](https://www.apple.com/macbook-pro/) · [Materials](https://developer.apple.com/design/human-interface-guidelines/materials) · [Popovers](https://developer.apple.com/design/human-interface-guidelines/popovers) · [Segmented controls](https://developer.apple.com/design/human-interface-guidelines/segmented-controls) |
| Porsche | The 911 GT3 puts a distinctive central rev counter beside quieter supporting readouts and concentrates essential controls around the driver. Pitwall gives the lap counter the strongest telemetry hierarchy and puts pit actions on the same line as the driver's operating state. Porsche's token roles informed the division between surfaces, text, decoration and semantics. [911 GT3 cockpit](https://newsroom.porsche.com/en/press-kits/911-GT3/Cockpit-and-interior.html) · [Porsche Design System color tokens](https://designsystem.porsche.com/v4/tokens/color/) |
| Linear | Reduce the visual weight of support controls and establish a consistent reading order across dense screens. Pitwall uses tonal groups, restrained separators and a consistent header baseline around timing, radio and strategy. [Linear interface refresh](https://linear.app/now/behind-the-latest-design-refresh) · [Layout and density redesign](https://linear.app/now/how-we-redesigned-the-linear-ui) |
| Vercel Geist | Give primary, supporting and destructive actions distinct treatments. Use tabular numerals and align like quantities in timing, inventory and the command deck. [Button](https://vercel.com/geist/button) · [Table](https://vercel.com/geist/table) |
| Nothing | The machined frame and discrete Glyph lights give small functional signals their own visual weight. Pitwall uses short edge marks and small status lights, with diagonal texture concentrated in the lobby heading. [Phone (3)](https://intl.nothing.tech/products/phone-3) |
| Bang & Olufsen | The Beosound Level pairs a warm metallic finish with a dark face and groups frequently used controls on its top surface. Pitwall uses the same material contrast as a principle for the physical-feeling deck and the short travel of a pressed key. [Beosound Level](https://www.bang-olufsen.com/en/us/speakers/beosound-level) · [On-device controls](https://support.bang-olufsen.com/hc/en-us/articles/360055475232-How-can-I-interact-with-Beosound-Level) |

## Four shared tiers

Both [pitwall.css](../../apps/web/src/styles/pitwall.css) and [race-entry.css](../../apps/web/src/styles/race-entry.css) consume [design-tokens.css](../../apps/web/src/styles/design-tokens.css), imported once in `main.tsx`.

| Tier | Tokens and use |
| --- | --- |
| 1. Base surface and material | Carbon canvas `#0B0E13`, recessed instrument wells `#10151D`, raised surfaces `#171D26`, elevated controls `#222B37`. Metal gradients, a 1px inset highlight and soft shadow establish depth. Floating material uses a dark translucent tint and local blur. UI, display and monospace stacks define a common type rhythm. |
| 2. Brand and decoration | Champagne `#FFD778` is the Pitwall signature, supported by pale gold `#FFE8A8` and titanium `#A8BBD3`. Warm and cool radial lights, short highlights and diagonal marks recur across the lobby, briefing, race and dialogs. |
| 3. Control and action | `--action-primary` and dark ink identify `BOX`, `接管策略组` and race resumption. Selected keys sit on a recessed track with an inset edge. Secondary controls use faint raised surfaces and ghost controls rely on labels until hover. Passive values use typography and their existing semantics. Keyboard focus uses a visible outline. Reduced-motion preferences remove entrance and press motion. |
| 4. Motorsport semantics | Compound rings and badges reuse `COMPOUND_META` with S `#EF4444`, M `#EAB308`, H `#E5E7EB`, I `#22C55E`, W `#38BDF8`. Team liveries come from the race observation, and purple/green/yellow sector colors remain in `SEGMENT_COLORS`. FIA flag labels and tones, green DRS, blue ERS, amber/orange fuel and red fuel deficit retain separate roles. |

## Component changes

| Surface | Before | After |
| --- | --- | --- |
| TopControlBar | Menu, toggles, lap and status badges shared similar visual weight. | The lap reads first at 36px. Race clocks and text-led flag/DRS signals share an aligned strip. Menu and assistants recede while playback has a distinct resume action and recessed speed keys. |
| DualCarCommands | Bordered telemetry chips, nested switches and competing colors made the primary action harder to find. | Two equal-width decks separate identity, live ERS/fuel, team order and tyres from the tuning row. Champagne identifies `BOX`. Neutral, blue and amber edge marks distinguish active tyre pace, ERS and fuel modes. Command feedback stays beside its driver. |
| Tyre popover | Five small tiles compressed compound name and stock. | The upward glass menu gives each tyre its own line with the canonical ring, full name, current selection and right-aligned stock. Exhausted sets are dimmed and disabled. Arrow keys, Home/End, Enter and Escape work with trigger focus restoration. |
| Timing, rivals, map, radio and strategy | Nested borders framed rows, tiles and charts, competing with meaningful telemetry colors. | Tonal wells and a small number of dividers separate data groups. The timing rows remain compact, comparison values align, the map and charts recede behind their semantic series, and radio event priority remains on the left rail. The stint history keeps its own scroll region. |
| Lobby, briefing, handoff, menus and settlement | Surface treatments and button styling varied across the race lifecycle. | Hero overlays, card edges, typography and press states share the same visual system. The menus prioritize resumption, with saving, settings and destructive choices visually distinct. The existing launch acknowledgment and race lifecycle use the shared styling. |

The browser checks in [sprint6-browser.mjs](../../tests/e2e/sprint6-browser.mjs) cover both races, desktop lobby with and without a save, mobile entry and race views, tyre colors, disabled inventory, keyboard selection, touch opening and popover bounds.

## Verification

Real Chrome 158 with the production preview.

| Check | Result |
| --- | --- |
| `npm run verify` | Typecheck, boundary checks, 85 tests across 11 files, production build and both licensed scenario validations passed. Vite emitted its bundle-size advisory. |
| `node tests/e2e/sprint6-browser.mjs` | 0 console errors and 0 page errors. At 1280×720, 1366×768, 1440×900 and 1920×1080, lobby document height equaled viewport height in all eight runs, including saves. |
| 1440×900 Pitwall | Monaco and Hungary both measured a 900px document, 20/20 unclipped timing rows, a 100px dock and two 705.5px car decks. Both strategy panels measured 489×736px with matching client and scroll dimensions. The timing tower's final row had 15.9px before the clipping edge. |
| 390×844 Chrome touch viewport | Lobby, both briefings and live Pitwall each measured 390px document scroll width. The tyre popover stayed above its trigger and inside the viewport on desktop and touch. |
| `node tests/e2e/v05-drs-map-browser.mjs` | 0 console errors and 0 page errors. Player and rival DRS opened and closed on both circuits, with zero out-of-zone or missing-map-badge mismatches. |

The nine `vds-*.png` captures in the requested Antigravity scratch directory were visually reviewed. The additional `review-launch-handoff-1440x900.png` and `review-settlement-1440x900.png` capture the engine handoff and a finished race resumed from a valid save. A separate Chrome pass confirmed that switching the strategy detail, compound, plan and pace views preserved the panel bounds, and that the mobile map, timing, strategy and radio tabs each fit the 390px workspace. The release check and final review are with Antigravity.
