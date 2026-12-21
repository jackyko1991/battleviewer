# 襄樊之戰 — scene research (terrain, troops, strategic map)

Status: **draft, web research pass 1 (2026-12-20)**. Extends `research.md`; does not repeat its checklist.

Legend: **C** = confirmed in a primary text (quote given) · **R** = scholarly reconstruction / derived by us · **U** = uncertain, needs checking.

Main primary texts used (all on Chinese Wikisource, public domain):

| Short | Text | URL |
|---|---|---|
| 元128 | 《元史》卷128 阿朮傳、阿里海牙傳 | https://zh.wikisource.org/wiki/元史/卷128 |
| 元155 | 《元史》卷155 史天澤傳 | https://zh.wikisource.org/wiki/元史/卷155 |
| 元156 | 《元史》卷156 張弘範傳 | https://zh.wikisource.org/wiki/元史/卷156 |
| 元161 | 《元史》卷161 劉整傳 | https://zh.wikisource.org/wiki/元史/卷161 |
| 元203 | 《元史》卷203 工藝傳：阿老瓦丁、亦思馬因 | https://zh.wikisource.org/wiki/元史/卷203 |
| 元7 | 《元史》卷7 世祖本紀四（至元七–九年） | https://zh.wikisource.org/wiki/元史/卷007 |
| 元98 | 《元史》卷98 兵志一 | https://zh.wikisource.org/wiki/元史/卷098 |
| 宋46 | 《宋史》卷46 度宗本紀 | https://zh.wikisource.org/zh-hant/宋史/卷046 |
| 宋197 | 《宋史》卷197 兵志十一（器甲之制） | https://zh.wikisource.org/wiki/宋史/卷197 |
| 宋416 | 《宋史》卷416 余玠傳 | https://zh.wikisource.org/wiki/宋史/卷416 |
| 宋450 | 《宋史》卷450 忠義傳五：張順、張貴、范天順、牛富 | https://zh.wikisource.org/wiki/宋史/卷450 |
| 續179 | 《續資治通鑑》卷179（咸淳五–八年） | https://zh.wikisource.org/wiki/續資治通鑑/卷179 |
| 守城錄 | 趙萬年《襄陽守城錄》— **about the 1206–07 Jin siege (開禧), not 1268–73** | https://zh.wikisource.org/wiki/襄陽守城錄 |

Notes on the brief:
- **呂文煥 has no biography in 《宋史》** (he surrendered). His acts appear in 宋46 (「呂文煥以襄陽府歸大元」, 咸淳九年二月), 續179, and the Yuan biographies. **C**
- 「回回砲」 as a word appears in 宋197 (咸淳九年) and 元7 (「回回亦思馬因」造巨石砲, 至元九年十一月); 元128 just says 「新礮法」/「礮」. **C**
- ctext.org now blocks automated reading; all quotes below were checked on Wikisource.

---

## 1. Landscape & geography (for the 3D terrain)

### 1.1 Reference points (OpenStreetMap / Nominatim) → our map frame

Frame: origin = bridge mid-river, taken at **32.0285 N, 112.1430 E** (R: between 臨漢門 and the Fancheng waterfront). 1 unit = 100 m, x = east, z = south. 1 unit ≈ 0.000902° lat, ≈ 0.001059° lon.

| Place | lat, lon (OSM) | x, z (units) | Dist. from origin | Status / note |
|---|---|---|---|---|
| 襄陽 centre (昭明台 drum tower) | 32.0203, 112.1452 | 2, 9 | 0.9 km S | C (modern position; Song centre was similar, see 1.3) |
| 臨漢門 (small north gate, on the river face) | 32.0251, 112.1415 | −1, 4 | 0.4 km | C |
| 樊城 waterfront (米公祠) | 32.0323, 112.1397 | −3, −4 | 0.5 km N | C; Fancheng centre itself is **U** — put it at about (−2, −10) |
| 真武山 (peak) | 32.0055, 112.1267 | −15, 26 | 3.0 km SSW | C |
| 虎頭山 (peak) | 31.9920, 112.1270 | −15, 40 | 4.3 km SSW | C |
| 峴山 (岘山路; old 峴首山 is "城東南五里") | ≈31.980, 112.163 | ≈19, 54 | ≈5.7 km SSE | R (the OSM point is a road, not the summit) |
| 萬山 (萬山梅花園, south bank) | 32.0099, 112.0886 | −51, 21 | 5.5 km WSW | R (no summit point in OSM) |
| 鹿門山 (summit area) | 31.9679, 112.2726 | 122, 67 | 14 km SE | C; the fort was at its foot by the Han, ≈ (100–115, 55–65) **R** |
| 魚梁洲 (island centre) | 32.0485, 112.1979 | 52, −22 | 5.6 km ENE | C (today 17.55 km² **U**) |
| 唐白河 lower reach (OSM centroid, not the mouth) | 32.1386, 112.3007 | 149, −122 | — | The mouth is S/SW of here, near 魚梁洲/張灣. Mouth ≈ (60–80, −30 to −45) **U** |
| 古隆中 (for scale only) | 31.9967, 112.0204 | −116, 35 | 12 km W | C |

