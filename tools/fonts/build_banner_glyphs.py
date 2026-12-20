"""Extract period-script glyph outlines for the characters on banners.

The app never ships the fonts: only the outlines of the few characters drawn on banners are
written to app/src/data/banner-glyphs.json (SVG path data, y down, in em units 0..1).

Scripts (see content/credits.json for licences):
  li        漢隸 clerical script  — 教育部標準隸書 (MoeLI 3.0), CC BY-ND 3.0 TW, © 中華民國教育部
  fangsong  Song-print 仿宋     — 朱雀仿宋 Zhuque Fangsong v0.212, SIL OFL 1.1, © TrionesType

Inputs (not committed, see .gitignore): data/raw/fonts/moeli/MoeLI.ttf,
data/raw/fonts/zhuque/ZhuqueFangsong-Regular.ttf.  Run: pixi run glyphs
"""

import json
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[2]
FONTS = {
    "li": ROOT / "data/raw/fonts/moeli/MoeLI.ttf",
    "fangsong": ROOT / "data/raw/fonts/zhuque/ZhuqueFangsong-Regular.ttf",
}
OUT = ROOT / "app/src/data/banner-glyphs.json"


def banner_chars() -> set[str]:
    chars: set[str] = set()
    wars = json.loads((ROOT / "content/wars.json").read_text("utf-8"))
    for w in wars["wars"]:
        for s in w["sides"]:
            c = s.get("banner", {}).get("char")
            if c:
                chars.update(c)
    # battle unit banners carry the first character of the commander (or unit) name
    for f in (ROOT / "content/battles").glob("*/battle.json"):
        b = json.loads(f.read_text("utf-8"))
        for u in b.get("units", []) + b.get("storyOnlyUnits", []):
            name = (u.get("commander") or u["name"])["zh"]
            chars.add(name[0])
    return chars


def outline(font: TTFont, ch: str):
    cmap = font.getBestCmap()
    gname = cmap.get(ord(ch))
    if gname is None:
        return None
    gs = font.getGlyphSet()
    upm = font["head"].unitsPerEm
    asc = font["hhea"].ascent
    desc = -font["hhea"].descent
    em_h = asc + desc
    pen = SVGPathPen(gs, ntos=lambda v: f"{v:.3f}".rstrip("0").rstrip("."))
    # font units (y up, baseline 0) -> em box (y down, top 0, height 1)
    gs[gname].draw(TransformPen(pen, (1 / em_h, 0, 0, -1 / em_h, 0, asc / em_h)))
    return {"d": pen.getCommands(), "adv": round(gs[gname].width / em_h, 4), "upm": upm}


def main() -> None:
    chars = sorted(banner_chars())
    out: dict[str, dict[str, dict]] = {}
    for script, path in FONTS.items():
        font = TTFont(path)
        out[script] = {}
        for ch in chars:
            g = outline(font, ch)
            if g is None:
                print(f"  {script}: no glyph for {ch}")
                continue
            out[script][ch] = {"d": g["d"], "adv": g["adv"]}
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), "utf-8")
    print(f"{len(chars)} characters -> {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} kB): {''.join(chars)}")


if __name__ == "__main__":
    main()
