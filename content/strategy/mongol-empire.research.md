# Mongol Empire (1206–1294): research notes

These notes go with `mongol-empire.json`. Coordinates are [lat, lon]. Territory polygons were made with a small OGR script, kept outside the repo. Each territory lists its realms in priority order: rivals first, the Mongols last. Each lower realm is grown by 0.3° to close the seams and then loses whatever the realms above it hold. The output rings (outer rings plus holes) are drawn with evenodd fill.

## Sources by phase

| Phase | Main sources |
|---|---|
| p1206 Great Mongol State | 蒙古秘史 §202 (1206 kurultai); 元史·太祖本紀; Atwood, *Encyclopedia of Mongolia and the Mongol Empire* (2004) |
| p1211 Jin war | 元史·太祖本紀; 金史·宣宗本紀; 聖武親征錄 |
| p1219 Khwarazm | Juvaini, *Tarikh-i Jahangushay*; Rashid al-Din, *Jami' al-tawarikh*; 元史·太祖本紀 |
| p1221 Khorasan, Indus | Juvaini; Rashid al-Din; Nasawi, *Sirat al-Sultan Jalal al-Din*; Ibn al-Athir |
| p1222 Jebe and Subutai, Kalka | Novgorod First Chronicle; Ibn al-Athir; Rashid al-Din; 元史·速不台傳 |
| p1226 Western Xia, death of Chinggis | 元史·太祖本紀; 蒙古秘史; Rashid al-Din |
| p1230 Fall of Jin | 元史·太宗本紀, 睿宗傳; 金史·哀宗本紀; 宋史·孟珙傳 |
| p1236 Volga and Rus' | Laurentian and Novgorod First chronicles; Rashid al-Din; 元史·速不台傳; Jackson, *The Mongols and the West* (2005) |
| p1241 Legnica, Mohi | Rogerius, *Carmen miserabile*; Thomas of Split, *Historia Salonitana*; Rashid al-Din; Jackson |
| p1251 Möngke: Alamut, Baghdad, Dali, Diaoyu | Juvaini (an eyewitness at Alamut); Rashid al-Din; 劉郁《西使記》; 元史·憲宗本紀; 宋史·理宗本紀 |
| p1260 Ain Jalut, the split | Rashid al-Din; Amitai-Preiss, *Mongols and Mamluks* (1995); 元史·世祖本紀 |
| p1268 Xiangyang | 元史·世祖本紀, 阿朮傳, 亦思馬因傳; 宋史·度宗本紀 (see also `song-yuan.json`) |
| p1274 Fall of Song, Japan 1274 | 元史·日本傳; 高麗史; 八幡愚童訓; 蒙古襲來繪詞; 宋史·瀛國公紀 |
| p1281 Japan 1281, Đại Việt | 元史·日本傳, 安南傳; 大越史記全書; 蒙古襲來繪詞 |
| p1294 Qaidu, the four khanates | Rashid al-Din; 元史·世祖本紀; Biran, *Qaidu* (1997); Allsen, *Culture and Conquest in Mongol Eurasia* (2001) |

## What is inferred

- **All territories are marked `inferred`.** Medieval Eurasian borders were zones, not lines. The polygons show which ruler held which area at roughly continental scale (±1–2°).
- **Tributaries are drawn inside the empire's wash**, which overstates direct rule:
  - the Seljuks of Rum, Georgia and Armenia from 1243 on;
  - the Rus' principalities from 1241 to 1259, and inside the Golden Horde after that;
  - the Fars and Kerman atabegs.
- **Goryeo** keeps its own colour throughout, even after it became a Yuan vassal (1259/1270).
- **Places shown under Mongol rule that it did not reach in this form:**
  - The Ssangseong commandery (1258) in north-east Korea and the Dongnyeong prefecture (1270–1290) are not cut out of Goryeo.
  - Eastern Xia (東夏, Puxian Wannu, c. 1215–1233) in Manchuria is shown as Mongol in t1219 and t1227.
  - Khorasan and Afghanistan are shown as Mongol in t1223 and t1227. In fact they were devastated and only loosely held until the 1230s.
  - Tibet (from t1259) reflects submission and Möngke's census, not direct administration.
- **Not shaded:**
  - Western Iran in t1223, which had no ruler after the Khwarazmian collapse;
  - Ayyubid Syria before 1260; Qara Khitai before 1218; Delhi, Latin Christendom, Japan, Đại Việt, Champa and Pagan.
  - The coastal Crusader states are not cut out of the Mamluk realm (t1262 onwards); at this map scale they would hardly show.
- **Khanate borders (t1262, t1279, t1294) are approximate:**
  - Amu Darya between the Chaghatayids and the Ilkhans;
  - Khwarazm held by the Golden Horde;
  - Derbent between the Golden Horde and the Ilkhanate;
  - the Euphrates between the Ilkhans and the Mamluks.
- **Qaidu in t1294.** Chagatai and Qaidu are one faction. In t1294 they hold Turfan and Beshbaliq, reflecting the Yuan's withdrawal of the Uyghur idiqut to Gansu in the 1280s.
- **Move paths** are reconstructed routes through attested places. They are `inferred` unless both the route and its endpoints are well attested.
- **Sites with uncertain locations:**
  - the Battle of the Indus is placed near Nilab/Attock; the exact site is unknown;
  - Kalka is on the Kalchik near Mariupol;
  - Sanfengshan is placed near Yuzhou;
  - the Onon kurultai site is approximate.

## Open questions

- **Where Chinggis Khan died** (Liupan Mountains vs. 薩里川哈老徒行宮 in 元史) is told as disputed in p1226.
- **The 1274 storm** is doubted by some historians (e.g. Hattori Hideo). The text says "reported".
- **The 1281 troop numbers** (c. 140,000) are traditional figures and probably inflated.
- **Why the army withdrew in 1242** is left open (Ögedei's death, pasture, losses).
- **The Legnica commanders** are given as Orda and Baidar, following Rashid al-Din; some accounts also name Qadan.
- **Jin field banners.** The Jin banner colour (yellow, from the 1202 adoption of earth virtue 土德) is illustrative only.
- **Possible additions:**
  - Uriyangkhadai's 1257–58 invasion of Đại Việt as a separate move (it is only mentioned at the Thăng Long place);
  - the Mongol attacks on Sakhalin (1264–1308);
  - the 1287 Nayan rebellion.