Sources: https://nominatim.openstreetmap.org (queries 臨漢門, 昭明台, 真武山, 虎頭山, 鹿門山, 魚梁洲, 唐白河, 米公祠, 隆中, 萬山). The "岘山 is the collective name for the hills south of the city: 岘首山, 鳳凰山, 虎頭山, 真武山, 羊祜山, 萬山…" claim comes from a Xinhua feature (https://www.news.cn/local/20250108/91f8ab45879a451086575bcd4fcf1642/c.html, "襄陽城南諸山的總稱") and a ThePaper local article (https://www.thepaper.cn/newsDetail_forward_24398732). **C (modern usage)**. 羊祜山 is one ridge in this group, SW of the city between 真武山 and 峴首山. There is no OSM point for it, so it is **U**.

Heights: the 峴山 group is low, roughly 100–250 m above sea level against a valley floor of about 60–70 m. 鹿門山 reaches about 300 m. Both figures are **U**: no source quoted them. Take real relief from the DEM (1.5) instead of guessing.

### 1.2 Han River (漢水 / 襄江)

| Item | Finding | Status / source |
|---|---|---|
| Course | Flows W→E past the **north** face of Xiangyang (「襄陽城北以漢水為池」), splits around 魚梁洲 to the ENE, takes in the 唐白河 (白河), then bends S/SE past 峴山 (east foot "東臨漢水") with 鹿門山 across on the east bank. | C (Xinhua 2025, above). The direction of the downstream bend is **R** (OSM) |
| Shoals | 「襄江多灘磧」: the river had many shoals and gravel bars (1206). Relevant for 灌子灘, 湍灘, 磨洪灘 | C, 守城錄 (1206–07 siege) |
| 13th c. vs today | The Han **moved north in early Hongwu (Ming, late 14th c.)**. The NE corner of the wall was then extended. So in 1268 the river ran closer to the north wall, and the NE "bulge" of today's wall did not exist. | C, zh.wikipedia 襄陽城牆 (https://zh.wikipedia.org/wiki/襄阳城墙). Exact Song-era channel **U** |
| Modern changes | Upstream 丹江口 reservoir (1960s–70s) and downstream 崔家營 navigation dam (c. 2010) regulate the river; today's broad, lake-like stretch at the city is partly impounded | R (general knowledge, not re-verified here). **Don't copy today's water surface 1:1** |
| Width | No 13th-c. figure found. Today the gap between 臨漢門 and the Fancheng waterfront is ≈ 800 m bank to bank. Suggest a 13th-c. low-water channel of **4–6 units** with sand bars, and up to ≈ 8 units in flood | R/U |
| Mongol river works | A solid platform in midstream, 1270: 「築實心臺于漢水中流，上置弩砲，下為石囤五，以扼敵船」 | C, 元161 (至元七年三月) |
| | A platform in the Han linked to the riverside forts, 1268: 「繼又築臺漢水中，與夾江堡相應」 | C, 元128 阿朮傳 (至元五年) |
| | Iron cables and stakes across the river, 1272: 「斷鐵縆攢杙數百」; 「水路連鎖數十里，列撒星樁，雖魚蝦不得度」 | C, 宋450 張順／張貴傳 |
| Floating bridge | 「中造浮梁，以通援兵，樊恃此為固。」 Aju cut the wooden piles with saws and the chains with axes, then burned it (late 1272 / 至元九年末). Its exact position is not given: putting it on the shortest crossing between 臨漢門 and Fancheng is **R** | C, 元128 阿朮傳; also 阿里海牙傳 「宋兵為浮橋以通襄陽之援，阿里海牙發水軍焚其橋」 |
| 魚梁洲 | Exists by name since antiquity (Han–Tang poems). Its 13th-c. shape and size are unknown, and it is formed by 漢水 + 唐白河 + 小清河 alluvium | U (modern sources: ifeng/163 local news) |

### 1.3 Xiangyang city: walls and moat

