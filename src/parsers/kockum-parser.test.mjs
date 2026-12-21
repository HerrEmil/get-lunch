import { beforeAll, describe, expect, it, beforeEach, vi } from "vitest";
import {
  KockumParser,
  findMenuImage,
  ocrLayoutToLines,
} from "./kockum-parser.mjs";
import { SWEDISH_WEEKDAYS } from "./parser-interfaces.mjs";

function createParser() {
  const parser = new KockumParser();
  parser.logger = {
    info: () => Promise.resolve(),
    warn: () => Promise.resolve(),
    error: () => Promise.resolve(),
    debug: () => Promise.resolve(),
    startTimer: () => {},
    endTimer: () => {},
  };
  return parser;
}

let JSDOM;

beforeAll(async () => {
  vi.doUnmock("jsdom");
  ({ JSDOM } = await import("jsdom"));
});

// Legacy weekday-header format (pre 2026-07)
const SAMPLE_HTML = `
<html><body>
  <h1>136kr, ingår salladsbuffé, hembakat bröd & kaffe/te</h1>
  <p class="mobile-undersized-upper">Lunch vecka 14/2026</p>
  <p class="mobile-undersized-upper">Måndag</p>
  <p class="mobile-undersized-upper">Nötfärsbiff med kapris, rödbetor/ Dijon crème/ skysås</p>
  <p class="mobile-undersized-upper">Tisdag</p>
  <p class="mobile-undersized-upper">Fish & chips på sej/ citronmajonnäs/krasse</p>
  <p class="mobile-undersized-upper">Onsdag</p>
  <p class="mobile-undersized-upper">Schnitzel/tryffelmajonnäs/sprödsallad/skysås/riven parmesan</p>
  <p class="mobile-undersized-upper">Veckans vegetariska</p>
  <p class="mobile-undersized-upper">Marockansk gryta på quorn & kikärtor med yoghurt,</p>
  <p class="mobile-undersized-upper">rostad mandel & granatäpple</p>
  <p class="mobile-undersized-upper">Bön & fetaostbiffar/rostad paprikasås/spenat/rostad palsternacka</p>
  <p class="mobile-undersized-upper">GLAD PÅSK</p>
  <p>Smörrebröd</p>
</body></html>
`;

// Affärsluncher-only section, exactly as rendered on freda49.se (captured
// live 2026-07-02). Used both as the tier-3 fallback fixture and as the
// tail of the full-page fixture below.
const BUSINESS_LUNCH_SECTION = `
  <h2><span class="textheading2 mobile-undersized-upper" style="font-weight: bold; font-size: 14px;">Affärsluncher och Catering i Malmö</span><span style="font-weight: bold; color: rgba(19,19,19,1);">&nbsp;</span></h2>
  <p class="mobile-undersized-upper"><span style="font-weight: bold; color: rgba(27,27,27,1);">Vårens affärsluncher i Malmö</span></p>
  <p class="mobile-undersized-upper">&nbsp;</p>
  <p class="mobile-undersized-upper"><span style="color: rgba(19,19,19,1);">1. Fläskfilé med kålfrikassé &amp; dragonrostade potatisar</span></p>
  <p class="mobile-undersized-upper"><span style="color: rgba(19,19,19,1);"><br></span></p>
  <p class="mobile-undersized-upper"><span style="color: rgba(19,19,19,1);">2. Torsk med citronsmör, sparris &amp; dill</span></p>
  <p class="mobile-undersized-upper"><span style="color: rgba(19,19,19,1);">3. Färsbiff med pepparsås &amp; råstekt potatis</span></p>
  <p class="mobile-undersized-upper"><span style="color: rgba(19,19,19,1);">4. Salvia &amp; citronkyckling med ljummen potatissallad</span></p>
  <p class="mobile-undersized-upper"><span style="color: rgba(19,19,19,1);"><br></span></p>
  <p class="mobile-undersized-upper"><br></p>
  <p class="mobile-undersized-upper"><span style="font-weight: bold; color: rgba(19,19,19,1);">Affärslunchen kostar 195kr / person (inklusive moms)</span></p>
  <p class="mobile-undersized-upper"><span style="color: #131313; font-weight: normal;">Vi behöver beställning för affärslunch senast 2 dagar innan leverans med minst 10 portioner av varje vald rätt.</span></p>
  <p class="mobile-undersized-upper"><span style="color: rgba(19,19,19,1);">Lunch i Malmö för avhämtning Restaurang FreDa49</span></p>
`;

// Flat weekly-list format, exactly as rendered on freda49.se (captured live
// 2026-07-02): "Lunchmeny vecka 27" heading, bold dish names with non-bold
// description lines, &nbsp;/<br> spacer paragraphs, no weekday headers.
// Note the "Vitello Tonato" bold span nested inside a non-bold span.
const WEEKLY_LIST_HTML = `
<html><body>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #160202;"><span style="font-weight: bold;"><span class="textnormal" style="color: #101101; font-size: 20px; font-weight: bold;">Lunchmeny vecka 27</span></span></span></p>
  <p style="text-align: center; font-size: 14px;" class="mobile-undersized-upper"><span class="textnormal mobile-undersized-upper" style="font-size: 14px; color: #060000; font-weight: normal;">Serveras mellan 11.00-14.00, pris 136kr</span></p>
  <p style="text-align: center; font-size: 14px;" class="mobile-undersized-upper"><span class="textnormal mobile-undersized-upper" style="font-size: 14px; color: #060000; font-weight: normal;">Ingår måltidsdryck, kaffe/te och sidsallad</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #0c0202; font-weight: bold;">Välj mellan följande rätter</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span class="textnormal" style="font-size: 20px; font-weight: bold; color: #060000;"><br></span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101; font-weight: bold;">Citronmarinerad kycklingklubbstek</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101;">Serveras med potatissallad med kapris, örtcrème, rostad majskolv</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101;">&nbsp;</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101;">&nbsp;<span style="font-weight: bold;">Vitello Tonato</span></span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101;">Serveras med bärkapris, ruccola, potatissallad med kapris</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101; font-weight: bold;">Grekisk sallad med grillad kyckling</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101;">Innehåller: Tomat, gurka, olivolja, rödlök, fetaost, oregano, grön paprika</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101; font-weight: bold;">Asiatisk sallad med pankofriterad kyckling</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101;">Innehåller: krispig panko friterad kyckling, srirachamajonnäs, ingefära, sesamfrö, groddar, rotfruktschips, picklad rödlök &amp; wakame</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101; font-weight: bold;">Sommarsallad med betor, jordgubbar &amp; fetaost</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101;">Innehåller: betor, sparris, fänkål, honung, solroskärnor, rucola, romanssalad, lime, smörgåskrasse, fetaost, matvete</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101; font-weight: bold;">Veckans 3 smörrebröd</span></p>
  <p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #120101;">Räkröra med ägg /hönsesallad medselleri / stekt sill med picklat</span></p>
  ${BUSINESS_LUNCH_SECTION}
</body></html>
`;

