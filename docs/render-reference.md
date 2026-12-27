# Render reference: measurements

Numbers and descriptions read from locally installed copies of Total War: Three Kingdoms (3K) and Hearts of Iron IV (HOI4).
Reference only: no game image, model or texture is in this repository, shipped, traced, or given to an image generator.

## Sizes in 3K (metres)
| Thing | Size |
|---|---|
| City wall | 10 high, about 10 thick, segments 24 and 36 long |
| Gate | base 10 high, gatehouse 11 above it |
| Wall tower | about 13.7 above the wall, 22 in all |
| Rural house | 5.8-9.9 high, 7-16 wide |
| Watchtower | 11.3 high |
| Trees (median height) | pine 34, camphor 31, maple 33, ginkgo 37, scholar 25, willow 12, bamboo 13 |

Mature trees are about three times the wall height, so trees taller than the walls are not a scale error.

## Boats in 3K (metres; height includes masts)
| Boat | Length | Beam | Height |
|---|---|---|---|
| Capital ship (Red Cliffs) | 198 | 61 (with oars) | 108 |
| Medium junk | 65 | 22 | 70 |
| Small junk | 45 | 16 | 35 |
| Rowing boat | 10.5 | 3.3 | 2.7 |

Junks are broad (length about 2.8 times the beam) with blunt bow and stern, side platforms amidships, a cabin towards the
stern, and tall, narrow battened sails. The sizes are theatrical: use the proportions, not the metres.

Seen in side, top and end views: dark weathered timber (nearly black-brown), vertical wall boards between heavy
posts that stand up past the rail, small square loopholes, a full-width deck box over a narrower hull, pale grey sails
with 10-14 battens. The rowing boat has a small hipped cabin with a lower gabled part behind it.

## City, bridge and dock sizes (3K, metres)
- Gate: base 36 x 10 x 27 with leaning faces and a tapering timber-framed passage; tower about 20 x 12.
- Straight canal bridge 8 wide; bamboo bridge deck 2.3 wide on trestles. Rural houses 7 x 5 x 6 to 16 x 11 x 9: the roof is
  about half the height.

## What we build (all our own geometry, made in code)
- `kit.ts` gates and bridges, `buildings.ts` houses, 18 plot designs, offices and temple, `boats.ts` ships, boats, docks.
- Houses: full detail to 1.7 units, plainer to 6.5, simple beyond. The river bank rises 1 m in 5, which the docks rely on.
- Draw calls, not pixels or triangles, set the frame time (about 0.03 ms each): merge or instance anything repeated.

## Ground (mean colour, sRGB)
Subtropical grass #49581e / #354422; temperate grass #5d6526 / #485528; forest floor #48422f / #4f4a3f;
dirt #746852 / #655640; mud #5b4e3b / #645741; rock #5e534d; rice paddy #534f32.
The tiles are quiet. Variety comes from a second layer of large, soft patches, and a fine grey grain close up.

## Water
- River sediment colour 18, 21, 14; at Red Cliffs 50, 60, 35; standing water 34, 40, 27 (0-255).
- Two ripple layers moving against each other; strength 0.3 near and 0.1 far on rivers.
- Foam strength 0.05 on rivers, 0.25 at Red Cliffs: torn, stringy foam, not solid bands.

## Light: the subtropical river weather
Sun 23.4 degrees up, colour (1.00, 0.80, 0.73); fog (0.22, 0.46, 0.62), low-lying up to 70 m;
horizon (0.50, 0.60, 0.75); sky (0.15, 0.30, 0.75). Warm low sun against cool blue haze.

## HOI4 battle-plan arrows
Wide root tapering about 3:1 to a slender head; near-black outline about a fifth of the shaft width on each side; fades in
over the first 20% of its length; soft diagonal stripes move along the body only and fade with camera distance;
partly lit by the terrain, with saturation raised by half.

## Scale in BattleViewer (true-scale maps)

One map unit is 100 m. Everything built or grown is 1:1; only the relief is exaggerated, by 1.5.

| Item | Size drawn |
|---|---|
| City wall | 10 m |
| Houses | 10-16 m long |
| Trees | 9-28 m |
| River junk | about 30 m |
| Counterweight trebuchet | about 11 m |
| Foot soldiers | 1.8 m, 1,000 to a block (40 x 25, 1.7 m apart) |

Levels of detail (camera distance in map units): trees 1.6 / 11 / 75, houses 2.2 / 12 / 140, troop blocks 2.6 / 9 / beyond.
Supply boats and unit standards grow with distance so they stay visible from high up.

## How Hearts of Iron IV draws its map arrows

Read from its shader source, described here in words; none of its code or images are used.

- Body and head are separate pieces. The tail fade and moving stripes act on the body only; the head is always solid.
- One mask picks out outline and fill, and a separate pattern is multiplied by the country colour.
- The colour is made half as saturated again, then half painted flat, half lit by the sun.
- The ground's slope nudges the pattern sideways, so the arrow looks laid on the land.
- The stripes run diagonally and weaken as the camera pulls back.
- A selected arrow pulses.