| Item | Finding | Status / source |
|---|---|---|
| Perimeter in 1206 | 「府城周圍共九里三百四十一步」 = 3,581 步 × ≈1.55 m (Song 步 = 5 尺 ≈ 0.31 m) ≈ **5.5–5.7 km** | C (quote, 守城錄 — 1206), R (conversion). Best figure available for the Song city |
| Perimeter today | 7.3 km (Xinhua). zh.wikipedia gives sides of E 2.2, W 1.6, S 1.4, N 2.4 km (these add up to 7.6, so the figures conflict). Area 2.5 km² | C (modern, Ming wall) |
| Height and thickness | Today: about 8.5 m high (zh.wikipedia), max 10.8 m (Ctrip), 5–15 m thick. No Song figure found; **use 8–10 m** | C (modern) / U (Song) |
| Construction | Southern Song rebuilt it as a **brick-faced city** (「南宋修建砖城」) and replaced straight gates with **瓮城 barbicans**. Rammed-earth core | C, Xinhua 2025; zh.wikipedia |
| Outer works | **羊馬牆** (low outer wall) plus a water moat. The moat was kept full with waterwheels in 1206 | C, 守城錄 (1206) |
| Shape | A roughly rectangular city, **longer E–W**. The north wall follows the river. Today's NE corner is a Ming extension, so the Song outline was more compact. The NW corner is **夫人城**, a projecting bastion named after the Eastern Jin defender 韓夫人 (379). Model the Song city as about **20 × 13 units**, not the 22 × 16 used now | R/U (the shape is our reconstruction from the 5.5 km perimeter, Ming changes and today's plan) |
| Gates (Ming names) | E 陽春, S 文昌, W 西成, N 拱宸 (大北門), N 臨漢 (小北門, still standing), NE 震華 (長門) | C (Ming/Qing names, zh.wikipedia); the Song gate set is **U** |
| Moat (護城河) | E, S and W sides only, **130–250 m wide** (Xinhua). Others give an average of 180 m and a maximum of 250 m (Ctrip/Qunar). Andrade (2016) says the defenders widened it to ~150 m to keep siege engines back | C (modern width) / U (13th-c. width; tourist "widest in Asia" claims are unsourced) |
| Population | Twin cities ≈ 200,000 people; walls "nearly 5 km" | U, Atwood, *Encyclopedia of Mongolia*, p. 592 (via en.wikipedia) |

Map suggestion **R**: north wall at z ≈ +3 to +4; city centre (2, 10); E–W extent x ≈ −9…+11; south wall z ≈ 17. Moat ring of 13–25 m width (1.3–2.5 units) on E/S/W; the river is the north moat. 夫人城 bastion at the NW corner, around (−9, 4).

### 1.4 Fancheng

| Item | Finding | Status |
|---|---|---|
| Position | North bank, directly opposite Xiangyang | C (en.wikipedia Fancheng) |
| Walls | **Two lines**: an outer suburb wall 外郛 (broken 至元九年三月) and an inner city 內城. Mongols then built a further ring 「增築重圍」 | C, 元7, 元128 阿朮傳 (「破樊城外郛，增築重圍以逼之」), 續179 |
| Size | No Song figure found. Clearly smaller than Xiangyang; historically a long strip of market town along the bank. Model the inner city at about **10 × 7 units** with an outer 外郛 around it | U, needs 《光緒襄陽府志》 (not found online in this pass) |
| Fall | 咸淳九年正月 (Jan–Feb 1273), after the trebuchets were used; the city was sacked (「屠之」) | C, 宋46, 元161 |

### 1.5 Mongol ring of forts (實心圍城)