// Page variant where the weekly menu is absent and only the affärsluncher
// section remains (as observed earlier on 2026-07-02).
const BUSINESS_LUNCH_ONLY_HTML = `
<html><body>
  ${BUSINESS_LUNCH_SECTION}
</body></html>
`;

// Weekday-header format WITH all-week sections, exactly as rendered on
// freda49.se (captured live 2026-08-17, ISO week 34). This is the layout the
// site returned to after the flat week-27 list, and the one the older
// hand-written SAMPLE_HTML above does not represent:
//  - a long dish name WRAPS across two paragraphs (Måndag, "Veckans vegetariska");
//  - &nbsp;/<br> spacer paragraphs are the dish separator;
//  - "Innehåller: ..." ingredient lines follow bold salad names;
//  - the "Veckans sallader" / "Veckans 3 smörrebröd" headings carry a
//    font-size style INSTEAD of the mobile-undersized-upper class;
//  - a stray "." paragraph sits under Torsdag and a mailto link under the
//    smörrebröd block.
const WEEKDAY_SECTIONS_HTML = `
<html><body>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #160202;"><span style="font-weight: bold;"><span class="textnormal" style="color: #101101; font-size: 20px; font-weight: bold;">Lunchmeny vecka 34</span></span></span></p>
<p style="text-align: center; font-size: 14px;" class="mobile-undersized-upper"><span class="textnormal mobile-undersized-upper" style="font-size: 14px; color: #060000; font-weight: normal;">Serveras mellan 11.00-14.00, pris 136kr</span></p>
<p style="text-align: center; font-size: 14px;" class="mobile-undersized-upper"><span class="textnormal mobile-undersized-upper" style="font-size: 14px; color: #060000; font-weight: normal;">Ingår måltidsdryck, kaffe/te och salladsbuffé &amp; hembakat bröd</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><br></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101; font-weight: bold;">Måndag</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">Pork belly rostad rotselleripuré/äpplesky/</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">svartkålssallad/rostade hasselnötter</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">&nbsp;</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101; font-weight: bold;">Tisdag</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">Pannbiff med lök/ lingon/ skysås/ mos</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">&nbsp;</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101; font-weight: bold;">Onsdag</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">Fisksoppa med saffrans aioli &amp; fänkålscrudité</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">&nbsp;</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101; font-weight: bold;">Torsdag</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">Schnitzel, kryddsmör, skysås, ärtor &amp; potatissallad med kapris</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">.&nbsp;</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101; font-weight: bold;">Fredag</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">Wallenbergare på kalv/ lingon/skirat smör/ ärtor/ mos</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">&nbsp;</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101; font-weight: bold;">Veckans vegetariska</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">Rostad spetskål/beluga linser/brynt smör/harisa yoghurt,</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">rostade fröer och mizuna sallad med citrus</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">&nbsp;</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #100101;">Aloo gobi gryta/ kokosmjölk/ kikärtor/ blomkål/ yoghurt/ mangochutney</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #0f0101;">&nbsp;</span></p>
<p style="text-align: center; font-size: 16px;"><span style="color: #0f0101; font-weight: bold; font-size: 16px;">&nbsp;Veckans sallader</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #0f0101; font-weight: bold;">Varm rökt laxsallad med romsås</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #0f0101;">Innehåller: Lax, quinoa, tomat, gurka, dill, citron, sallad, romsås</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #0f0101;">&nbsp;</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #0f0101; font-weight: bold;">Asiatisk sallad med pankofriterad kyckling</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #0f0101;">Innehåller: krispig panko friterad kyckling, srirachamajonnäs, ingefära, sesamfrö, groddar, rotfruktschips, picklad rödlök &amp; wakame</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #0f0101;">&nbsp;</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #0f0101;">&nbsp;</span></p>
<p style="text-align: center; font-size: 16px;"><span style="color: #0f0101; font-size: 16px; font-weight: bold;">Veckans 3 smörrebröd</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #0f0101;">sill &amp; potatis/ Hönsesallad/ Rostbiff &amp; remoulad</span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #0f0101;"><br></span></p>
<p style="text-align: center;" class="mobile-undersized-upper"><span style="color: #110202;"><br></span></p>
<p style="text-align: center; font-size: 16px;"><span style="font-size: 16px;"><span style="font-size: 18px; font-weight: bold;"><a class="link1" href="mailto:info@freda49.se">bokning@freda49.se</a></span></span></p>
<p class="mobile-undersized-upper"><br></p>
<p style="text-align: center;" class="mobile-undersized-upper"><br></p>
${BUSINESS_LUNCH_SECTION}
</body></html>
`;

// The weekly menu as an image (captured live 2026-12-14, week 51): the only
// trace of the menu in the HTML is this <img>, served via the CMS resizer.
const MENU_IMAGE_SRC =
  "https://impro.usercontent.one/appid/oneComWsb/domain/freda49.se/media/freda49.se/onewebmedia/vecka%2051%20st%C3%A5ende%20A4.jpeg?etag=W%2F%2235ff6-6b1e843a%22&amp;sourceContentType=image%2Fjpeg&amp;ignoreAspectRatio&amp;resize=542%2B783&amp;extract=0%2B0%2B542%2B768&amp;quality=85";
const MENU_IMAGE_URL =
  "https://www.freda49.se/onewebmedia/vecka%2051%20st%C3%A5ende%20A4.jpeg";
const IMAGE_MENU_HTML = `
<html><body>
  <img loading="lazy" role="presentation" src="https://impro.usercontent.one/appid/oneComWsb/domain/freda49.se/media/freda49.se/onewebmedia/Lunch_prv.jpg?etag=%221d451-55f165a5%22">
  <img loading="lazy" role="presentation" src="${MENU_IMAGE_SRC}" height="768" width="542">
  <p>Vi levererar veckans rätter 136kr/st. Det finns inget minsta antal portioner.</p>
</body></html>
`;

