# BattleViewer 戰史三維

Historic battles in 3D: formations, supply lines and phase-by-phase timelines, in **Traditional Chinese and English**.
Every battle has two modes:

- **History / 史實**: what the sources say, with a confidence badge (sourced / inferred) and citations on every phase.
- **Story / 故事**: how novels, legends and films tell it (e.g. Jin Yong's 神鵰俠侶), clearly marked as fiction, with a "History vs Story" comparison.

v0.1 ships one battle, **襄樊之戰 Siege of Xiangyang–Fancheng (1268–1273)**, with the engine built to grow to any era.

## Run it

Uses [pixi](https://pixi.sh) to pin Node and the Python GIS tools:

```sh
pixi run dev      # http://localhost:5173
pixi run test     # schema + cross-reference checks on all content
pixi run build    # static site in app/dist
```

Deep links: `#/battle/xiangyang?mode=story&phase=2&lang=zh`

## Layout

```
app/                 Vite + React + React Three Fiber
  src/engine/        terrain, formations, History/Story mode resolver (pure, unit-tested)
  src/scene/         3D: terrain & structures, units & banners, supply lines, RTS camera
  src/ui/            home globe + timeline, war pages, battle overlay panels
  src/schema/        zod schemas: the contract for all content
  src/themes.ts      era themes (atlas, ink-wash, parchment, …)
content/
  wars.json          wars → campaigns, regions, globe locations
  battles/<id>/      battle.json (phases, units, supply, story divergences)
  credits.json       every third-party asset with source + licence
```

## Adding a battle

1. Add a campaign to a war in `content/wars.json` (or a new war with `area`, `location`, `theme`).
2. Write `content/battles/<id>/battle.json`. Every text field is `{ "zh": …, "en": … }`.
   Phases are discrete steps (6–12) with unit snapshots; Story phases use `mode: "story"` and may `replacesEventId` a History phase.
3. Register it in `app/src/content/index.ts`, then run `pixi run test`.

## Licences

- Code: MIT (see `LICENSE`).
- Original written content in `content/`: CC BY-SA 4.0.
- Third-party art, fonts and map data: see `content/credits.json` (public-domain artworks; Natural Earth; OFL fonts).
- Story-mode text is original summary written for this project; no novel or film text, art or stills are reproduced.