| Work | Date | Location (our frame) | Source / status |
|---|---|---|---|
| 白河口 / 白河城 | 1268 (Aju pointed it out in 1267; built 咸淳四年九月) | At the 唐白河–Han confluence, NE/E of Fancheng, ≈ (60–80, −30…−45) | C: 「若築壘於此，襄陽糧道可斷也」 (元128), 「大元兵築白河城，始圍襄、樊」 (宋46); position **U** |
| 鹿門堡 | 1268–69 (宋46: 咸淳五年三月 「城鹿門」) | Foot of 鹿門山, east bank, ≈ (100–115, 55–65), about 12–14 km SE | C (元161 「城鹿門堡及白河口」); position **R** |
| 新城 (and other 堡) | 1268 | U: name only (元128 「築鹿門、新城等堡」) | C name / U place |
| 圜城 / 環城 encircling wall | 1269–70 (元7 至元七年八月 「築環城以逼襄陽」) | Ring around Xiangyang beyond the moat | C |
| 長圍: 萬山 – 百丈山 – 楚山 – 鹿門 | 1269 (史天澤) | A long arc from 萬山 (W) across the southern hills to 鹿門 (SE) | C: 「乃築長圍，起萬山，包百丈、楚山，盡鹿門，以絕之」 (元128 阿里海牙傳); 續179 「天澤築長圍，起萬山，包百丈山，令南、北不相通」. 百丈山 and 楚山 positions **U** (S/SW hills) |
| 一字城 on 峴山 and 虎頭山 | 1269 | A straight wall linking the forts on the 峴山–虎頭山 ridge south of the city, ≈ from (−15, 40) to (19, 54) | C: 「又築峴山、虎頭山為一字城，聯亙諸堡，為久駐計」 (續179); 張弘範 「八年，築一字城逼襄陽」 (元156) |
| 萬山堡 | 1270 (張弘範 moved there with 1,000 men) | ≈ (−50, 20) | C: 「宜城萬山以斷其西，柵灌子灘以絕其東」 (元156) |
| 灌子灘 stockade | 1270 | East of the cities on the Han, downstream: **U**; ≈ (40–60, 0–20) | C (name); position U |
| 實心臺 in midstream | 1270 | In the Han; site unknown, probably downstream between the cities and 白河口 | C (元161) |
| 外圍 (outer ring) | 1270 (至元七年八月) | — | C 「復築外圍，以遏敵援」 (元161) |
| 百丈山營 | 1271 | S hills | C (續179) |

### 1.6 Battle places on the river

| Name | Event | Source |
|---|---|---|
| 赤灘圃 | 張世傑's relief with land and river forces, 咸淳五年三月 (1269) | 宋46, C |
| 虎尾洲 | 夏貴 defeated by 萬戶 解汝楫, 咸淳五年七月 (1269); 「戰艦五十艘皆沒」 | 續179, C |
| 灌子灘 | 范文虎 defeated, fled by light boat (1269) | 續179, C |
| 湍灘 | 范文虎 defeated, 咸淳七年四月 (1271); 來興國 beaten here, July 1271 (「殺傷二千餘人」) | 續179, C |
| 鹿門 | 范文虎 「將衛卒及兩淮舟師十萬進至鹿門」 June 1271; routed | 續179; 元7 (「舟師十萬…奪戰船百餘艘」), C |
| 清泥河 → 團山 → 高頭港 → 磨洪灘 → 襄陽 | 張順／張貴 route, 1272: 120 li of fighting overnight | 宋450, C |
| 龍尾洲 | 張貴 ambushed on his return breakout (1272) | 宋450, C |
| 櫃門關 | 張貴 captured | 元128, 元161, C |

Vegetation and land use **U**: 守城錄 mentions crops and cattle in the suburbs and that 「虜騎」 camped on the hills. en.wikipedia says forested terrain limited Mongol cavalry, but cites no source. Sensible default: irrigated fields and villages on the alluvial plain near the river, and wooded hills on the 峴山 group and 鹿門山 (鹿門 was a famous hermit retreat: 龐德公, 孟浩然). Six years of siege would have stripped the trees near the forts for timber and firewood.

### 1.7 DEM / real relief

- **Copernicus GLO-30 DEM** (30 m, free; ESA licence allows redistribution with attribution). AWS open data: `https://copernicus-dem-30m.s3.amazonaws.com/` — tiles `Copernicus_DSM_COG_10_N32_00_E112_00_DEM` and `..._N31_00_E112_00_DEM` (the city sits at 32.02 N, so both are needed). R (tile naming as documented on the AWS registry; not downloaded here).
- Alternatives: NASADEM / SRTM 1″ (public domain, USGS), ALOS AW3D30.
- Crop: about 31.93–32.13 N, 112.00–112.30 E (24 × 24 km around the origin). Lower the modern water surface (reservoir and embankments) and carve a narrower 13th-c. channel. Remove modern urban fill and embankments by hand.

---

## 2. Soldiers and formations

### 2.1 Song