// What tesseract.js (swe) returned for that image, verbatim: one entry per
// recognised line as [lineBox, [[word, x0, y0, x1, y1], ...]]. Note the junk
// tokens where the ornaments are ("NE", "TE", "äv", "v", "Lå", "-«"), the
// unread script-font title "Lunchmeny", and the footer lines that run straight
// across the three columns.
const OCR_WEEK_51 = [
  [[410,436,693,451],[["VECKA",410,436,501,451],["51",523,436,551,451],["-«",587,443,591,446],["2026",627,436,693,451]]],
  [[525,472,578,485],[["NE",525,472,578,485]]],
  [[492,508,614,546],[["136",492,508,557,546],["kr",569,508,614,538]]],
  [[267,557,834,577],[["I",267,559,272,573],["lunchen",279,558,346,573],["ingår",354,557,402,577],["salladsbuffé,",408,558,517,577],["hembakat",524,558,611,573],["bröd,",618,558,663,575],["vatten",670,561,724,573],["och",732,558,760,573],["kaffe/te",767,557,834,577]]],
  [[438,591,666,602],[["SERVERAS",438,591,533,602],["11.00-14.00",546,591,666,602]]],
  [[525,631,578,644],[["TE",525,631,578,644]]],
  [[509,677,595,692],[["MÅNDAG",509,677,595,692]]],
  [[120,702,983,729],[["Crispy",120,704,195,729],["chicken,",201,702,296,727],["papaya-",304,709,396,728],["&",404,704,421,723],["morotssallad,",429,702,585,727],["soja,",594,704,646,729],["chili,",654,702,709,727],["böngroddar,",717,702,860,729],["koriander",869,702,983,723]]],
  [[480,730,624,757],[["&",480,732,497,751],["jordnötter",504,730,624,757]]],
  [[515,796,587,808],[["TISDAG",515,796,587,808]]],
  [[254,817,848,845],[["Torsk",254,818,320,839],["med",328,818,377,839],["saffranssås,",385,817,519,843],["grönkål",527,817,615,845],["&",623,820,640,839],["dillpicklad",648,818,769,844],["fänkål",778,817,848,839]]],
  [[511,884,592,896],[["ONSDAG",511,884,592,896]]],
  [[169,905,935,932],[["Kalvköttbullar,",169,906,341,931],["tomatsås,",350,905,460,931],["spenat-",469,910,554,932],["&",562,908,579,927],["ruccolasallad,",587,906,745,931],["riven",754,908,813,927],["parmesan",820,913,935,932]]],
  [[505,971,597,983],[["TORSDAG",505,971,597,983]]],
  [[166,993,936,1021],[["Raggmunk",166,994,291,1021],["med",299,994,349,1015],["stekt",357,994,412,1015],["panerat",419,998,508,1020],["fläsk,",516,994,575,1019],["rårörda",584,993,670,1015],["lingon",678,994,751,1021],["&",759,996,776,1015],["persiljesallad",784,994,936,1020]]],
  [[514,1059,589,1071],[["FREDAG",514,1059,589,1071]]],
  [[119,1081,984,1108],[["Boeuf",119,1081,187,1102],["bourguignon",193,1081,343,1108],["med",351,1081,400,1102],["potatismos,",408,1083,542,1107],["pärllök,",550,1081,638,1107],["champinjoner",646,1081,809,1108],["&",817,1083,833,1102],["rökt",842,1081,888,1102],["sidfläsk",896,1081,984,1102]]],
  [[525,1147,578,1160],[["äv",525,1147,578,1160]]],
  [[153,1201,951,1214],[["VECKANS",153,1203,234,1214],["VEGETARISKA",245,1203,370,1214],["VECKANS",461,1203,542,1214],["SALLADER",553,1203,642,1214],["VECKANS",733,1203,814,1214],["SMÖRREBRÖD",825,1201,951,1214]]],
  [[160,1233,885,1249],[["Rotsellerischnitzel",160,1233,320,1249],["med",327,1233,363,1249],["Caesarsallad",475,1233,584,1249],["med",591,1233,627,1249],["Tre",799,1235,828,1249],["sorter",834,1237,885,1249]]],
  [[147,1259,952,1285],[["kryddsmör,",147,1259,247,1279],["skysås",253,1259,308,1279],["&",314,1261,327,1275],["ärtor",333,1261,376,1275],["romansallad,",455,1259,567,1278],["matvete,",575,1263,648,1277],["stekt",731,1265,772,1281],["sill",778,1265,802,1281],["&",809,1267,821,1281],["picklad",828,1265,890,1285],["rödlök",897,1265,952,1281]]],
  [[258,1286,927,1307],[["v",258,1293,265,1301],["caesardressing",451,1286,579,1306],["&",585,1288,597,1302],["grana",603,1292,652,1306],["rostbiff",757,1291,837,1307],["&",830,1283,840,1312],["remoulad",844,1291,927,1307]]],
  [[129,1312,941,1337],[["Svamprisotto",129,1319,244,1337],["med",251,1317,287,1333],["brynt",293,1317,339,1337],["smör,",346,1319,394,1335],["padano",520,1312,583,1332],["brie",742,1318,776,1334],["&",782,1320,794,1334],["tomatmarmelad",801,1318,941,1334]]],
  [[158,1343,556,1363],[["grana",158,1349,207,1363],["padano",213,1343,277,1363],["&",283,1345,295,1359],["ruccola",302,1343,364,1359],["Lå",548,1346,556,1354]]],
  [[417,1370,685,1390],[["Tonfisksallad",417,1370,533,1386],["med",539,1370,576,1386],["ägg,",582,1372,616,1390],["picklat,",622,1370,685,1390]]],
  [[464,1396,639,1416],[["sallad,",464,1396,518,1415],["majs",525,1398,566,1416],["&",571,1398,584,1412],["gurka",590,1396,639,1416]]],
  [[434,1462,666,1485],[["Varmt",434,1464,519,1485],["välkomna!",526,1462,666,1485]]],
].map(([[x0, y0, x1, y1], words]) => ({
  bbox: { x0, y0, x1, y1 },
  words: words.map(([text, wx0, wy0, wx1, wy1]) => ({
    text,
    bbox: { x0: wx0, y0: wy0, x1: wx1, y1: wy1 },
  })),
}));

// ocrLayoutToLines(OCR_WEEK_51)
const OCR_WEEK_51_LINES = [
  "VECKA 51 -« 2026",
  "",
  "136 kr",
  "I lunchen ingår salladsbuffé, hembakat bröd, vatten och kaffe/te",
  "SERVERAS 11.00-14.00",
  "",
  "MÅNDAG",
  "Crispy chicken, papaya- & morotssallad, soja, chili, böngroddar, koriander",
  "& jordnötter",
  "",
  "TISDAG",
  "Torsk med saffranssås, grönkål & dillpicklad fänkål",
  "",
  "ONSDAG",
  "Kalvköttbullar, tomatsås, spenat- & ruccolasallad, riven parmesan",
  "",
  "TORSDAG",
  "Raggmunk med stekt panerat fläsk, rårörda lingon & persiljesallad",
  "",
  "FREDAG",
  "Boeuf bourguignon med potatismos, pärllök, champinjoner & rökt sidfläsk",
  "",
  "",
  "VECKANS VEGETARISKA",
  "Rotsellerischnitzel med",
  "kryddsmör, skysås & ärtor",
  "",
  "Svamprisotto med brynt smör,",
  "grana padano & ruccola",
  "",
  "VECKANS SALLADER",
  "Caesarsallad med",
  "romansallad, matvete,",
  "caesardressing & grana",
  "padano",
  "",
  "Tonfisksallad med ägg, picklat,",
  "sallad, majs & gurka",
  "",
  "Varmt välkomna!",
  "",
  "VECKANS SMÖRREBRÖD",
  "Tre sorter",
  "stekt sill & picklad rödlök",
  "rostbiff & remoulad",
  "brie & tomatmarmelad",
];

// A synthetic OCR line at height y: words as [text, x0, x1]
const ocrLine = (y, words) => ({
  bbox: {
    x0: Math.min(...words.map((w) => w[1])),
    y0: y,
    x1: Math.max(...words.map((w) => w[2])),
    y1: y + 20,
  },
  words: words.map(([text, x0, x1]) => ({
    text,
    bbox: { x0, y0: y, x1, y1: y + 20 },
  })),
});