| Item | Finding | Status / source |
|---|---|---|
| Garrison commanders | 呂文煥 (Xiangyang); 范天順, 牛富 (Fancheng). 牛富 「戍襄陽五年，移守樊城」 | C, 宋450 |
| Garrison size | **No primary figure.** en.wikipedia infobox "8,000" is unsourced. Lower bound for the field force: a sortie in March 1270 of 「步騎萬餘人，兵船百餘艘」 against 萬山堡 | C (sortie, 續179) / U (total). Keep a range of **10,000–30,000 incl. militia** and say why |
| Relief forces | 夏貴 1269 (lost 50 warships); 范文虎 Sept 1270 「兵船二千艘」 (元7); 范文虎 June 1271 「舟師十萬」 (元7, 續179). zh.wikipedia: "five years, eight relief attempts, about 150,000 river troops" (unsourced) | C / U |
| 張順、張貴 run | 咸淳八年五月 (1272). Boats built on the 清泥河 (from 均州/房州): 「輕舟百艘，以三舟聯為一舫」; 「募死士，得三千」. Fought 120 li overnight and reached the city at dawn; 張順 killed (「身中四槍六箭」). 元128: 「裝軍衣百船」. Cargo was clothing (軍衣) per 元128; salt and cloth in later retellings | C, 宋450, 宋46, 元128 |
| 張貴 breakout | 至元九年九月 (autumn 1272). 元7: 「張貴以**輪船**出城」 (**paddle-wheel boats**, C), was captured with 2,000+ men. Supports Andrade's "paddle-wheel boats" (*Gunpowder Age*, pp. 48–49) for at least the breakout | C |
| Unit sizes | Song standing army: 都 ≈ 100 men, 指揮 ≈ 500 (5 都), 軍 ≈ 2,500, 廂 ≈ 25,000 (Northern Song). Southern Song 屯駐大軍 used 軍–將–部–隊 (隊 ≈ 50) | R (standard reading of 《宋史·兵志》; not re-quoted in this pass) |
| Crossbows | 神臂弓: 「射三百四十餘步，入榆木半笴」 (≈ 340 步 ≈ 500 m, nominal) | C, 宋197 (熙寧元年, 李宏) |
| | 床子弩 (bed crossbow): tested 「矢及七百步」 | C, 宋197 |
| Wall defence (1206 example) | Three tiers of crossbowmen on the walls, nets on towers to catch stones, hide curtains, 蒺藜 arrows, clay bombs | C, 守城錄 (**1206**, use as a period analogue only) |
| Formations | 《武經總要》前集 卷七–八 has 陣圖 (e.g. 本朝八陣, 常陣, 方陣, 圓陣). Wikisource has the text, ctext blocks bots. For a siege scene, a static **crossbow-and-wall** defence is more accurate than open-field 方陣 | R; text: https://zh.wikisource.org/wiki/武經總要 (U: juan numbers to confirm) |
| Song copy of the trebuchet | After 1273: 「沿邊州郡因降式製回回砲…別置炮遠出其上」 | C, 宋197 (咸淳九年) |

### 2.2 Mongol / Yuan

| Item | Finding | Status / source |
|---|---|---|
| Organisation | 「長萬夫者為萬戶，千夫者為千戶，百夫者為百戶」; 「十人為一牌，設牌頭」 | C, 元98 |
| Troop types | 蒙古軍 (「皆國人」), 探馬赤軍 (「諸部族」), **漢軍** (「既平中原，發民為卒」), later 新附軍 (ex-Song). Specialist 水手軍, 砲軍, 弩軍; 砲手 organised from artisans | C, 元98 |
| Commanders | 阿朮 (field), 劉整 (navy, Han troops), 史天澤 (1269–, 長圍), 阿里海牙, 張弘範 (萬戶; 萬山, 一字城), 解汝楫 (萬戶, river) | C, 元128/155/156/161, 續179 |
| Army size | No total in the sources. 劉整 「率兵五萬」 raided along the river (1268). en.wikipedia infobox "100,000" cites 元史 only loosely | C (50,000 raid) / U (total). Keep **60,000–100,000+**, inferred |
| Navy | 1270: 「造船五千艘，日練水軍…得練卒七萬」 (元161); 本紀: 「教水軍七萬餘人，造戰艦五千艘」 (元7, 至元七年三月). Drilled even in rain: 「畫地為船而習之」 | **C — change the navy from "30–70k inferred" to "70,000+ trained, 5,000 boats, sourced"** |
| 回回砲 | 1271 阿老瓦丁 and 亦思馬因 sent by the Ilkhanid prince 阿不哥 (Abaqa) and reached the capital (至元八年). Late 1272: 「巨石砲」 sent to the Xiangyang front (元7, 至元九年十一月). Used on Fancheng first (阿里海牙傳 「十年正月，為礮攻樊，破之」), then moved against Xiangyang: 「置砲于**城東南隅**，重一百五十斤，機發，聲震天地，所擊無不摧陷，入地七尺」 (元203). 「一礮中其**譙樓**，聲如雷霆，震城中」 (元128 阿里海牙傳) | C. Shot of 150 斤 ≈ 90 kg (Yuan 斤 ≈ 0.6 kg, R). **The "300 kg / 500 m range / 20 machines" figures on en.wikipedia are unsourced; don't use them** |
| Siege lines | 至元九年三月 Fancheng outer wall broken: 「斬首二千級，擒裨將十六人」 | C, 元161 |

### 2.3 Visual references (public domain)

| What | Where | Status |
|---|---|---|
| 《武經總要》 woodcuts: trebuchets (旋風砲, 七梢砲, wheeled), crossbows (incl. multi-bow bed crossbows), 樓船/海鶻/走舸, wall works (馬面, 羊馬牆, 敵棚, drawbridge) | https://commons.wikimedia.org/wiki/Category:Wujing_Zongyao (482 files; e.g. "Crossbow platform wjzy.jpg", "Wujing Zongyao warship.jpg", "Sheep horse wall and barbican wjzy.jpg") | C (category exists). Mostly Ming reprints of the 1044 text: note this in captions |
| 《蒙古襲來繪詞》 (c. 1293): Yuan soldiers (Mongol, Han, Korean), armour, shields, ships, bombs | https://commons.wikimedia.org/wiki/Category:Mōko_Shūrai_Ekotoba (6 subcats, scrolls 1–2) | C (category). Check each file's licence (the originals are PD) |
| 劉松年《中興四將圖》 (c. 1214): Southern Song general and attendant dress | Commons file "Four Generals of Song.jpg" (PD) | C. **Not** the same work as 《中興瑞應圖》 |
| 蕭照《中興瑞應圖》: Southern Song soldiers and camps | No Commons category confirmed | U |
| Song PD maps: 禹跡圖 (1136 stele), 華夷圖 | Commons "Song Dynasty Map.JPG" (禹跡圖) | C |

---

## 3. Strategic map, Song–Yuan war 1235–1279

### 3.1 Key places (lat/lon ≈ ±0.1°, modern locations; R unless noted)

| Place | Role | lat, lon |
|---|---|---|
| 臨安 (Hangzhou) | Song capital; surrendered Feb 1276 | 30.25, 120.17 |
| 襄陽 / 樊城 | 1236 lost, 1239 retaken (孟珙); besieged 1268–73 | 32.02, 112.14 / 32.04, 112.14 (C, OSM) |
| 郢州 (鍾祥) | Song Han-river base below Xiangyang; bypassed 1274 | 31.17, 112.59 |
| 鄂州 (Wuchang) | Kublai's siege 1259; surrendered 1275 | 30.55, 114.30 |
| 江陵 | Jinghu HQ | 30.35, 112.19 |
| 鄧州 | Mongol base north of Xiangyang | 32.68, 112.09 |
| 均州 / 房州 | 清泥河 source of the 1272 relief | 32.54, 111.51 / 32.06, 110.73 |
| 釣魚城 (合州) | Möngke died nearby, 11 Aug 1259 | 30.03, 106.29 |
| 重慶 | Sichuan HQ (余玠) | 29.56, 106.55 |
| 成都 | Fell 1236/1241 | 30.66, 104.07 |
| 興元 (漢中) / 利州 (廣元) | Qinling passes | 33.07, 107.03 / 32.44, 105.84 |
| 大散關 | West end of the 1142 Song–Jin border | 34.27, 107.00 |
| 蔡州 | Jin's last stand 1234 | 33.00, 114.36 |
| 汴梁 (開封) | 1234 端平入洛 | 34.80, 114.31 |
| 壽春 / 廬州 / 揚州 | Huai front (兩淮) | 32.58, 116.79 / 31.82, 117.23 / 32.39, 119.42 |
| 丁家洲 | Bayan beat 賈似道, Mar 1275 | ≈30.9, 117.9 |
| 焦山 | River battle, Jul 1275 | 32.22, 119.48 |
| 潭州 (長沙) / 靜江 (桂林) | Uriyangkhadai's route 1259; fell 1276 | 28.20, 112.97 / 25.27, 110.29 |
| 大理 | Conquered 1253 | 25.61, 100.27 |
| 崖山 | Last battle, 19 Mar 1279 | 22.26, 113.08 |
| 開平 (上都) / 大都 / 和林 | Mongol capitals | 42.36, 116.18 / 39.90, 116.40 / 47.20, 102.82 |

### 3.2 Song defence system