describe("KockumParser", () => {
  let parser;

  beforeEach(() => {
    parser = createParser();
  });

  it("has correct name and url", () => {
    expect(parser.getName()).toBe("Kockum Fritid");
    expect(parser.getUrl()).toContain("freda49.se");
  });

  describe("weekday-header format (legacy)", () => {
    it("extracts weekday dishes", () => {
      const doc = new JSDOM(SAMPLE_HTML).window.document;
      const lunches = parser.extractMenu(doc);

      const monday = lunches.filter((l) => l.weekday === "måndag" && !l.dietary?.includes("vegetarian"));
      expect(monday).toHaveLength(1);
      expect(monday[0].name).toContain("Nötfärsbiff");
      expect(monday[0].price).toBe(136);
      expect(monday[0].week).toBe(14);

      const tuesday = lunches.filter((l) => l.weekday === "tisdag" && !l.dietary?.includes("vegetarian"));
      expect(tuesday).toHaveLength(1);
      expect(tuesday[0].name).toContain("Fish & chips");
    });

    it("extracts vegetarian dishes for all weekdays", () => {
      const doc = new JSDOM(SAMPLE_HTML).window.document;
      const lunches = parser.extractMenu(doc);

      const vegMonday = lunches.filter(
        (l) => l.weekday === "måndag" && l.dietary?.includes("vegetarian"),
      );
      // Two veg dishes: Marockansk gryta + Bön & fetaostbiffar
      expect(vegMonday).toHaveLength(2);

      // First veg dish should have the continuation line merged
      expect(vegMonday[0].name).toContain("Marockansk gryta");
      expect(vegMonday[0].name).toContain("rostad mandel");
    });

    it("extracts week number", () => {
      const doc = new JSDOM(SAMPLE_HTML).window.document;
      const lunches = parser.extractMenu(doc);
      expect(lunches[0].week).toBe(14);
    });

    it("stops at smörrebröd section", () => {
      const doc = new JSDOM(SAMPLE_HTML).window.document;
      const lunches = parser.extractMenu(doc);
      const names = lunches.map((l) => l.name).join(" ");
      expect(names).not.toContain("Smörrebröd");
      expect(names).not.toContain("Rostbiff");
    });

    it("stops at affärslunch/catering section", () => {
      const html = `
        <html><body>
          <p class="mobile-undersized-upper">Lunch vecka 15/2026</p>
          <p class="mobile-undersized-upper">Onsdag</p>
          <p class="mobile-undersized-upper">Crispy chicken/papaya & morots sallad</p>
          <p class="mobile-undersized-upper">Veckans vegetariska</p>
          <p class="mobile-undersized-upper">Grillad haloumi/ratatouille/aioli/rostade fröer</p>
          <p class="mobile-undersized-upper">Vårens affärsluncher i Malmö</p>
          <p class="mobile-undersized-upper">1. Fläskfilé med kålfrikassé</p>
          <p class="mobile-undersized-upper">Affärslunchen kostar 195kr / person</p>
          <p class="mobile-undersized-upper">*Lunch Malmö är i Sverige den måltid...</p>
        </body></html>
      `;
      const doc = new JSDOM(html).window.document;
      const lunches = parser.extractMenu(doc);
      const names = lunches.map((l) => l.name).join(" | ");
      expect(names).not.toContain("affärslunch");
      expect(names).not.toContain("Affärslunchen");
      expect(names).not.toContain("Fläskfilé");
      expect(names).not.toContain("Wikipedia");
      expect(names).not.toContain("Lunch Malmö är");
      // Legitimate dishes still present
      expect(names).toContain("Crispy chicken");
      expect(names).toContain("Grillad haloumi");
    });

    it("treats an unclassed spacer paragraph as a dish boundary", () => {
      // The CMS drops mobile-undersized-upper from some <p> elements — that is
      // how the all-week headings arrive. A spacer that lands unclassed must
      // still close the dish group, or the line after it is swallowed as the
      // previous dish's description and one dish disappears from the day.
      const html = `
        <html><body><div>
          <p class="mobile-undersized-upper"><span style="font-weight: bold;">Måndag</span></p>
          <p class="mobile-undersized-upper"><span style="font-weight: bold;">Fisksoppa med saffran</span></p>
          <p style="text-align: center; font-size: 16px;">&nbsp;</p>
          <p class="mobile-undersized-upper">Pannbiff med lök, lingon &amp; skysås</p>
        </div></body></html>
      `;
      const doc = new JSDOM(html).window.document;
      const monday = parser
        .extractMenu(doc)
        .filter((l) => l.weekday === "måndag");

      expect(monday.map((l) => l.name)).toEqual([
        "Fisksoppa med saffran",
        "Pannbiff med lök, lingon & skysås",
      ]);
      expect(monday.every((l) => l.description === "")).toBe(true);
    });
  });

  describe("weekday headers + all-week sections (live capture, week 34)", () => {
    let lunches;

    beforeEach(() => {
      const doc = new JSDOM(WEEKDAY_SECTIONS_HTML).window.document;
      lunches = parser.extractMenu(doc);
    });

    it("emits one row per dish, not one per paragraph", () => {
      // 1 weekday dish + 2 vegetariska + 2 sallader + 1 smörrebröd = 6/day
      expect(lunches).toHaveLength(30);
      for (const day of SWEDISH_WEEKDAYS) {
        expect(lunches.filter((l) => l.weekday === day)).toHaveLength(6);
      }
      expect(lunches.every((l) => l.week === 34)).toBe(true);
      expect(lunches.every((l) => l.price === 136)).toBe(true);
    });

    it("merges a dish name wrapped across paragraphs", () => {
      const monday = lunches.filter(
        (l) => l.weekday === "måndag" && !l.dietary.length,
      );
      const names = lunches.map((l) => l.name);

      expect(monday[0].name).toBe(
        "Pork belly rostad rotselleripuré/äpplesky/svartkålssallad/rostade hasselnötter",
      );
      // The wrapped tail must not survive as a dish of its own
      expect(names).not.toContain("svartkålssallad/rostade hasselnötter");
      expect(names).not.toContain("Pork belly rostad rotselleripuré/äpplesky/");

      // Same wrap in the vegetariska block — 42 chars, so the old
      // length < 40 continuation gate missed it
      const veg = lunches.filter(
        (l) => l.weekday === "måndag" && l.dietary.includes("vegetarian"),
      );
      expect(veg).toHaveLength(2);
      expect(veg[0].name).toBe(
        "Rostad spetskål/beluga linser/brynt smör/harisa yoghurt, rostade fröer och mizuna sallad med citrus",
      );
      expect(names).not.toContain("rostade fröer och mizuna sallad med citrus");
    });

    it("keeps 'Innehåller:' ingredient lines as descriptions, not dishes", () => {
      expect(lunches.some((l) => /^Innehåller/.test(l.name))).toBe(false);

      const lax = lunches.filter((l) => l.name.includes("Varm rökt laxsallad"));
      expect(lax).toHaveLength(5);
      expect(lax[0].description).toBe(
        "Innehåller: Lax, quinoa, tomat, gurka, dill, citron, sallad, romsås",
      );
    });

    it("does not tag the sallader/smörrebröd blocks as vegetarian", () => {
      // Their headings carry a font-size style instead of the
      // mobile-undersized-upper class, so a class-only query used to drop them
      // and the vegetariska flag bled onto salmon and chicken.
      const vegetarian = lunches.filter((l) =>
        l.dietary.includes("vegetarian"),
      );
      expect(vegetarian).toHaveLength(10);
      expect([...new Set(vegetarian.map((l) => l.name))]).toEqual([
        "Rostad spetskål/beluga linser/brynt smör/harisa yoghurt, rostade fröer och mizuna sallad med citrus",
        "Aloo gobi gryta/ kokosmjölk/ kikärtor/ blomkål/ yoghurt/ mangochutney",
      ]);

      for (const name of [
        "Varm rökt laxsallad med romsås",
        "Asiatisk sallad med pankofriterad kyckling",
        "sill & potatis/ Hönsesallad/ Rostbiff & remoulad",
      ]) {
        const rows = lunches.filter((l) => l.name === name);
        expect(rows).toHaveLength(5);
        expect(rows.every((l) => l.dietary.length === 0)).toBe(true);
      }
    });

    it("drops headings, contact details and the affärsluncher section", () => {
      const text = lunches
        .map((l) => `${l.name} | ${l.description}`)
        .join(" || ");

      expect(text).not.toContain("Lunchmeny");
      expect(text).not.toContain("Serveras mellan");
      expect(text).not.toContain("Ingår måltidsdryck");
      expect(text).not.toContain("Veckans");
      expect(text).not.toContain("@");
      expect(text).not.toContain("affärsluncher");
      expect(text).not.toContain("Fläskfilé");
      // The stray "." paragraph under Torsdag is not a dish either
      expect(lunches.every((l) => l.name.length > 5)).toBe(true);
    });
  });

  describe("flat weekly-list format (Lunchmeny vecka N, 2026-07)", () => {
    it("applies every dish to all five weekdays", () => {
      const doc = new JSDOM(WEEKLY_LIST_HTML).window.document;
      const lunches = parser.extractMenu(doc);

      // 6 dishes x 5 weekdays
      expect(lunches).toHaveLength(30);
      for (const day of SWEDISH_WEEKDAYS) {
        expect(lunches.filter((l) => l.weekday === day)).toHaveLength(6);
      }
    });

    it("extracts dish names, descriptions, week and price", () => {
      const doc = new JSDOM(WEEKLY_LIST_HTML).window.document;
      const lunches = parser.extractMenu(doc);

      const monday = lunches.filter((l) => l.weekday === "måndag");
      expect(monday[0]).toMatchObject({
        name: "Citronmarinerad kycklingklubbstek",
        description:
          "Serveras med potatissallad med kapris, örtcrème, rostad majskolv",
        price: 136,
        week: 27,
        place: "Kockum Fritid",
      });
      expect(monday.map((l) => l.name)).toContain(
        "Grekisk sallad med grillad kyckling",
      );
      expect(monday.map((l) => l.name)).toContain("Veckans 3 smörrebröd");
    });

    it("handles a bold dish name nested inside a non-bold span", () => {
      const doc = new JSDOM(WEEKLY_LIST_HTML).window.document;
      const lunches = parser.extractMenu(doc);

      const vitello = lunches.find((l) => l.name.includes("Vitello"));
      expect(vitello).toBeDefined();
      expect(vitello.name).toBe("Vitello Tonato");
      expect(vitello.description).toBe(
        "Serveras med bärkapris, ruccola, potatissallad med kapris",
      );
    });

    it("does not leak header/info lines or the affärsluncher section", () => {
      const doc = new JSDOM(WEEKLY_LIST_HTML).window.document;
      const lunches = parser.extractMenu(doc);
      const names = lunches.map((l) => l.name).join(" | ");

      expect(names).not.toContain("Lunchmeny");
      expect(names).not.toContain("Serveras mellan");
      expect(names).not.toContain("Ingår måltidsdryck");
      expect(names).not.toContain("Välj mellan");
      expect(names).not.toContain("affärsluncher");
      expect(names).not.toContain("Fläskfilé");
      expect(names).not.toContain("kostar");
      // The affärsluncher price must not bleed into the weekly menu
      expect(lunches.every((l) => l.price === 136)).toBe(true);
    });
  });

  describe("affärsluncher fallback (no weekly menu published)", () => {
    it("applies the numbered dishes to all five weekdays", () => {
      const doc = new JSDOM(BUSINESS_LUNCH_ONLY_HTML).window.document;
      const lunches = parser.extractMenu(doc);

      // 4 numbered dishes x 5 weekdays
      expect(lunches).toHaveLength(20);
      for (const day of SWEDISH_WEEKDAYS) {
        const dayLunches = lunches.filter((l) => l.weekday === day);
        expect(dayLunches).toHaveLength(4);
      }
    });

    it("strips the list number and extracts the 195kr price", () => {
      const doc = new JSDOM(BUSINESS_LUNCH_ONLY_HTML).window.document;
      const lunches = parser.extractMenu(doc);

      const names = [...new Set(lunches.map((l) => l.name))];
      expect(names).toEqual([
        "Fläskfilé med kålfrikassé & dragonrostade potatisar",
        "Torsk med citronsmör, sparris & dill",
        "Färsbiff med pepparsås & råstekt potatis",
        "Salvia & citronkyckling med ljummen potatissallad",
      ]);
      expect(lunches.every((l) => l.price === 195)).toBe(true);
      expect(lunches.every((l) => !/^\d+\./.test(l.name))).toBe(true);
    });

    it("does not include catering prose after the price line", () => {
      const doc = new JSDOM(BUSINESS_LUNCH_ONLY_HTML).window.document;
      const lunches = parser.extractMenu(doc);
      const names = lunches.map((l) => l.name).join(" | ");
      expect(names).not.toContain("beställning");
      expect(names).not.toContain("avhämtning");
      expect(names).not.toContain("kostar");
    });
  });

  it("extracts price from text", () => {
    expect(parser.extractPrice("136kr, ingår salladsbuffé")).toBe(136);
    expect(parser.extractPrice("145 kr")).toBe(145);
  });

  it("returns empty for page with no menu", () => {
    const doc = new JSDOM("<html><body><p>Stängt</p></body></html>").window.document;
    const lunches = parser.extractMenu(doc);
    expect(lunches).toHaveLength(0);
  });

  describe("menu image (OCR tier, week 51 2026)", () => {
    const names = (lunches) => [...new Set(lunches.map((l) => l.name))];

    // parseMenu with the page, the image download and the OCR all stubbed
    function stubbed(html, ocrLines = OCR_WEEK_51) {
      parser.fetchDocument = vi.fn(async () => new JSDOM(html).window.document);
      parser.makeRequest = vi.fn(async () => ({
        arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff]).buffer,
      }));
      parser.recognizeImage = vi.fn(async () => ocrLines);
      return parser;
    }

    describe("findMenuImage", () => {
      it("rewrites the resizer URL to the original upload on freda49.se", () => {
        const doc = new JSDOM(IMAGE_MENU_HTML).window.document;
        expect(findMenuImage(doc)).toEqual({ url: MENU_IMAGE_URL, week: 51 });
      });

      it("returns null when the page has no weekly menu image", () => {
        const doc = new JSDOM(WEEKDAY_SECTIONS_HTML).window.document;
        expect(findMenuImage(doc)).toBeNull();
      });

      it("gives no week for a filename without a valid one", () => {
        const doc = new JSDOM(
          '<img src="https://x.example/onewebmedia/vecka%20ny%20A4.jpeg?a=1">',
        ).window.document;
        expect(findMenuImage(doc)).toEqual({
          url: "https://www.freda49.se/onewebmedia/vecka%20ny%20A4.jpeg",
          week: null,
        });
      });
    });

    describe("ocrLayoutToLines", () => {
      it("rebuilds the page: single column, then the footer columns in turn", () => {
        expect(ocrLayoutToLines(OCR_WEEK_51)).toEqual(OCR_WEEK_51_LINES);
      });

      it("un-interleaves the three-column footer", () => {
        const lines = ocrLayoutToLines(OCR_WEEK_51);
        // as the OCR read it: three columns on one line
        expect(lines).not.toContain(
          "kryddsmör, skysås & ärtor romansallad, matvete, stekt sill & picklad rödlök",
        );
        const at = (text) => lines.indexOf(text);
        expect(at("VECKANS VEGETARISKA")).toBeLessThan(at("grana padano & ruccola"));
        expect(at("grana padano & ruccola")).toBeLessThan(at("VECKANS SALLADER"));
        expect(at("sallad, majs & gurka")).toBeLessThan(at("VECKANS SMÖRREBRÖD"));
        expect(at("VECKANS SMÖRREBRÖD")).toBeLessThan(at("Tre sorter"));
      });

      it("turns ornament junk tokens into block boundaries", () => {
        const lines = ocrLayoutToLines(OCR_WEEK_51);
        for (const junk of ["NE", "TE", "äv", "v", "Lå"]) {
          expect(lines.some((l) => l.split(" ").includes(junk))).toBe(false);
        }
        // "v" sat between the two vegetarian dishes
        const i = lines.indexOf("kryddsmör, skysås & ärtor");
        expect(lines.slice(i, i + 3)).toEqual([
          "kryddsmör, skysås & ärtor",
          "",
          "Svamprisotto med brynt smör,",
        ]);
      });

      it("separates dishes by vertical gap where the ornament was not read at all", () => {
        // drop the "Lå" the OCR made of the ornament between the two salads
        const withoutOrnament = OCR_WEEK_51.map((line) => ({
          ...line,
          words: line.words.filter((w) => w.text !== "Lå"),
        }));
        const lines = ocrLayoutToLines(withoutOrnament);
        const i = lines.indexOf("padano");
        expect(lines.slice(i, i + 3)).toEqual([
          "padano",
          "",
          "Tonfisksallad med ägg, picklat,",
        ]);
      });

      it("handles column headings the OCR did not merge into one line", () => {
        const lines = ocrLayoutToLines([
          ocrLine(100, [["MÅNDAG", 400, 500]]),
          ocrLine(130, [["Köttbullar", 350, 450], ["med", 456, 490], ["mos", 496, 540]]),
          ocrLine(300, [["VECKANS", 100, 180], ["VEGETARISKA", 190, 310]]),
          ocrLine(301, [["VECKANS", 600, 680], ["SALLADER", 690, 780]]),
          ocrLine(330, [["Svamprisotto", 140, 270]]),
          ocrLine(331, [["Caesarsallad", 630, 750]]),
        ]);
        expect(lines).toEqual([
          "MÅNDAG",
          "Köttbullar med mos",
          "",
          "VECKANS VEGETARISKA",
          "Svamprisotto",
          "",
          "VECKANS SALLADER",
          "Caesarsallad",
        ]);
      });

      it("drops a full-width footer under the columns instead of guessing a column", () => {
        const lines = ocrLayoutToLines([
          ocrLine(300, [
            ["VECKANS", 100, 180], ["VEGETARISKA", 190, 310],
            ["VECKANS", 600, 680], ["SALLADER", 690, 780],
          ]),
          ocrLine(330, [["Svamprisotto", 140, 270], ["Caesarsallad", 630, 750]]),
          ocrLine(400, [
            ["Fråga", 250, 310], ["personalen", 316, 420], ["om", 426, 450],
            ["allergener", 456, 560], ["och", 566, 600], ["specialkost", 606, 720],
          ]),
          ocrLine(430, [["Glutenfritt", 140, 250]]),
        ]);
        expect(lines).toEqual([
          "",
          "VECKANS VEGETARISKA",
          "Svamprisotto",
          "",
          "VECKANS SALLADER",
          "Caesarsallad",
        ]);
      });

      it("reads a page without footer columns top to bottom", () => {
        const lines = ocrLayoutToLines([
          ocrLine(130, [["Köttbullar", 350, 450], ["med", 456, 490], ["mos", 496, 540]]),
          ocrLine(100, [["MÅNDAG", 400, 500]]),
          ocrLine(160, [["VECKANS", 380, 460], ["VEGETARISKA", 470, 590]]),
          ocrLine(190, [["Svamprisotto", 420, 550]]),
        ]);
        expect(lines).toEqual([
          "MÅNDAG",
          "Köttbullar med mos",
          "VECKANS VEGETARISKA",
          "Svamprisotto",
        ]);
      });

      it("returns nothing for empty OCR output", () => {
        expect(ocrLayoutToLines([])).toEqual([]);
        expect(ocrLayoutToLines(undefined)).toEqual([]);
      });
    });

    describe("parseOcrMenuLines", () => {
      let lunches;
      beforeEach(() => {
        lunches = parser.parseOcrMenuLines(OCR_WEEK_51_LINES, 51);
      });

      it("gives 5 weekday dishes + 5 all-week dishes x 5 days", () => {
        expect(lunches).toHaveLength(30);
        expect(names(lunches)).toEqual([
          "Crispy chicken, papaya- & morotssallad, soja, chili, böngroddar, koriander & jordnötter",
          "Torsk med saffranssås, grönkål & dillpicklad fänkål",
          "Kalvköttbullar, tomatsås, spenat- & ruccolasallad, riven parmesan",
          "Raggmunk med stekt panerat fläsk, rårörda lingon & persiljesallad",
          "Boeuf bourguignon med potatismos, pärllök, champinjoner & rökt sidfläsk",
          "Rotsellerischnitzel med kryddsmör, skysås & ärtor",
          "Svamprisotto med brynt smör, grana padano & ruccola",
          "Caesarsallad med romansallad, matvete, caesardressing & grana padano",
          "Tonfisksallad med ägg, picklat, sallad, majs & gurka",
          // The image sets these as a list, one per line; nothing in the OCR
          // output tells a list item from a wrapped line, so they join as a
          // wrapped name would.
          "Tre sorter stekt sill & picklad rödlök rostbiff & remoulad brie & tomatmarmelad",
        ]);
      });

      it("puts each weekday dish on its own day only", () => {
        const days = (name) =>
          lunches.filter((l) => l.name.startsWith(name)).map((l) => l.weekday);
        expect(days("Crispy chicken")).toEqual(["måndag"]);
        expect(days("Torsk")).toEqual(["tisdag"]);
        expect(days("Kalvköttbullar")).toEqual(["onsdag"]);
        expect(days("Raggmunk")).toEqual(["torsdag"]);
        expect(days("Boeuf bourguignon")).toEqual(["fredag"]);
      });

      it("serves the all-week sections every day, vegetarian only where headed so", () => {
        for (const name of ["Rotsellerischnitzel", "Svamprisotto", "Caesarsallad", "Tonfisksallad", "Tre sorter"]) {
          const rows = lunches.filter((l) => l.name.startsWith(name));
          expect(rows.map((l) => l.weekday)).toEqual(SWEDISH_WEEKDAYS);
          expect(rows.every((l) => l.dietary.includes("vegetarian"))).toBe(
            ["Rotsellerischnitzel", "Svamprisotto"].includes(name),
          );
        }
      });

      it("serves the all-week dishes only on the days the menu lists (week 52 2026)", () => {
        // The Christmas-week image stops at onsdag; the restaurant is closed
        // torsdag and fredag.
        const rows = parser.parseOcrMenuLines([
          "VECKA 52 2026",
          "136 kr",
          "MÅNDAG",
          "Nötfärsbiffar med kapris, rödbetor, dijoncrème & skysås",
          "",
          "TISDAG",
          "Biff stroganoff, saltgurka, crème fraiche, kastanjechampinjoner & persilja",
          "",
          "ONSDAG",
          "Delar av vårt julbord",
          "",
          "VECKANS VEGETARISKA",
          "Grillad halloumi med ratatouille, aioli & rostade fröer",
          "",
          "FreDa med personal önskar en god jul!",
          "Vi öppnar som vanligt med lunch torsdag den 7 januari.",
        ]);
        expect(rows.map((l) => `${l.weekday}: ${l.name.split(/[ ,]/)[0]}`)).toEqual([
          "måndag: Nötfärsbiffar",
          "tisdag: Biff",
          "onsdag: Delar",
          "måndag: Grillad",
          "tisdag: Grillad",
          "onsdag: Grillad",
        ]);
      });

      it("reads price and week from the image text", () => {
        expect(lunches.every((l) => l.price === 136)).toBe(true);
        expect(lunches.every((l) => l.week === 51)).toBe(true);
      });

      it("makes no dish of the greeting, the info lines, the price or the week", () => {
        const all = names(lunches).join("\n");
        expect(all).not.toMatch(/välkomna|ingår|serveras|vecka|\bkr\b|2026/i);
      });

      it("keeps the greeting and info lines out even inside a weekday", () => {
        const rows = parser.parseOcrMenuLines([
          "VECKA 51",
          "MÅNDAG",
          "Köttbullar med mos",
          "136 kr",
          "I lunchen ingår salladsbuffé",
          "SERVERAS 11.00-14.00",
          "Varmt välkomna!",
          "Pannkakor med sylt",
        ]);
        expect(names(rows)).toEqual(["Köttbullar med mos", "Pannkakor med sylt"]);
        expect(rows.every((l) => l.price === 136 && l.weekday === "måndag")).toBe(true);
      });

      it("returns no rows when no price was read — never the 136 default", () => {
        const noPrice = OCR_WEEK_51_LINES.filter((l) => l !== "136 kr");
        expect(parser.parseOcrMenuLines(noPrice, 51)).toEqual([]);
        // a price mentioned mid-line is not the menu's price line
        const midLine = OCR_WEEK_51_LINES.map((l) =>
          l === "136 kr" ? "Catering från 136 kr" : l,
        );
        expect(parser.parseOcrMenuLines(midLine, 51)).toEqual([]);
      });

      it("uses the price that was read, whatever it is", () => {
        const lines = OCR_WEEK_51_LINES.map((l) => (l === "136 kr" ? "142kr" : l));
        const rows = parser.parseOcrMenuLines(lines, 51);
        expect(rows).toHaveLength(30);
        expect(rows.every((l) => l.price === 142)).toBe(true);
      });

      it("prefers the week printed in the image over the filename's", () => {
        const rows = parser.parseOcrMenuLines(OCR_WEEK_51_LINES, 50);
        expect(rows.every((l) => l.week === 51)).toBe(true);
      });

      it("falls back to the filename week, and never to the current week", () => {
        const noWeek = OCR_WEEK_51_LINES.slice(1);
        const rows = parser.parseOcrMenuLines(noWeek, 7);
        expect(rows).toHaveLength(30);
        expect(rows.every((l) => l.week === 7)).toBe(true);

        parser._getCurrentWeek = vi.fn(() => 33);
        expect(parser.parseOcrMenuLines(noWeek, null)).toEqual([]);
        expect(parser.parseOcrMenuLines(noWeek)).toEqual([]);
        expect(parser._getCurrentWeek).not.toHaveBeenCalled();
      });

      it("returns no rows for text without weekday headings", () => {
        expect(
          parser.parseOcrMenuLines(["VECKA 51", "136 kr", "Köttbullar med mos"]),
        ).toEqual([]);
        expect(parser.parseOcrMenuLines([])).toEqual([]);
      });
    });

    describe("parseMenu", () => {
      it("fetches the original image, OCRs it and returns the week's rows", async () => {
        const lunches = await stubbed(IMAGE_MENU_HTML).parseMenu();

        expect(parser.makeRequest).toHaveBeenCalledTimes(1);
        expect(parser.makeRequest.mock.calls[0][0]).toBe(MENU_IMAGE_URL);
        const [image] = parser.recognizeImage.mock.calls[0];
        expect(Buffer.isBuffer(image)).toBe(true);
        expect([...image]).toEqual([0xff, 0xd8, 0xff]);

        expect(lunches).toHaveLength(30);
        expect(lunches.every((l) => l.price === 136 && l.week === 51)).toBe(true);
        expect(lunches[0]).toMatchObject({
          name: "Crispy chicken, papaya- & morotssallad, soja, chili, böngroddar, koriander & jordnötter",
          weekday: "måndag",
          place: "Kockum Fritid",
        });
      });

      it("does not OCR when the menu is published as text", async () => {
        const html = WEEKDAY_SECTIONS_HTML.replace(
          "</body>",
          `<img src="${MENU_IMAGE_SRC}"></body>`,
        );
        expect(html).toContain("onewebmedia/vecka");
        const lunches = await stubbed(html).parseMenu();
        expect(parser.recognizeImage).not.toHaveBeenCalled();
        expect(parser.makeRequest).not.toHaveBeenCalled();
        expect(lunches.length).toBeGreaterThan(0);
        expect(lunches).toEqual(
          parser.extractMenu(new JSDOM(WEEKDAY_SECTIONS_HTML).window.document),
        );
      });

      it("returns no rows when the image's price cannot be read", async () => {
        const noPrice = OCR_WEEK_51.filter(
          (line) => !line.words.some((w) => w.text === "136"),
        );
        expect(await stubbed(IMAGE_MENU_HTML, noPrice).parseMenu()).toEqual([]);
      });

      it("does not substitute affärsluncher for an image menu that could not be read", async () => {
        const html = BUSINESS_LUNCH_ONLY_HTML.replace(
          "</body>",
          `<img src="${MENU_IMAGE_SRC}"></body>`,
        );
        expect(html).toContain("onewebmedia/vecka");
        expect(await stubbed(html, []).parseMenu()).toEqual([]);
        expect(parser.recognizeImage).toHaveBeenCalledTimes(1);
      });

      it("still falls back to affärsluncher when there is no menu image", async () => {
        const lunches = await stubbed(BUSINESS_LUNCH_ONLY_HTML).parseMenu();
        expect(parser.recognizeImage).not.toHaveBeenCalled();
        expect(lunches).toHaveLength(20);
        expect(lunches.every((l) => l.price === 195)).toBe(true);
      });

      it("propagates an OCR failure instead of reporting an empty menu", async () => {
        stubbed(IMAGE_MENU_HTML);
        parser.recognizeImage = vi.fn(async () => {
          throw new Error("ocr unavailable");
        });
        await expect(parser.parseMenu()).rejects.toThrow("ocr unavailable");
      });

      it("takes the OCR step from config", () => {
        const recognizeImage = async () => [];
        expect(new KockumParser({ recognizeImage }).recognizeImage).toBe(
          recognizeImage,
        );
      });
    });
  });
});