- **Three frontier commands** (三邊): 兩淮 (Huai), 京湖 (Jing-Hu: Xiangyang–Jiangling–Ezhou), 四川. R (standard; cf. en.wikipedia "Mongol conquest of the Song dynasty").
- **四川山城防禦體系** (余玠, 1240s): 「卒築青居、大獲、釣魚、雲頂、天生凡十餘城，皆因山為壘，碁布星分」. The 冉璡／冉璞 brothers advised moving 合州 onto 釣魚山: 「為今日西蜀之計，其在徙合州城乎？」 **C, 宋416**. Approx: 青居 (南充) 30.75, 106.05; 大獲 (蒼溪) 31.75, 106.05; 雲頂 (金堂) 30.85, 104.50; 天生 (萬州) 30.80, 108.40. **U ±0.1°**
- **Frontier**: the 1142 紹興和議 line ran along the **淮河** and west to **大散關** across the Qinling. After Jin fell (1234) the Song–Mongol frontier stayed roughly on this line in the east. In the west the Mongols held most of the Sichuan basin from the 1240s, while the Song kept the mountain-city belt along the 嘉陵江/長江. R

### 3.3 Mongol campaign phases (routes for the map)

| Phase | Route (draw as arrows) | Source / status |
|---|---|---|
| 1235–41 | 闊端 into Sichuan via 漢中 → 成都; 闊出 into 京湖 → Xiangyang (fell 1236, retaken 1239) | en.wikipedia; R |
| 1258–59 | (a) **Möngke**: 漢中 → 利州 → down the 嘉陵江 → 釣魚城 (died 11 Aug 1259). (b) **Kublai**: 開平 → 汝南 → crossed the Yangtze → besieged **鄂州**. (c) **兀良合台**: 大理 → 安南 → 邕州 → 靜江 → **潭州** | en.wikipedia; R |
| 1268–73 | 鄧州 → Xiangyang/Fancheng ring (§1.5) | C (above) |
| 1274–76 | **Bayan**: 襄陽 (9th month 1274) → down the Han, bypassing 郢州 → crossed the Yangtze at 陽邏堡 → 鄂州 → down the Yangtze → 丁家洲 → 建康 → 鎮江/焦山 → 常州 → **臨安** (surrendered Feb 1276). Second army via 兩淮 (揚州) | R (standard; 《元史·伯顏傳》 卷127 not re-read in this pass) |
| 1276–79 | Song court flees by sea: 福州 → 泉州 → 廣東 coast → **崖山** (19 Mar 1279; 張弘範, 李恆) | en.wikipedia; R |

### 3.4 Maps: licences

- 譚其驤《中國歷史地圖集》: **copyrighted** (1982–87, SinoMaps Press). Use for checking only; do not trace or embed.
- **Public domain**: Albert Herrmann, *Historical and Commercial Atlas of China* (1935), plates on Commons, incl. "The Sung Liao and Chin Dynasties 960-1280 AD.jpg", "China 1141 A.D..jpg", "The Yuan (Mongol) Dynasty 1280-1368 AD.jpg": https://commons.wikimedia.org/wiki/Category:Historical_and_Commercial_Atlas_of_China. Check each file's PD tag (Herrmann died 1945).
- 楊守敬《歷代輿地沿革險要圖》 (1906–11, PD): has 宋 and 元 sheets. No Commons copy confirmed (U). Try National Library of China / Harvard-Yenching scans.
- Song-period maps: 禹跡圖 (1136), 地理圖 (蘇州 stele, 1247/1190).
- Vector data: **CHGIS** (Harvard/Fudan) has Song/Yuan-era prefecture points under its own licence, so check its terms before shipping. Natural Earth (PD) for modern rivers and coast.

---

## 4. Top 10 changes for `battle.json`

1. **Navy strength → sourced**: `mongol-navy` 70,000+ trained sailors and 5,000 boats (元161 「造船五千艘…得練卒七萬」; 元7 「教水軍七萬餘人，造戰艦五千艘」, 至元七年三月). Set confidence to `sourced`.
2. **Add the Mongol ring structures** (§1.5): 白河口城 (1268, ≈(70,−38) U), 鹿門堡 (1268–69, ≈(108,60) R; `lumen-fort` at (62,22) is ~6 km too close), 萬山堡 (1270, ≈(−50,20)), 一字城 wall along 峴山–虎頭山 (1269, polyline (−15,40)→(19,54)), 長圍 arc 萬山→southern hills→鹿門 (1269, 元128), 灌子灘 stockade (1270), and a **實心臺 midstream fort with five 石囤** (1270, 元161). Move `bai-fort` from (36,−14) to the 唐白河 mouth near 魚梁洲.
3. **Fancheng = outer 外郛 + inner 內城**, and smaller than Xiangyang (~10 × 7 inner). Add a phase "至元九年三月 outer wall broken; 2,000 killed" (元7, 元161, 續179).
4. **Xiangyang size and shape**: Song perimeter ≈ 5.5 km (守城錄 「九里三百四十一步」, 1206) → about 20 × 13 units, centre ≈ (2,10), north wall on the river at z ≈ 3–4. Add the 夫人城 NW bastion, 瓮城 gates, a 羊馬牆, and a **130–250 m moat on E/S/W only** (Xinhua 2025).
5. **River**: add 魚梁洲 at ≈(52,−22) and the 唐白河 confluence. Make the Han bend south past 峴山 toward 鹿門 (east bank), not at x ≈ 38. Narrow the channel to 4–6 units with shoals (「襄江多灘磧」). Add iron cables and stake lines (宋450).
6. **Hills from the DEM** (Copernicus GLO-30) instead of the 4 generic hills. Place the 峴山 group (真武山 (−15,26), 虎頭山 (−15,40), 峴首山 ≈(19,54)), 萬山 (≈−51,21) and 鹿門山 (122,67).
7. **Trebuchet battery**: put it at **Xiangyang's SE corner** for the Feb 1273 phase (元203 「置砲于城東南隅」) and in front of Fancheng for Jan 1273 (元128). Projectile 150 斤 (~90 kg), 「入地七尺」. Add the 譙樓-hit event (元128). Drop any 300 kg / 500 m numbers.
8. **張順／張貴 route and dates**: start on the 清泥河 (from 均州/房州) → 團山 → 高頭港 → 磨洪灘 → Xiangyang, 120 li overnight, 咸淳八年五月; 100 boats lashed in threes (宋450). Then 張貴's breakout in **paddle-wheel boats** (「輪船」, 元7), 九月, ambushed at 龍尾洲 and captured at 櫃門關.
9. **Relief battles as dated events**: 赤灘圃 (Mar 1269, 張世傑), 虎尾洲 (Jul 1269, 夏貴, 50 ships lost), 灌子灘 (1269, 范文虎), 2,000 boats (Sept 1270, 元7), 湍灘 (Apr 1271), 鹿門 (Jun 1271, 「舟師十萬」). Replace the "30k–100k inferred" note on `song-relief` with these.
10. **Dates and garrison notes**: Fancheng fell 咸淳九年正月 and Xiangyang surrendered 二月 (宋46). en.wikipedia gives 14 Mar 1273 (Lorge), which is U until converted. Floating bridge burned before Fancheng fell (元128). Garrison note: no primary total; the 1270 sortie of 「步騎萬餘人、兵船百餘艘」 (續179) is a lower bound. Remove the unsourced "8,000".

### Open items for pass 2
- 《光緒襄陽府志》 / 《同治襄陽縣志》: Fancheng wall size, 灌子灘/龍尾洲/虎尾洲/百丈山/楚山/新城 locations (try archive.org, Harvard-Yenching, Google Books scans).
- 《元史·伯顏傳》 (卷127) and 《元史·世祖本紀》 卷8 for 1273–76 dates.
- Convert 咸淳九年正月/二月 to Julian dates (Academia Sinica 兩千年中西曆轉換).
- 《武經總要》 juan numbers for 陣圖 on Wikisource.

## Re-registration on the traced river (2026-12-21)

The river is now traced from Sentinel-2 2016 imagery (`xiangyang-water.png`, true width, sandbars, islands); the imagery agrees with the Copernicus DEM (water/low-ground overlap peaks at zero offset). Against it, the earlier city geometry sat ≈ 0.9 km too far north (臨漢門 at z ≈ −4.8 instead of the OSM +4, the north wall in mid-river). Changes, all **R**:

- **Xiangyang**: outline turned 25° clockwise (the wall runs with the river bank and the visible E/W moat strips), scaled to 0.70 × 0.78 (Song city more compact than the Ming wall, §1.3: perimeter ≈ 5.5 km), 臨漢門 pinned at its OSM position (−1, 4). Moat path moved with it (width 200 m).
- **Fancheng**: same 25° turn, river gate on the north bank at (−3, −4.5) (米公祠 waterfront).
- **Floating bridge**: shortest crossing 臨漢門 → Fancheng river gate.
- **River centreline, Song river routes, fleet positions**: moved onto the traced water.
- The 13th-c. channel ran closer to the north wall (§1.2, Ming shift north); today's bank is used as the best available.
