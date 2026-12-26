"use strict";

/* ---------- Sprache (Deutsch / Englisch) ----------
   Wörterbuch und Sprachwahl stecken in i18n.js (wird im <head> geladen).
   tr("Deutscher Text", { platzhalter }) liefert den Text in der gewählten
   Sprache. Fehlt i18n.js (z. B. alter Build), bleibt alles deutsch. */
const tr = typeof window.fwT === "function"
  ? window.fwT
  : (s, p) => (p ? String(s).replace(/\{(\w+)\}/g, (m, k) => (k in p ? String(p[k]) : m)) : String(s));
const FW_LOCALES = { de: "de-DE", en: "en-GB", es: "es-ES", el: "el-GR", uk: "uk-UA", hy: "hy-AM" };
const FW_LANG = FW_LOCALES[window.FW_LANG] ? window.FW_LANG : "de";
// Manche Browser/WebViews (u. a. Chromium) haben keine armenischen Formate und
// würden sonst auf ISO-Datum und Dezimalpunkt zurückfallen -> deutsches Format,
// das den armenischen Gewohnheiten entspricht (31.12.2026, 12,50 €).
const FW_LOCALE_OK = (() => { try { return Intl.DateTimeFormat.supportedLocalesOf(FW_LOCALES[FW_LANG]).length > 0; } catch (e) { return false; } })();
const FW_LOCALE = FW_LOCALE_OK ? FW_LOCALES[FW_LANG] : "de-DE";
// Statische Texte aus index.html übersetzen – VOR allem anderen, weil
// hideLeadingEmoji() & Co. die Textknoten später umbauen.
try { if (typeof window.fwTranslateDom === "function") window.fwTranslateDom(document); } catch (e) { console.warn("Übersetzung:", e); }

/* ---------- Pro-Status & In-App-Kauf ----------
   ANDROID-VERSION (Ordner android-web/): Codemagic kopiert diese Dateien
   über die Web-Dateien und baut daraus die Capacitor-Android-App.
   Gekauft wird dort über Google Play Billing mit demselben Plugin wie
   auf iOS (@capgo/native-purchases).

   Diese Version wird für die iOS-App gebaut (Codemagic kopiert den Ordner
   ios-web/ über die Web-Dateien). Gekauft wird über Apples StoreKit 2 mit
   dem Capacitor-Plugin @capgo/native-purchases. Die Kaufprüfung passiert
   auf dem Gerät durch StoreKit; es gibt keinen eigenen Server.

   Läuft derselbe Code im Browser oder in der Android-App (kein
   iOS-Plugin), ist das Gating aus: dann sind alle Pro-Funktionen frei,
   genau wie bisher. */
const PRO_PRODUCTS = {
  yearly: { id: "fristenwaechter_pro_yearly", fallbackPrice: tr("9,99 € / Jahr"), unit: tr("Jahr") },
  monthly: { id: "fristenwaechter_pro_monthly", fallbackPrice: tr("0,99 € / Monat"), unit: tr("Monat") },
};
const PRO_PRODUCT_IDS = Object.values(PRO_PRODUCTS).map((p) => p.id);
const PRO_CACHE_KEY = "fw_pro_cache";
const APPLE_EULA_URL = "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/";
const PRIVACY_URL = "https://echoreachai.github.io/fristenwaechter/datenschutz.html";
const IMPRINT_URL = "https://echoreachai.github.io/fristenwaechter/impressum.html";

// Stand der App-Webdateien — steht unten im Menü, damit man im Test
// sofort sieht, ob der neue Build läuft.
const APP_WEB_VERSION = "2026-12-21a-android";

// In der iOS-App stellt die Capacitor-Bridge nur window.Capacitor.nativePromise
// bereit. Capacitor.registerPlugin() gibt es dort NICHT — das kommt aus dem
// npm-Paket @capacitor/core, das diese App (ohne Bundler) nicht einbindet.
// Daher ein eigener kleiner Plugin-Zugriff über nativePromise.
// Gleiches gilt für die Android-App (Capacitor): Plattform "android".
function nativeAppPlatform() {
  try {
    const cap = window.Capacitor;
    if (!(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform() &&
      typeof cap.getPlatform === "function" &&
      (typeof cap.nativePromise === "function" || typeof cap.registerPlugin === "function"))) return null;
    const p = cap.getPlatform();
    return p === "ios" || p === "android" ? p : null;
  } catch (err) {
    return null;
  }
}
const NATIVE_PLATFORM = nativeAppPlatform();
const IS_IOS_APP = NATIVE_PLATFORM === "ios";
const IS_ANDROID_APP = NATIVE_PLATFORM === "android";
const IS_NATIVE_APP = IS_IOS_APP || IS_ANDROID_APP;
// Store-Name für Hinweistexte
const STORE_NAME = IS_ANDROID_APP ? "Google Play Store" : "App Store";
function nativePlugin(name) {
  const cap = window.Capacitor;
  if (typeof cap.registerPlugin === "function") return cap.registerPlugin(name);
  return new Proxy({}, {
    get(_, method) {
      if (method === "then" || typeof method !== "string") return undefined;
      if (method === "addListener") {
        return (eventName, callback) => Promise.resolve(
          typeof cap.addListener === "function" ? cap.addListener(name, eventName, callback) : null);
      }
      return (options) => cap.nativePromise(name, method, options || {});
    },
  });
}
const Store = IS_NATIVE_APP ? nativePlugin("NativePurchases") : null;

// Gating nur in der iOS-App, wo man auch kaufen kann.
// ---- Google Play Billing (Android-App = Trusted Web Activity) ----
// Die Android-App öffnet die Webseite in Chrome als „Trusted Web Activity“.
// Gekauft wird dort über die Digital Goods API + Payment Request von Chrome,
// die Play-Billing-Bibliothek steckt in der Android-Hülle (Ordner android/).
// Bestätigt ("acknowledge") werden Käufe ebenfalls von der Android-Hülle.
const PLAY_BILLING_METHOD = "https://play.google.com/billing";
const ANDROID_PACKAGE = "com.echoreach.fristenwaechter";
const PLAY_OK_KEY = "fw_play_ok";
// Die App startet die Seite mit Referrer "android-app://<paket>"; danach hält
// sessionStorage (nur dieser App-Tab, nicht der normale Browser) das fest.
const IS_ANDROID_TWA = (() => {
  if (IS_NATIVE_APP) return false;
  try {
    if (document.referrer && document.referrer.startsWith("android-app://" + ANDROID_PACKAGE)) {
      sessionStorage.setItem("fw_twa", "1");
      return true;
    }
    return sessionStorage.getItem("fw_twa") === "1";
  } catch (err) {
    return false;
  }
})();
let playService = null;
// War Play Billing beim letzten Start verfügbar, gilt das Gating sofort (kein
// kurzes Aufblitzen freier Pro-Funktionen); bestätigt wird es in initPlayBilling().
let playBillingReady = IS_ANDROID_TWA && typeof window.getDigitalGoodsService === "function" && (() => {
  try { return localStorage.getItem(PLAY_OK_KEY) === "1"; } catch (err) { return false; }
})();
// Gating nur dort, wo man auch kaufen kann (iOS-App, Android-App mit Play Billing).
// Im normalen Browser bleiben alle Pro-Funktionen frei.
function proGatingEnabled() {
  return IS_NATIVE_APP || playBillingReady;
}
const FREE_ENTRY_LIMIT = 10; // Anzahl nicht erledigter Einträge in der Gratis-Version

// Letzter bekannter Status aus StoreKit, damit Pro auch offline sofort
// aktiv ist. Wird bei jedem Start und nach Käufen frisch abgefragt.
let proActive = (() => {
  try {
    const c = JSON.parse(localStorage.getItem(PRO_CACHE_KEY) || "null");
    if (!c || !c.active) return false;
    if (c.until && new Date(c.until).getTime() + 3 * 86400000 < Date.now()) return false;
    return true;
  } catch (err) { return false; }
})();
let proUntil = null;

function isPro() {
  return proActive;
}

/* ---------- Dateien ausgeben (PDF-Schreiben, Backup, Belege) ----------
   Die iOS-Webansicht (WKWebView) kann keine Browser-Downloads ("<a download>"
   bzw. jsPDF doc.save) — dort passierte beim Tippen einfach nichts. In der
   iOS-App wird die Datei deshalb im App-Cache gespeichert und über das
   iOS-Teilen-Menü angeboten (Sichern in „Dateien“, Drucken, Mail, AirDrop …).
   Im Browser/Android bleibt es beim normalen Download. */
const NativeFs = IS_NATIVE_APP ? nativePlugin("Filesystem") : null;
const NativeShare = IS_NATIVE_APP ? nativePlugin("Share") : null;
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function deliverFile(blob, filename, title) {
  if (!NativeFs || !NativeShare) {
    downloadBlob(blob, filename);
    return;
  }
  const data = await blobToBase64(blob);
  const res = await NativeFs.writeFile({ path: filename, data, directory: "CACHE" });
  try {
    await NativeShare.share({ title: title || filename, files: [res.uri] });
  } catch (err) {
    if (/cancel/i.test(String((err && err.message) || err))) return; // Nutzer hat das Menü geschlossen
    throw err;
  }
}
function fileErrorMessage(err) {
  const msg = String((err && err.message) || err || "");
  if (/not implemented|unimplemented|not available/i.test(msg)) {
    return tr("Diese App-Version kann noch keine Dateien teilen. Bitte installiere das neueste Update.");
  }
  return tr("Die Datei konnte nicht geteilt werden. Bitte versuche es erneut.");
}
function hasProAccess() {
  return !proGatingEnabled() || isPro();
}

/* ---------- Datumshilfen & Feiertagslogik (Deutschland / NRW) ---------- */

function pad(n) { return String(n).padStart(2, "0"); }
function toISO(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function parseISO(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
function addDays(date, n) { const d = new Date(date); d.setDate(d.getDate() + n); return d; }
// Monate addieren, Monatsende sicher: 31.01. + 1 Monat = 28./29.02. (nicht 03.03.)
function addMonths(date, n) {
  const d = new Date(date);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d;
}
function isWeekend(d) { const day = d.getDay(); return day === 0 || day === 6; }

function easterSunday(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const dd = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - dd - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}
function germanHolidays(year) {
  const easter = easterSunday(year);
  const list = [
    new Date(year, 0, 1), addDays(easter, -2), addDays(easter, 1),
    new Date(year, 4, 1), addDays(easter, 39), addDays(easter, 50),
    addDays(easter, 60), new Date(year, 9, 3), new Date(year, 10, 1),
    new Date(year, 11, 25), new Date(year, 11, 26),
  ];
  return new Set(list.map(toISO));
}
const holidayCache = {};
function isHoliday(d) {
  const y = d.getFullYear();
  if (!holidayCache[y]) holidayCache[y] = germanHolidays(y);
  return holidayCache[y].has(toISO(d));
}
function isBusinessDay(d) { return !isWeekend(d) && !isHoliday(d); }
function computeRetourenDeadline(erhaltenISO) {
  let d = addDays(parseISO(erhaltenISO), 14);
  while (!isBusinessDay(d)) d = addDays(d, 1);
  return toISO(d);
}
// Garantie-Ende = Kaufdatum + volle Jahre (Schaltjahre werden durch
// setFullYear korrekt berücksichtigt, anders als eine feste Tageszahl).
function computeGarantieEnde(kaufdatumISO, jahre) {
  const d = parseISO(kaufdatumISO);
  d.setFullYear(d.getFullYear() + (Number(jahre) || 0));
  return toISO(d);
}
function daysUntil(iso) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const target = parseISO(iso); target.setHours(0, 0, 0, 0);
  return Math.round((target - today) / 86400000);
}
function formatDate(iso) {
  return parseISO(iso).toLocaleDateString(FW_LOCALE, { day: "2-digit", month: "2-digit", year: "numeric" });
}
// Für deutsche Schreiben (Kündigung/Einspruch) immer TT.MM.JJJJ
function formatDateDe(iso) {
  return parseISO(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

/* ---------- OCR: Text aus Belegfotos lesen (on-device, Tesseract.js) ----------
   Standard-Umfang: liest Datum, Betrag und einen Anbieter-Vorschlag aus dem
   Foto und trägt sie ins Formular ein — der Mensch prüft/korrigiert danach.
   Läuft komplett im Browser, es wird kein Bild irgendwohin hochgeladen. */

let ocrWorkerPromise = null;
function getOcrWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      if (typeof Tesseract === "undefined") throw new Error("Tesseract.js nicht geladen");
      return Tesseract.createWorker("deu");
    })();
    // Schlägt der Start fehl (z. B. offline), beim nächsten Versuch neu laden
    // statt den Fehler bis zum Neustart der App festzuhalten.
    ocrWorkerPromise.catch(() => { ocrWorkerPromise = null; });
  }
  return ocrWorkerPromise;
}

const PDFJS_URL = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.9.155/build/pdf.min.mjs";
const PDFJS_WORKER_URL = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.9.155/build/pdf.worker.min.mjs";

// PDF-Dateien werden auf manchen Android-Geräten ohne MIME-Typ geliefert
// (file.type leer oder "application/octet-stream") — dann zählt die Endung.
function isPdfFile(file) {
  if (!file) return false;
  if (file.type === "application/pdf") return true;
  return (!file.type || file.type === "application/octet-stream") && /\.pdf$/i.test(file.name || "");
}

// pdf.js gibt es nur als ES-Modul. Früher lud ein Inline-<script type="module">
// in index.html es beim Start; wegen der Content-Security-Policy (keine
// Inline-Skripte) wird es jetzt erst beim ersten PDF hier nachgeladen.
let pdfjsPromise = null;
function ensurePdfjs() {
  if (window.pdfjsLib) {
    if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
    return Promise.resolve(window.pdfjsLib);
  }
  if (!pdfjsPromise) {
    pdfjsPromise = import(PDFJS_URL).then((lib) => { window.pdfjsLib = lib; return lib; }).then((lib) => {
      if (!lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
      return lib;
    });
    pdfjsPromise.catch(() => { pdfjsPromise = null; });
  }
  return pdfjsPromise;
}

// Liest Text aus einem PDF. Digital erzeugte PDFs (Rechnungen, Bescheide)
// haben fast immer eine Textebene — die wird direkt ausgelesen (schnell,
// exakt). Enthält das PDF kaum Text (z. B. ein eingescanntes Dokument),
// wird die erste Seite stattdessen als Bild gerendert und per OCR gelesen.
async function extractTextFromPdf(file) {
  const pdfjsLib = await ensurePdfjs();
  const buffer = await file.arrayBuffer();
  // isEvalSupported: false -> pdf.js nutzt kein eval/new Function (CSP, Sicherheit)
  const pdf = await pdfjsLib.getDocument({ data: buffer, isEvalSupported: false }).promise;
  const maxPages = Math.min(pdf.numPages, 3);
  let text = "";
  let firstPageLines = [];
  for (let i = 1; i <= maxPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    let pageLines = [];
    try {
      pageLines = buildLinesFromPdfTextContent(content, page.getViewport({ scale: 1 }));
    } catch (e) {
      pageLines = [];
    }
    // Zeilenweise (oben -> unten), damit Schlüsselwort und Wert zusammenbleiben
    text += "\n" + (pageLines.length ? pageLines.map((l) => l.text).join("\n") : content.items.map((it) => it.str || "").join(" "));
    if (i === 1) firstPageLines = pageLines;
  }
  if (text.trim().length < 20) {
    // Vermutlich ein gescanntes PDF ohne Textebene -> als Bild rendern und per OCR lesen.
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    // ca. 2200 px Breite (~260 dpi bei A4) — gut lesbar für die Texterkennung
    const viewport = page.getViewport({ scale: Math.min(4, Math.max(2, OCR_TARGET_WIDTH / base.width)) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    enhanceCanvasForOcr(canvas);
    const worker = await getOcrWorker();
    const { data } = await worker.recognize(canvas);
    text = (data && data.text) || "";
    return { text, lines: linesFromTesseractData(data) };
  }
  return { text, lines: firstPageLines };
}

function toValidDate(dStr, moStr, yStr) {
  let d = parseInt(dStr, 10), mo = parseInt(moStr, 10), y = parseInt(yStr, 10);
  // zweistellige Jahre: "96" = 1996 (z. B. "GOÄ vom 01.01.96"), "26" = 2026
  if (y < 100) y += y >= 70 ? 1900 : 2000;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const date = new Date(y, mo - 1, d);
  if (isNaN(date.getTime())) return null;
  return date;
}

// Welches Datum "das richtige" ist, hängt von der Kategorie ab: bei einer
// Retoure will man das Erhalten-/Lieferdatum (meist im Kopfbereich), bei
// Rechnung/Abo/Strafzettel dagegen die Frist bzw. das Fälligkeitsdatum —
// die typischerweise WEITER UNTEN im Text steht, oft hinter Begriffen wie
// "Zahlbar bis" oder "Zahlungsziel". Ein einzelnes generisches Schlüsselwort
// wie "Datum" matcht sonst zu früh (z. B. im Briefkopf) und übersticht die
// eigentlich gesuchte Frist. Deshalb: mehrere Prioritätsstufen, spezifischste
// zuerst; erst wenn eine Stufe nichts findet, wird die nächste geprüft.
const DATE_KEYWORD_TIERS_BY_TYPE = {
  retoure: [
    ["erhalten", "zugestellt", "zustellung", "lieferdatum", "liefertermin"],
    ["bestelldatum", "auftragsdatum"],
    ["datum"],
  ],
  abo: [
    ["kündigungsfrist", "kuendigungsfrist", "vertragsende", "laufzeitende"],
    ["frist", "stichtag"],
    ["datum"],
  ],
  strafzettel: [
    ["einspruchsfrist", "zahlungsfrist", "zahlbar bis", "zahlungsziel", "bis zum", "bis spätestens", "spätestens am", "spätestens bis"],
    ["frist", "fällig", "faellig"],
    ["datum"],
  ],
  rechnung: [
    ["zahlbar bis", "zahlungsziel", "fälligkeitsdatum", "faelligkeitsdatum", "zahlungsfrist", "bis zum", "bis spätestens", "spätestens am", "spätestens bis", "fällig am"],
    ["fällig", "faellig", "frist"],
    ["rechnungsdatum", "datum"],
  ],
  sonstiges: [
    ["frist", "stichtag", "fällig", "faellig", "termin"],
    ["datum"],
  ],
  versicherung: [
    ["hauptfälligkeit", "hauptfaelligkeit", "hauptfällig", "vertragsablauf", "ablauf", "versicherungsjahr endet", "verlängert sich", "verlaengert sich"],
    ["versicherungsperiode", "versicherungszeitraum", "bis zum", "endet am"],
    ["datum"],
  ],
  festgeld: [
    ["fälligkeit", "faelligkeit", "fällig am", "faellig am", "laufzeitende", "ende der laufzeit", "rückzahlung", "rueckzahlung", "laufzeit bis"],
    ["laufzeit", "bis zum", "endet am"],
    ["datum"],
  ],
  garantie: [
    ["kaufdatum", "kassenbon", "bondatum", "belegdatum"],
    ["rechnungsdatum", "lieferdatum"],
    ["datum"],
  ],
};

// "zahlbar innerhalb von 14 Tagen", "Zahlungsziel: 30 Tage", "14 Tage netto"
// -> Rechnungs-/Belegdatum + N Tage (ohne erkennbares Datum: ab heute).
function parseRelativeDueDate(lines) {
  const text = lines.join("\n");
  const m = /(?:zahlbar|zahlung|zu\s+zahlen|begleichen|(?:ü|ue)berweisen)[^\n]{0,40}?innerhalb\s+(?:von\s+)?(\d{1,3})\s*(?:kalender)?tag/i.exec(text)
    || /zahlungsziel\s*[:.]?\s*(\d{1,3})\s*tag/i.exec(text)
    || /\b(\d{1,3})\s*tage\s+netto\b/i.exec(text);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  if (!(n > 0 && n <= 120)) return null;
  const dateRe = /(\d{1,2})[.\/](\d{1,2})[.\/](\d{2,4})/;
  let base = null;
  for (const line of lines) {
    if (!/rechnungsdatum|belegdatum|datum\s*(?:der\s+rechnung)?\s*[:.]|ausgestellt\s+am|vom\s+\d/i.test(line)) continue;
    if (/geburt/i.test(line)) continue;
    const dm = dateRe.exec(line.slice(line.search(/rechnungsdatum|belegdatum|datum|ausgestellt|vom\s+\d/i)));
    if (dm) { base = toValidDate(dm[1], dm[2], dm[3]); if (base) break; }
  }
  if (!base) { base = new Date(); base.setHours(0, 0, 0, 0); }
  return addDays(base, n);
}

const GERMAN_MONTHS = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
function parseDateFromText(text, type) {
  const dateRegex = /(\d{1,2})[.\/](\d{1,2})[.\/](\d{2,4})/g;
  // "20. Oktober 2026" -> "20.10.2026"
  text = String(text || "").replace(/(\d{1,2})\.\s*(januar|februar|m(?:ä|ae)rz|april|mai|juni|juli|august|september|oktober|november|dezember)\s+(\d{4})/gi,
    (m, d, mon, y) => `${d}.${GERMAN_MONTHS.indexOf(mon.toLowerCase().replace("ae", "ä")) + 1}.${y}`);
  const lines = text.split("\n");
  const tiers = DATE_KEYWORD_TIERS_BY_TYPE[type] || DATE_KEYWORD_TIERS_BY_TYPE.rechnung;
  // Plausibilität: Fristen liegen nahe der Gegenwart. Ein "01.01.96" aus
  // einem Gesetzes-/GOÄ-Verweis oder ein Geburtsdatum ist keine Frist.
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const pastType = type === "retoure" || type === "garantie";
  const minD = addDays(today, pastType ? -3650 : -400);
  const maxD = pastType ? addDays(today, 60) : addMonths(today, 15 * 12);
  const plausible = (d) => d && d >= minD && d <= maxD;

  let tierIndex = 0;
  for (const tier of tiers) {
    const tierRegex = new RegExp(tier.join("|"), "i");
    for (let i = 0; i < lines.length; i++) {
      const km = tierRegex.exec(lines[i]);
      if (!km) continue;
      // Datum meist in derselben Zeile HINTER dem Schlüsselwort — bei
      // Zeilenumbruch oder OCR-Tabellen auch in einer der nächsten Zeilen.
      // Daten VOR dem Stichwort ("GOÄ vom 01.01.96 … zahlbar bis") zählen nicht.
      for (let j = i; j <= Math.min(i + 2, lines.length - 1); j++) {
        dateRegex.lastIndex = 0;
        let m;
        while ((m = dateRegex.exec(lines[j]))) {
          if (j === i && m.index < km.index) continue;
          const d = toValidDate(m[1], m[2], m[3]);
          if (plausible(d)) return d;
        }
      }
    }
    // Nach der genauesten Stufe: relative Zahlungsziele wie
    // "zahlbar innerhalb von 14 Tagen" -> Rechnungsdatum + 14 Tage
    if (tierIndex === 0 && (type === "rechnung" || type === "strafzettel")) {
      const rel = parseRelativeDueDate(lines);
      if (rel && plausible(rel)) return rel;
    }
    tierIndex++;
  }

  // Kein Schlüsselwort getroffen: Fallback auf alle gefundenen Daten. Bei
  // einer Retoure ist meist das erste Datum im Dokument das richtige
  // (Lieferschein-Kopf), bei allen anderen Typen eher das letzte
  // (Fristen/Zahlungsbedingungen stehen oft im unteren Textbereich).
  const allDates = [];
  for (const line of lines) {
    dateRegex.lastIndex = 0;
    let m;
    while ((m = dateRegex.exec(line))) {
      const d = toValidDate(m[1], m[2], m[3]);
      if (plausible(d)) allDates.push(d);
    }
  }
  if (allDates.length === 0) return null;
  return type === "retoure" ? allDates[0] : allDates[allDates.length - 1];
}

// Betragsfeld ist ein Textfeld mit Zahlen-Tastatur (inputmode="decimal").
// type="number" nimmt in manchen iOS-Versionen das deutsche Komma nicht an.
// Akzeptiert: 49,90 · 49.90 · 1.234,56 · 1,234.56 · 49 · "49,90 €"
function parseBetragInput(raw) {
  let s = String(raw || "").replace(/[€\s]/g, "").replace(/eur$/i, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(","), lastDot = s.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) {
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma > -1 && FW_LANG === "en" && /^\d{1,3}(,\d{3})+$/.test(s)) {
    s = s.replace(/,/g, ""); // englische Tausendertrennung: 10,000
  } else if (lastComma > -1) {
    const parts = s.split(",");
    s = parts.length > 2 ? parts.slice(0, -1).join("") + "." + parts[parts.length - 1] : s.replace(",", ".");
  } else if (lastDot > -1 && /^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, "");
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  return Math.round(parseFloat(s) * 100) / 100;
}
function formatBetragInput(num) {
  const s = Number(num).toFixed(2);
  return FW_LANG === "en" ? s : s.replace(".", ",");
}

function parseGermanNumber(str) {
  return parseFloat(str.replace(/\./g, "").replace(",", "."));
}

// Bevorzugt Beträge in der Nähe von "Gesamt/Summe/Betrag", sonst den
// größten gefundenen Euro-Betrag im Text (meist die Gesamtsumme).
// Bevorzugt eindeutige Gesamtsummen-Angaben; "Nettobetrag" oder
// "Zwischensumme" werden bewusst übersprungen, damit nicht versehentlich
// eine Zwischensumme statt der tatsächlichen Gesamtsumme erkannt wird
// (die generische Zeichenkette "betrag" matcht sonst auch in "Nettobetrag").
function parseAmountFromText(text) {
  const skipLine = /(netto|zwischensumme|MwSt-?Satz)/i;
  const tiers = [
    /(gesamtbetrag|gesamtsumme|endbetrag|rechnungsbetrag)[^\d]{0,15}(\d{1,3}(?:\.\d{3})*,\d{2})/i,
    /(überweisungsbetrag|ueberweisungsbetrag|zu\s?zahlen(?:der\s?betrag)?|zahlbetrag)[^\d]{0,15}(\d{1,3}(?:\.\d{3})*,\d{2})/i,
    /\b(gesamt|summe|betrag)[^\d]{0,15}(\d{1,3}(?:\.\d{3})*,\d{2})/i,
  ];
  for (const tier of tiers) {
    for (const line of text.split("\n")) {
      if (skipLine.test(line)) continue;
      const m = tier.exec(line);
      if (m) return parseGermanNumber(m[2]);
    }
  }
  const anyRegex = /(\d{1,3}(?:\.\d{3})*,\d{2})/g;
  let best = null;
  let m;
  while ((m = anyRegex.exec(text))) {
    const val = parseGermanNumber(m[1]);
    if (!isNaN(val) && (best === null || val > best)) best = val;
  }
  return best;
}

// Naiver Anbieter-Vorschlag: erste plausible Textzeile (meist Firmenname
// im Kopf des Belegs). Nur ein Vorschlag, der Mensch prüft ihn.
// Fallback, falls keine Positionsdaten vorliegen: einfach die erste
// plausible Textzeile.
function guessMerchant(text) {
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.length < 2 || line.length > 40) continue;
    if (/^[\d.,\-\/\s€]+$/.test(line)) continue;
    return line;
  }
  return null;
}

// Anbieter/Absender/Zahlungsempfänger stehen auf Belegen fast immer im
// Kopfbereich — meist oben rechts (Briefkopf) oder in größerer Schrift
// (Firmenlogo/-name). Diese Funktion bewertet erkannte Textzeilen anhand
// ihrer Position und Schriftgröße (aus OCR-Bounding-Boxen bzw. PDF-Text-
// Transformationen) und wählt die plausibelste Kopfzeile — statt einfach
// nur die erste Zeile im Text zu nehmen.
function isPlausibleHeaderText(text) {
  const t = (text || "").trim();
  if (t.length < 2 || t.length > 60) return false;
  if (/^[\d.,\-\/\s€%:]+$/.test(t)) return false; // rein numerisch/Datum/Betrag
  return true;
}
function scoreHeaderCandidate(line, pageWidth, pageHeight, maxHeight) {
  const sizeScore = maxHeight > 0 ? line.height / maxHeight : 0;
  const verticalFraction = pageHeight > 0 ? line.top / pageHeight : 0;
  const topScore = Math.max(0, 1 - verticalFraction / 0.35); // Bonus für oberste ~35% der Seite
  const rightFraction = pageWidth > 0 ? line.right / pageWidth : 0;
  const rightScore = rightFraction > 0.55 ? 0.3 : 0; // kleiner Bonus für rechtsstehenden Text
  return sizeScore * 1.5 + topScore * 1.2 + rightScore;
}
function guessHeaderCandidate(lines) {
  if (!lines || !lines.length) return null;
  const plausible = lines.filter((l) => isPlausibleHeaderText(l.text));
  if (!plausible.length) return null;
  const pageWidth = Math.max(...lines.map((l) => l.right));
  const pageHeight = Math.max(...lines.map((l) => l.bottom));
  const maxHeight = Math.max(...plausible.map((l) => l.height));
  let best = null;
  let bestScore = -Infinity;
  for (const line of plausible) {
    const score = scoreHeaderCandidate(line, pageWidth, pageHeight, maxHeight);
    if (score > bestScore) {
      bestScore = score;
      best = line;
    }
  }
  return best ? best.text.trim() : null;
}
// Baut Zeilen mit Position/Größe aus dem pdf.js-Textlayer einer Seite:
// Textfragmente mit ähnlichem y-Wert werden zu einer Zeile zusammengefasst.
function buildLinesFromPdfTextContent(content, viewport) {
  const groups = new Map();
  for (const item of content.items) {
    if (!item.str || !item.str.trim()) continue;
    const fontHeight = Math.abs(item.transform[3]) || Math.abs(item.transform[0]) || 10;
    const x0 = item.transform[4];
    const y = item.transform[5];
    const width = item.width || item.str.length * fontHeight * 0.5;
    const key = Math.round(y / 3) * 3; // Zeilen mit ähnlichem y zusammenfassen
    if (!groups.has(key)) groups.set(key, { parts: [], y0: y, height: fontHeight });
    const g = groups.get(key);
    g.parts.push({ str: item.str, x0, x1: x0 + width, h: fontHeight });
    g.height = Math.max(g.height, fontHeight);
  }
  const pageHeight = viewport.height;
  // PDF-Koordinaten wachsen nach oben — für unsere top/bottom-Logik umdrehen.
  return Array.from(groups.values()).map((g) => {
    g.parts.sort((a, b) => a.x0 - b.x0);
    let text = "";
    let lastX1 = null;
    for (const p of g.parts) {
      // große Lücke = andere Spalte -> mehrere Leerzeichen als Trenner
      if (lastX1 !== null) text += p.x0 - lastX1 > p.h * 2 ? "   " : " ";
      text += p.str;
      lastX1 = p.x1;
    }
    return {
      text: text.replace(/[ ]{4,}/g, "   ").trim(),
      left: g.parts[0].x0,
      right: Math.max(...g.parts.map((p) => p.x1)),
      top: pageHeight - (g.y0 + g.height),
      bottom: pageHeight - g.y0,
      height: g.height,
    };
  }).sort((a, b) => a.top - b.top);
}
function linesFromTesseractData(data) {
  return ((data && data.lines) || []).map((l) => ({
    text: l.text,
    left: l.bbox.x0,
    right: l.bbox.x1,
    top: l.bbox.y0,
    bottom: l.bbox.y1,
    height: l.bbox.y1 - l.bbox.y0,
  }));
}

/* ---------- Bildaufbereitung für die Texterkennung ----------
   Handyfotos haben oft Schatten und ungleichmäßiges Licht. Vor der
   Erkennung wird das Bild in Graustufen umgerechnet, der Papier-Hintergrund
   herausgerechnet und der Kontrast gestreckt. Das senkt die Fehlerquote bei
   Fotos deutlich (im Test von ca. 80 % auf ca. 23 % falsch gelesene Zeichen). */
// Arbeitet direkt auf ImageData (RGBA). Schritte: Graustufen -> Hintergrund
// (Schatten/ungleichmäßiges Licht) herausrechnen -> Kontrast strecken.
function ocrEnhanceImageData(img, opts) {
  const o = Object.assign({ flatten: true, threshold: false }, opts || {});
  const { data, width: w, height: h } = img;
  const n = w * h;
  const gray = new Uint8ClampedArray(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) gray[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  let out = gray;
  if (o.flatten) {
    // Hintergrund schätzen: Blockmaximum (Papier ist hell, Schrift dunkel),
    // dann glätten und hochskalieren; Pixel durch Hintergrund teilen.
    const bs = Math.max(8, Math.round(Math.min(w, h) / 60));
    const bw = Math.ceil(w / bs), bh = Math.ceil(h / bs);
    let bg = new Float32Array(bw * bh);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      let mx = 0;
      const y1 = Math.min(h, (by + 1) * bs), x1 = Math.min(w, (bx + 1) * bs);
      for (let y = by * bs; y < y1; y += 2) { const row = y * w; for (let x = bx * bs; x < x1; x += 2) { const v = gray[row + x]; if (v > mx) mx = v; } }
      bg[by * bw + bx] = mx;
    }
    // 3x Boxfilter 3x3 auf der kleinen Karte
    for (let pass = 0; pass < 3; pass++) {
      const nb = new Float32Array(bw * bh);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        let s = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= bh) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= bw) continue; s += bg[yy * bw + xx]; c++; } }
        nb[y * bw + x] = s / c;
      }
      bg = nb;
    }
    out = new Uint8ClampedArray(n);
    for (let y = 0; y < h; y++) {
      const fy = Math.min(bh - 1.001, Math.max(0, y / bs - 0.5)); const y0 = Math.floor(fy), ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(bw - 1.001, Math.max(0, x / bs - 0.5)); const x0 = Math.floor(fx), tx = fx - x0;
        const i0 = y0 * bw + x0;
        const b = (bg[i0] * (1 - tx) + bg[i0 + 1 < bw * bh ? i0 + 1 : i0] * tx) * (1 - ty) +
                  (bg[Math.min(i0 + bw, bw * bh - 1)] * (1 - tx) + bg[Math.min(i0 + bw + 1, bw * bh - 1)] * tx) * ty;
        out[y * w + x] = b > 8 ? Math.min(255, (gray[y * w + x] * 255) / b) : gray[y * w + x];
      }
    }
  }
  // Kontrast strecken: dunkelstes 1 % -> Schwarz, Papier -> Weiß
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[out[i]]++;
  let lo = 0, acc = 0; const target = n * 0.01;
  for (; lo < 255 && acc + hist[lo] < target; lo++) acc += hist[lo];
  let hi = 255; acc = 0; const targetHi = n * 0.05;
  for (; hi > lo + 1 && acc + hist[hi] < targetHi; hi--) acc += hist[hi];
  const range = Math.max(30, hi - lo);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    let v = ((out[i] - lo) * 255) / range;
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    if (o.threshold) v = v < 160 ? 0 : 255;
    data[j] = data[j + 1] = data[j + 2] = v; data[j + 3] = 255;
  }
  return img;
}

/* ---------- Anbieter / Zahlungsempfänger erkennen ----------
   In Briefen ist der Absender oft nicht eindeutig gekennzeichnet. Statt nur
   die größte Zeile im Kopf zu nehmen, sammelt detectProvider() Hinweise aus
   mehreren Quellen und vergibt Punkte:
     - Kennzeichnung „Absender/Rechnungssteller/Verkäufer“           (stark)
     - Rücksendezeile über dem Adressfeld (DIN 5008, „Firma · Str · PLZ“) (stark)
     - „Zahlungsempfänger/Kontoinhaber/Begünstigter“                (stark)
     - Firmenname mit Rechtsform (GmbH, AG, SE, e.V. …)             (mittel)
     - Behörden/Einrichtungen (Stadt …, Stadtwerke, Kasse …)        (mittel)
     - größte Zeile im Briefkopf                                    (schwach)
     - Internet-/E-Mail-Domain                                       (schwach)
   Gleiche Namen aus mehreren Quellen addieren ihre Punkte. Ist der Anbieter
   nirgends gut gekennzeichnet, gewinnt damit automatisch der
   Zahlungsempfänger. Eigene Adresse (Absenderdaten) und das Empfänger-
   Adressfeld („Herrn …“) werden ausgeschlossen. */

const PROVIDER_LEGAL_RE = /(?:^|[\s,(])(GmbH\s*&\s*Co\.?\s*KGaA|GmbH\s*&\s*Co\.?\s*KG|gGmbH|GmbH|mbH|AG|KGaA|KG|OHG|UG(?:\s*\(haftungsbeschränkt\))?|GbR|e\.\s?V\.?|e\.\s?K\.?|eG|SE|PartG(?:\s*mbB)?|Ltd\.?|Inc\.?|AB|B\.V\.|S\.A\.|S\.à\s?r\.l\.)(?=$|[\s,.;:·|)\-–])/;
const PROVIDER_AUTHORITY_RE = /\b(stadt|landeshauptstadt|gemeinde|landkreis|kreis|kreisverwaltung|bezirksamt|ordnungsamt|bu(?:ß|ss)geldstelle|polizei\w*|finanzamt|landratsamt|stadtkasse|kreiskasse|amtskasse|stadtwerke|stadtverwaltung|beitragsservice|krankenkasse|aok|barmer|versicherung\w*|verkehrsbetriebe|hausverwaltung|immobilien\w*|wohnungsbau\w*|rechtsanw(?:ä|ae)lt\w*|kanzlei|inkasso\w*|zahnarzt\w*|arztpraxis|praxis|klinik\w*|klinikum|universität|hochschule|verein|verband|genossenschaft|energie\w*|telekom|vodafone|fitness\w*)\b/i;
const PROVIDER_NOISE_RE = /(iban|\bbic\b|swift|bankverbindung|kreditinstitut|konto-?n(?:umme)?r|\bblz\b|ust\.?-?id|umsatzsteuer|steuer-?n(?:umme)?r|\bhrb\b|\bhra\b|registergericht|amtsgericht|handelsregister|gesch(?:ä|ae)ftsf(?:ü|ue)hr|vorstand|aufsichtsrat|\bsitz\b|telefon|\btel\b|\bfax\b|e-?mail|www\.|https?:|seite\s*\d|\bdatum\b|kunden-?n(?:umme)?r|rechnungs-?n(?:umme)?r|aktenzeichen|gl(?:ä|ae)ubiger-?id|mandatsreferenz|verwendungszweck|betrag|\bsumme\b|\beur\b|€|\d{1,2}\.\d{1,2}\.\d{2,4}|postfach|(?:ö|oe)ffnungszeiten|servicezeit|hotline|bestellnummer|vertragsnummer)/i;
const PROVIDER_GENERIC_START_RE = /^(ihre?|unsere?|neue|letzte|erste|zweite|dritte|\d\.)?\s*(rechnung\w*|\w*rechnung|gutschrift|mahnung|zahlungserinnerung|erinnerung|bu(?:ß|ss)geldbescheid|anh(?:ö|oe)rung\w*|verwarnung\w*|zeugenfragebogen|\w*bescheid|k(?:ü|ue)ndigung\w*|auftragsbest(?:ä|ae)tigung|bestellbest(?:ä|ae)tigung|lieferschein|quittung|kassenbon|beleg|vertrag\w*|\w*abrechnung|mitgliedsbeitrag|beitrag|zahlungsaufforderung|information|mitteilung|hinweis|wichtig|original|kopie|duplikat|herrn?|frau|familie|firma|an|betreff|seite|summe|gesamt|netto|brutto|mwst|ust|datum|kundennummer|absender|empf(?:ä|ae)nger|team)\b/i;
// Berufsbezeichnung unter dem Namen im Briefkopf (Arzt, Anwalt, Handwerk …)
const PROVIDER_PROFESSION_RE = /\b(zahn(?:ä|ae)rzt(?:in)?|(?:fach)?(?:ä|ae)rzt(?:in)?(?:\s+f(?:ü|ue)r\b.*)?|tier(?:ä|ae)rzt(?:in)?|kieferorthop(?:ä|ae)d\w*|allgemeinmedizin\w*|internist\w*|kinder(?:ä|ae)rzt\w*|frauen(?:ä|ae)rzt\w*|augen(?:ä|ae)rzt\w*|orthop(?:ä|ae)d\w*|dermatolog\w*|rechtsanw(?:ä|ae)lt(?:in|e)?|fachanw(?:ä|ae)lt\w*|steuerberater(?:in)?|wirtschaftspr(?:ü|ue)fer\w*|notar(?:in)?|heilpraktiker(?:in)?|physiotherap\w*|ergotherap\w*|logop(?:ä|ae)d\w*|psychotherapeut\w*|osteopath\w*|hebamme|architekt(?:in)?|ingenieurb(?:ü|ue)ro|sachverst(?:ä|ae)ndige\w*|meisterbetrieb|praxis\s+f(?:ü|ue)r\b.*|gemeinschaftspraxis|zahnarztpraxis|tierarztpraxis|kanzlei)\b/i;
// Einzelne Zeichen, die die Texterkennung am Rand eines schief fotografierten
// Blatts oft vor/hinter eine Zeile setzt ("| Frau", "A Sehr geehrte", "Zahnärztin re").
function stripOcrEdgeJunk(t) {
  return String(t || "")
    .replace(/^(?:[^\sA-Za-zÄÖÜäöüß0-9]+\s*|[A-Za-zÄÖÜäöüß0-9]\s+(?=\S{2,})|\([A-Za-z]{1,2}\s+)+/, "")
    .replace(/(?:\s+(?:[a-zäöü]{1,2}|[^\sA-Za-zÄÖÜäöüß0-9.]+))+$/, "")
    .trim();
}
const PROVIDER_ALWAYS_GENERIC_RE = /^(sehr geehrte|guten tag|hallo|liebe[rs]?\b|mit freundlichen|freundliche gr|viele gr|vielen dank|ihr[e]?\s|unser[e]?\s|bitte\b|wir\b|sie\b)/i;
const PROVIDER_STREET_RE = /\b\S*(stra(?:ß|ss)e|str\.|weg|platz|allee|gasse|ring|damm|ufer|chaussee|markt)\s*\d/i;
const PAYMENT_SERVICE_RE = /(paypal|klarna|riverty|afterpay|ratepay|unzer|computop|billpay|stripe|adyen|mollie|amazon payments|payone|heidelpay|easycredit|creditplus)/i;
const FREEMAIL_RE = /^(gmail|googlemail|gmx|web|t-online|outlook|hotmail|live|yahoo|icloud|me|aol|freenet|posteo|mailbox|protonmail|arcor|online)$/i;

function providerKey(name) {
  return (name || "")
    .toLowerCase()
    .replace(PROVIDER_LEGAL_RE, " ")
    .replace(/[^a-z0-9äöüß ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function providerSimilar(a, b) {
  const ka = providerKey(a), kb = providerKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const [s, l] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  if (s.length >= 4 && (l.startsWith(s + " ") || l.endsWith(" " + s) || l.includes(" " + s + " "))) return true;
  if (s.length >= 8) {
    // OCR-Lesefehler tolerieren (z. B. "Stachwerke" statt "Stadtwerke")
    const m = s.length, n = l.length;
    if (Math.abs(m - n) <= 3) {
      let prev = Array.from({ length: n + 1 }, (_, i) => i);
      for (let i = 1; i <= m; i++) {
        const cur = [i];
        for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (s[i - 1] === l[j - 1] ? 0 : 1));
        prev = cur;
      }
      if (prev[n] / n <= 0.2) return true;
    }
  }
  // Wortweise mit Lesefehlern: "Dr. Wilheimy-Wundertich" ~ "Dr. Julia
  // Wilhelmy-Wunderlich" (Rücksendezeile klein gedruckt, Briefkopf groß)
  const lev = (x, y) => {
    let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
    for (let i = 1; i <= x.length; i++) {
      const cur = [i];
      for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[y.length];
  };
  const sw = s.split(" ").filter((w) => w.length >= 4), lw = l.split(" ").filter((w) => w.length >= 4);
  if (sw.length && sw.some((w) => w.length >= 6) && sw.every((w) => lw.some((v) => lev(w, v) <= (w.length >= 6 ? 2 : 1)))) return true;
  return false;
}

// Bereinigt einen Namenskandidaten; gibt null zurück, wenn nichts Brauchbares übrig bleibt.
function cleanProviderName(raw, opts) {
  const o = opts || {};
  let s = (raw || "").replace(/[ \t]+/g, " ").trim();
  s = stripOcrEdgeJunk(s);
  s = s.replace(/^[\s"'„“”‚‘’•·*\-–—|:;,.]+/, "");
  // hinter dem Namen folgende Kontodaten/Kontakte/Adresse abschneiden
  s = s.split(/\s+(?:IBAN\b|BIC\b|Konto(?:nummer|-?nr\.?)?\s*:|Bankverbindung|Bank\s*:|Kreditinstitut|Tel\.|Telefon|Fax\b|E-?Mail|www\.)/i)[0];
  s = s.split(/\s[·•|]\s|\s[-–—]\s|\s{3,}/)[0];
  s = s.replace(/,\s*(?:\d{5}\b|[^,]*\b(?:stra(?:ß|ss)e|str\.|weg|platz|allee|gasse|postfach)\b).*$/i, "");
  // Name endet nach der Rechtsform (Rest ist meist Adresse/Ort)
  const legal = PROVIDER_LEGAL_RE.exec(s);
  if (legal) s = s.slice(0, legal.index + legal[0].length);
  s = s.replace(/\s+/g, " ").trim();
  if (!/\b[eE]\.\s?[VKG]\.$|Co\.$|Inc\.$|Ltd\.$|r\.l\.$|S\.A\.$|B\.V\.$/.test(s)) s = s.replace(/[\s:;,.\-–—·|]+$/, "");
  if (s.length < 2) return null;
  if (s.length > 60) s = s.slice(0, 55).replace(/\s+\S*$/, "");
  const nonSpace = s.replace(/\s/g, "");
  const letters = (nonSpace.match(/[A-Za-zÄÖÜäöüß]/g) || []).length;
  if (letters < 2 || letters / nonSpace.length < 0.6) return null;
  const words = s.split(" ");
  // OCR-Müll wie "SO nn" oder "been" aussortieren: mind. ein echtes Wort
  const hasRealWord = words.some((w) => /^[A-ZÄÖÜ0-9][A-Za-zÄÖÜäöüß0-9&\-.]{2,}$/.test(w) || /^[a-zäöü]{4,}$/.test(w) && o.allowLower);
  if (!hasRealWord && !PROVIDER_LEGAL_RE.test(s)) return null;
  if (PROVIDER_ALWAYS_GENERIC_RE.test(s)) return null;
  if (PROVIDER_GENERIC_START_RE.test(s) && (words.length <= 3 || /\d|\bnr\b|\bvom\b|\bfür\b/i.test(s))) return null;
  if (PROVIDER_STREET_RE.test(s) || /^\d{5}\b/.test(s) || /^postfach\b/i.test(s)) return null;
  if (o.senderKey && providerSimilar(s, o.senderKey)) return null;
  return s;
}

function detectProvider(text, lines, type, sender) {
  const senderName = sender && sender.name ? String(sender.name) : "";
  const senderStreet = sender && sender.strasse ? String(sender.strasse).toLowerCase() : "";
  const cleanOpts = { senderKey: senderName };
  const textLines = (text || "").split("\n").map((l) => l.trim()).filter(Boolean);

  // Zeilen mit Lage auf der Seite (aus OCR/PDF); ohne Positionsdaten wird die
  // Reihenfolge im Text als grobe Lage verwendet.
  let items;
  if (lines && lines.length >= 3) {
    const pageH = Math.max(...lines.map((l) => l.bottom)) || 1;
    const heights = lines.map((l) => l.height).filter((h) => h > 0).sort((a, b) => a - b);
    const medH = heights[Math.floor(heights.length / 2)] || 1;
    items = lines
      .filter((l) => l.text && l.text.trim())
      .sort((a, b) => a.top - b.top)
      .map((l) => ({ text: stripOcrEdgeJunk(l.text.trim()) || l.text.trim(), top: l.top / pageH, size: l.height / medH }));
  } else {
    items = textLines.map((t, i) => ({ text: stripOcrEdgeJunk(t) || t, top: textLines.length > 1 ? i / (textLines.length - 1) : 0, size: 1 }));
  }

  // Empfänger-Adressfeld („Herrn/Frau …“ + 3 Folgezeilen) und eigene Adresse ausschließen
  const excluded = new Set();
  items.forEach((it, i) => {
    if (/^(herrn?|frau|familie|eheleute)\b\.?/i.test(it.text) && !/[·•|]/.test(it.text)) {
      for (let k = i; k <= Math.min(i + 3, items.length - 1); k++) excluded.add(k);
    }
    if (senderName && providerSimilar(it.text, senderName)) excluded.add(i);
    if (senderStreet && it.text.toLowerCase().includes(senderStreet)) excluded.add(i);
  });

  const cands = [];
  const add = (name, source, score, extra) => {
    const clean = cleanProviderName(name, Object.assign({}, cleanOpts, extra && extra.cleanOpts));
    if (!clean) return;
    // Schwache Quellen (nur Lage/Größe): mind. ein Wort mit 4+ Buchstaben,
    // sonst ist es meist Bildrauschen vom Rand des Fotos ("URS Pe")
    if ((source === "briefkopf" || source === "erste-zeile") && !/[A-Za-zÄÖÜäöüß]{4,}/.test(clean)) return;
    cands.push(Object.assign({ name: clean, source, score, recipient: false }, extra || {}));
  };

  // 1) Kennzeichnungen im Text (über alle Seiten); Wert notfalls aus der Folgezeile
  const LABELS = [
    { re: /(?:^|[^a-zäöüß])(absender|rechnungssteller\w*|verk(?:ä|ae)ufer\w*|anbieter|h(?:ä|ae)ndler|auftragnehmer|leistungserbringer|rechnung\s+von|verkauft\s+(?:von|durch))\b\s*(?:\([^)]*\))?\s*[:：]?\s*(.*)$/i, source: "label-anbieter", score: 7, recipient: false },
    { re: /(?:^|[^a-zäöüß])(zahlungsempf(?:ä|ae)nger\w*|kontoinhaber\w*|beg(?:ü|ue)nstigte[rn]?|empf(?:ä|ae)nger\s+der\s+zahlung|zahlung\s+an)\b\s*(?:\([^)]*\))?\s*[:：]?\s*(.*)$/i, source: "label-zahlung", score: 6, recipient: true },
    { re: /(?:(?:ü|ue)berweisen|zahlen)\s+sie\s+(?:bitte\s+)?(?:den\s+\w*betrag\s+)?(?:bis\s+(?:zum\s+)?\S+\s+)?(an)\s*[:]?\s*(.+)$/i, source: "label-zahlung", score: 5, recipient: true },
  ];
  if (type !== "retoure" && type !== "garantie") {
    LABELS.push({ re: /(?:^|[^a-zäöüß])(empf(?:ä|ae)nger)\b\s*[:：]\s*(.*)$/i, source: "label-empfaenger", score: 3.5, recipient: true });
  }
  textLines.forEach((line, i) => {
    for (const lab of LABELS) {
      const m = lab.re.exec(line);
      if (!m) continue;
      if (lab.source === "label-empfaenger" && /zahlungsempf/i.test(line)) continue;
      let val = (m[2] || "").trim();
      if (/^(unser|folgend|das|die|den|uns\b|sie\b)/i.test(val)) val = "";
      if (val.replace(/[^A-Za-zÄÖÜäöüß]/g, "").length < 2 && textLines[i + 1]) val = textLines[i + 1];
      add(val, lab.source, lab.score, { recipient: lab.recipient, order: i });
      break;
    }
  });

  // 2) Rücksendezeile über dem Adressfeld: „Firma · Straße/Postfach · PLZ Ort“
  items.forEach((it, i) => {
    if (it.top > 0.45 || excluded.has(i)) return;
    if (!/\b\d{5}\b/.test(it.text)) return;
    if (!/\s[·•|]\s|\s[-–—]\s|\s·|·\s/.test(it.text)) return;
    const first = it.text.split(/\s*[·•|]\s*|\s[-–—]\s/)[0];
    add(first, "ruecksendezeile", 7, { size: it.size });
  });

  // 2b) Briefkopf mit Berufsbezeichnung: Name in der Zeile direkt über
  // „Zahnärztin“, „Rechtsanwalt“, „Steuerberater“ … (Praxen, Kanzleien)
  items.forEach((it, i) => {
    if (it.top > 0.4 || excluded.has(i) || it.text.split(/\s+/).length > 6) return;
    if (!PROVIDER_PROFESSION_RE.test(it.text) || PROVIDER_NOISE_RE.test(it.text)) return;
    const prev = items[i - 1];
    if (prev && !excluded.has(i - 1) && !PROVIDER_NOISE_RE.test(prev.text) && !PROVIDER_PROFESSION_RE.test(prev.text)) {
      add(prev.text, "kopf-beruf", 7.5, { size: prev.size });
    }
    // „Dr. Max Muster, Zahnarzt“ in einer Zeile
    const sameLine = it.text.split(/\s*[,·|]\s*/)[0];
    if (sameLine !== it.text && !PROVIDER_PROFESSION_RE.test(sameLine)) add(sameLine, "kopf-beruf", 7, { size: it.size });
  });
  // 2c) Name mit Titel oben im Briefkopf („Dr. …“, „Prof. …“)
  items.forEach((it, i) => {
    if (it.top > 0.3 || excluded.has(i) || PROVIDER_NOISE_RE.test(it.text)) return;
    if (/^(?:dr\.|prof\.|dipl\.)/i.test(it.text) && it.text.split(/\s+/).length <= 6) add(it.text, "titel-name", 3, { size: it.size });
  });

  // 3) Firmennamen mit Rechtsform / Behörden – zeilenweise, in Segmente zerlegt
  items.forEach((it, i) => {
    if (excluded.has(i)) return;
    const segments = it.text.split(/\s[·•|]\s|\s[-–—]\s|\s{3,}/);
    segments.forEach((seg, si) => {
      const segTrim = seg.trim();
      if (!segTrim || PROVIDER_NOISE_RE.test(segTrim) && !(si === 0 && PROVIDER_LEGAL_RE.test(segTrim))) return;
      let pos = 0;
      if (it.top < 0.3) pos += 1.5;
      else if (it.top > 0.85) pos += 0.5;
      if (it.size >= 1.4) pos += 1;
      if (PROVIDER_LEGAL_RE.test(segTrim)) add(segTrim, "rechtsform", 4 + pos);
      else if (PROVIDER_AUTHORITY_RE.test(segTrim) && segTrim.split(/\s+/).length >= 2) add(segTrim, "einrichtung", 3 + pos);
    });
  });

  // 4) Größte/auffälligste Zeile im Briefkopf (bisherige Logik, mit Filtern)
  if (lines && lines.length >= 3) {
    const filtered = lines.filter((l, idx) => {
      const c = cleanProviderName(l.text, cleanOpts);
      return c && !PROVIDER_NOISE_RE.test(l.text) && !excluded.has(items.findIndex((it) => it.text === l.text.trim()));
    });
    const head = guessHeaderCandidate(filtered);
    if (head) add(head, "briefkopf", 3, { cleanOpts: { allowLower: true } });
  }

  // 5) Domain aus Internet-/E-Mail-Adresse (z. B. www.stadtwerke-krefeld.de)
  const dm = /(?:www\.|@)([a-z0-9][a-z0-9-]{1,40})\.(?:de|com|net|org|eu|at|ch|info|biz)\b/i.exec(text || "");
  if (dm && !FREEMAIL_RE.test(dm[1])) {
    const label = dm[1].replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    add(label, "domain", 2, { cleanOpts: { allowLower: true } });
  }

  // 6) Notlösung: erste brauchbare Textzeile
  for (let i = 0; i < items.length; i++) {
    if (excluded.has(i) || PROVIDER_NOISE_RE.test(items[i].text)) continue;
    const c = cleanProviderName(items[i].text, cleanOpts);
    if (c) { add(c, "erste-zeile", 1); break; }
  }

  if (!cands.length) return { provider: null, recipient: null, score: 0, candidates: [] };

  // Gleiche Namen gruppieren und Punkte addieren (pro Quelle zählt der beste
  // Treffer voll, jede Wiederholung gibt einen kleinen Bonus)
  const groups = [];
  for (const c of cands) {
    let g = groups.find((gr) => gr.members.some((m) => providerSimilar(m.name, c.name)));
    if (!g) { g = { members: [] }; groups.push(g); }
    g.members.push(c);
  }
  for (const g of groups) {
    const bySource = {};
    for (const m of g.members) (bySource[m.source] ||= []).push(m.score);
    let score = 0;
    for (const arr of Object.values(bySource)) {
      arr.sort((a, b) => b - a);
      score += arr[0] + Math.min(2, (arr.length - 1) * 1);
    }
    const sample = g.members.map((m) => m.name).join(" ");
    if (PAYMENT_SERVICE_RE.test(sample)) score *= 0.4; // Zahlungsdienstleister ist selten der eigentliche Anbieter
    g.score = score;
    // Anzeigename: bevorzugt mit Rechtsform, dann die häufigste Schreibweise,
    // dann der Treffer mit den meisten Einzelpunkten
    const counts = {};
    for (const m of g.members) counts[m.name] = (counts[m.name] || 0) + 1;
    g.name = g.members.slice().sort((a, b) => {
      const la = PROVIDER_LEGAL_RE.test(a.name) ? 1 : 0, lb = PROVIDER_LEGAL_RE.test(b.name) ? 1 : 0;
      if (la !== lb) return lb - la;
      // Gleicher Name in zwei Schriftgrößen (Briefkopf groß, Rücksendezeile
      // winzig): die große Zeile ist meist fehlerfrei gelesen
      if (a.size && b.size && a.name !== b.name && Math.max(a.size, b.size) / Math.min(a.size, b.size) >= 1.15) return b.size - a.size;
      // Briefkopf über der Berufsbezeichnung = vollständiger offizieller Name
      const ka = a.source === "kopf-beruf" ? 1 : 0, kb = b.source === "kopf-beruf" ? 1 : 0;
      if (ka !== kb) return kb - ka;
      const ta = /^label|ruecksende/.test(a.source) ? 1 : 0, tb = /^label|ruecksende/.test(b.source) ? 1 : 0;
      if (ta !== tb) return tb - ta;
      if (counts[a.name] !== counts[b.name]) return counts[b.name] - counts[a.name];
      return b.score - a.score;
    })[0].name;
  }
  groups.sort((a, b) => b.score - a.score);
  const best = groups[0];

  // Zahlungsempfänger: ausdrücklich gekennzeichneter Name, sonst Anbieter
  const recCands = cands.filter((c) => c.recipient).sort((a, b) => b.score - a.score || a.order - b.order);
  let recipient = null;
  if (recCands.length) {
    const rg = groups.find((g) => g.members.includes(recCands[0]));
    recipient = rg ? rg.name : recCands[0].name;
  }
  return {
    provider: best.score >= 1 ? best.name : null,
    recipient,
    score: best.score,
    candidates: groups.map((g) => ({ name: g.name, score: Math.round(g.score * 10) / 10, sources: [...new Set(g.members.map((m) => m.source))] })),
  };
}

// IBAN-Prüfsumme (ISO 7064 MOD 97-10): erste 4 Zeichen ans Ende verschieben,
// Buchstaben in Zahlen umwandeln (A=10 … Z=35), Rest bei Division durch 97
// muss 1 ergeben. Damit lassen sich echte IBANs von zufälligen Zahlenfolgen
// im OCR-Text unterscheiden.
function ibanChecksumValid(iban) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const converted = rearranged.replace(/[A-Z]/g, (c) => (c.charCodeAt(0) - 55).toString());
  let remainder = converted;
  while (remainder.length > 9) {
    const chunk = remainder.slice(0, 9);
    remainder = (parseInt(chunk, 10) % 97).toString() + remainder.slice(chunk.length);
  }
  return parseInt(remainder, 10) % 97 === 1;
}
function formatIban(iban) {
  return iban.replace(/(.{4})(?=.)/g, "$1 ");
}
// Sucht IBAN-ähnliche Zeichenketten im Text (toleriert die übliche
// Leerzeichen-Gruppierung, z. B. "DE89 3704 0044 0532 0130 00"). OCR reißt
// Zeilenumbrüche manchmal falsch zusammen (z. B. hängt sich ein folgendes
// "BIC" an) — deshalb wird nicht nur der volle Regex-Treffer genommen,
// sondern für jede mögliche Länge geprüft, ob die Prüfsumme stimmt. Das
// findet zuverlässig das Ende der echten IBAN, unabhängig von OCR-Ausreißern.
function parseIbanFromText(text) {
  const compact = text.replace(/[\r\n]/g, " ");
  const ibanRegex = /\b([A-Z]{2}[ ]?[\dO]{2}(?:[ ]?[A-Z0-9|]){10,30})\b/g;
  const candidates = [];
  let m;
  while ((m = ibanRegex.exec(compact))) {
    const clean = m[1].replace(/\s+/g, "").toUpperCase();
    if (clean.length >= 15 && clean.length <= 34) candidates.push(clean);
  }
  if (candidates.length === 0) return null;
  const ocrFix = (c) => c.slice(0, 2) + c.slice(2).replace(/O/g, "0").replace(/[IL|]/g, "1").replace(/S/g, "5").replace(/B/g, "8").replace(/Z/g, "2");
  // Feste IBAN-Längen je Land: verhindert, dass angehängter Text ("BIC …")
  // zufällig die Prüfsumme erfüllt
  const IBAN_LENGTHS = { DE: 22, AT: 20, CH: 21, LI: 21, NL: 18, BE: 16, LU: 20, FR: 27, IT: 27, ES: 24, IE: 22, GB: 22, DK: 18, PL: 28, CZ: 24, SE: 24 };
  for (const raw of candidates) {
    const known = IBAN_LENGTHS[raw.slice(0, 2)];
    // Deutsche IBANs bestehen nach "DE" nur aus Ziffern -> typische OCR-Verwechslungen korrigieren
    const variants = raw.startsWith("DE") ? [raw, ocrFix(raw)] : [raw];
    for (const candidate of variants) {
      if (known) {
        const trimmed = candidate.slice(0, known);
        if (trimmed.length === known && (!raw.startsWith("DE") || /^DE\d{20}$/.test(trimmed)) && ibanChecksumValid(trimmed)) return trimmed;
        continue;
      }
      for (let len = candidate.length; len >= 15; len--) {
        const trimmed = candidate.slice(0, len);
        if (ibanChecksumValid(trimmed)) return trimmed;
      }
    }
  }
  return candidates[0].slice(0, 22); // Fallback ohne Prüfsummentreffer (z. B. bei Lesefehlern)
}

// Typabhängige Referenznummer-Erkennung: sucht in der Nähe passender
// Schlüsselwörter nach einem Code (Kundennummer, Rechnungsnummer,
// Aktenzeichen …). Kein Treffer ist besser als ein falscher — daher recht
// enge Muster statt "irgendeine Zahl im Text".
const REFERENCE_KEYWORDS_BY_TYPE = {
  rechnung: ["rechnungsnummer", "rechnungs-nr", "rechnungsnr", "rechnung\\s*nr\\.?", "rg-nr", "belegnummer", "beleg-nr", "verwendungszweck", "referenznummer", "kundennummer", "kd-nr", "kdnr"],
  abo: ["kundennummer", "kd-nr", "kdnr", "vertragsnummer", "mitgliedsnummer", "mitgliedsnr"],
  strafzettel: ["aktenzeichen", "bescheidnummer", "geschäftszeichen", "geschaeftszeichen", "vorgangsnummer"],
  versicherung: ["versicherungsschein-?n(?:umme)?r\\.?", "versicherungsscheinnummer", "versicherungs-?n(?:umme)?r\\.?", "vertrags-?n(?:umme)?r\\.?", "policen-?n(?:umme)?r\\.?", "vers\\.?-?nr\\.?", "vsnr\\.?"],
  festgeld: ["festgeldkonto", "anlagekonto", "konto-?n(?:umme)?r\\.?", "kontonummer", "vertrags-?n(?:umme)?r\\.?", "anlage-?n(?:umme)?r\\.?"],
};

// Versicherung/Festgeld: zusätzliche Angaben aus dem Text, die es nur bei
// diesen Kategorien gibt.
function parseZinsFromText(text) {
  const m = /(zinssatz|zins(?:en)?|verzinsung|p\.\s?a\.)[^\d\n]{0,25}(\d{1,2}[,.]\d{1,3})\s?%/i.exec(text)
    || /(\d{1,2}[,.]\d{1,3})\s?%\s?(?:p\.\s?a\.|pro\s+jahr|zinsen)/i.exec(text);
  if (!m) return null;
  const v = parseFloat((m[2] || m[1]).replace(",", "."));
  return v > 0 && v < 25 ? v : null;
}
const VERS_ART_KEYWORDS = [
  ["kfz", /kfz|kraftfahrzeug|autoversicherung|kasko|fahrzeugversicherung|amtl\.?\s*kennzeichen/i],
  ["wohngebaeude", /wohngeb(?:ä|ae)ude/i],
  ["hausrat", /hausrat/i],
  ["haftpflicht", /haftpflicht/i],
  ["rechtsschutz", /rechtsschutz/i],
  ["bu", /berufsunf(?:ä|ae)hig/i],
  ["risikoleben", /risikoleben|lebensversicherung/i],
  ["zahnzusatz", /zahnzusatz|zahnersatz/i],
  ["krankenzusatz", /krankenzusatz|zusatzversicherung|krankenhaus-?zusatz/i],
  ["unfall", /unfallversicherung/i],
  ["reise", /reiseversicherung|reiseruecktritt|reiserücktritt|auslandskranken/i],
  ["tier", /tierversicherung|hunde-?haftpflicht|tierkranken|op-versicherung/i],
  ["handy", /handyversicherung|elektronikversicherung|ger(?:ä|ae)teversicherung/i],
];
function parseVersArtFromText(text) {
  for (const [key, re] of VERS_ART_KEYWORDS) if (re.test(text)) return key;
  return null;
}
function parseZahlweiseFromText(text) {
  const m = /zahl(?:ungs)?weise[^\n]{0,20}?(monatlich|viertelj(?:ä|ae)hrlich|halbj(?:ä|ae)hrlich|j(?:ä|ae)hrlich)/i.exec(text);
  if (!m) return null;
  const w = m[1].toLowerCase().replace("ä", "ae");
  return ["monatlich", "vierteljaehrlich", "halbjaehrlich", "jaehrlich"].includes(w) ? w : null;
}
function parseReferenceFromText(text, type) {
  const keywords = REFERENCE_KEYWORDS_BY_TYPE[type];
  if (!keywords) return null;
  const keywordRegex = new RegExp(`(?:${keywords.join("|")})[:.#\\s]*([A-Za-zÄÖÜäöü0-9][A-Za-zÄÖÜäöü0-9\\-\\/\\.]{2,24})`, "i");
  for (const line of text.split("\n")) {
    const m = keywordRegex.exec(line);
    if (m && m[1]) {
      const val = m[1].trim();
      if (/^[a-zA-ZäöüÄÖÜ]+$/.test(val) && val.length < 4) continue; // z. B. nur "Nr" erwischt
      return val;
    }
  }
  return null;
}

// Zahlungsempfänger: sucht explizite Kennzeichnung im Text. Ohne Treffer
// überlässt runOcr() das Feld dem bereits erkannten Anbieter-Namen als
// vernünftiger Standardannahme (Rechnungssteller = Kontoinhaber ist der
// Normalfall).
function parseRecipientFromText(text) {
  const keywordRegex = /(?:zahlungsempf[aä]nger|empf[aä]nger|kontoinhaber|beg[uü]nstigter)[:\s]+([^\n]{2,60})/i;
  const m = keywordRegex.exec(text);
  if (m && m[1]) {
    const val = m[1].trim().replace(/\s{2,}/g, " ");
    if (val.length >= 2) return val;
  }
  return null;
}

/* ---------- Statuslogik ---------- */

function statusOf(entry) {
  if (entry.status === "erledigt") return "erledigt";
  const dleft = daysUntil(entry.deadline);
  if (dleft < 0) return "abgelaufen";
  if (dleft <= 3) return "dringend";
  if (dleft <= 7) return "bald";
  return "sicher";
}
const STATUS_META = {
  dringend: { label: tr("Dringend"), color: "var(--red)" },
  bald: { label: tr("Bald fällig"), color: "var(--amber-ink)" },
  sicher: { label: tr("Sicher"), color: "var(--green)" },
  abgelaufen: { label: tr("Abgelaufen"), color: "var(--slate)" },
  erledigt: { label: tr("Erledigt"), color: "var(--slate)" },
};
const TYPE_META = {
  retoure: { label: tr("Widerruf / Retoure") },
  abo: { label: tr("Abo-Kündigung") },
  strafzettel: { label: tr("Strafzettel") },
  rechnung: { label: tr("Offene Rechnung") },
  sonstiges: { label: tr("Sonstiges") },
  garantie: { label: tr("Garantie") },
  versicherung: { label: tr("Versicherung") },
  festgeld: { label: tr("Festgeld") },
};
const VERS_ART_LABELS = {
  kfz: tr("Kfz-Versicherung"), haftpflicht: tr("Privathaftpflicht"), hausrat: tr("Hausrat"), wohngebaeude: tr("Wohngebäude"),
  rechtsschutz: tr("Rechtsschutz"), unfall: tr("Unfallversicherung"), bu: tr("Berufsunfähigkeit"), risikoleben: tr("Risikolebensversicherung"),
  zahnzusatz: tr("Zahnzusatz"), krankenzusatz: tr("Krankenzusatz"), reise: tr("Reiseversicherung"), tier: tr("Tierversicherung"),
  handy: tr("Handy-/Elektronikversicherung"), sonstige: tr("Versicherung"),
};
// Deutsche Bezeichnungen fürs Kündigungsschreiben (unabhängig von der App-Sprache)
const VERS_ART_LABELS_DE = {
  kfz: "Kfz-Versicherung", haftpflicht: "Privathaftpflicht", hausrat: "Hausrat", wohngebaeude: "Wohngebäude",
  rechtsschutz: "Rechtsschutz", unfall: "Unfallversicherung", bu: "Berufsunfähigkeit", risikoleben: "Risikolebensversicherung",
  zahnzusatz: "Zahnzusatz", krankenzusatz: "Krankenzusatz", reise: "Reiseversicherung", tier: "Tierversicherung",
  handy: "Handy-/Elektronikversicherung", sonstige: "Versicherung",
};
const ZAHLWEISE_META = {
  monatlich: { label: tr("monatlich"), proJahr: 12 },
  vierteljaehrlich: { label: tr("vierteljährlich"), proJahr: 4 },
  halbjaehrlich: { label: tr("halbjährlich"), proJahr: 2 },
  jaehrlich: { label: tr("jährlich"), proJahr: 1 },
};
// Kategorien, die nur mit Pro angelegt werden können. Bestehende Einträge
// bleiben auch nach Ablauf von Pro sichtbar und nutzbar (keine Daten weg).
const PRO_TYPES = ["versicherung", "festgeld"];
function isProType(type) { return PRO_TYPES.includes(type); }
const PRO_TYPE_REASON = tr("Versicherungen und Festgeldkonten sind eine Pro-Funktion.");
function updateTypeLocks() {
  const locked = !hasProAccess();
  typeOpts.forEach((o) => o.classList.toggle("is-locked", locked && isProType(o.dataset.type)));
}
const FG_LAUFZEITEN = [1, 3, 6, 9, 12, 18, 24, 36, 48, 60, 120];
// Versicherung: Die Kündigung muss VOR Beginn der Kündigungsfrist beim
// Versicherer sein. Ablauf 01.01. mit 3 Monaten Frist -> spätestens 30.09.
// Ohne Frist (täglich/monatlich kündbar) erinnert die App am Ablauftag.
function computeVersKuendigungBis(ablaufISO, fristMonate) {
  const m = Number(fristMonate) || 0;
  if (!m) return ablaufISO;
  return toISO(addDays(addMonths(parseISO(ablaufISO), -m), -1));
}
// Festgeld: Erinnerung x Tage vor dem Laufzeitende.
function computeFestgeldErinnerung(faelligISO, vorlaufTage) {
  return toISO(addDays(parseISO(faelligISO), -(Number(vorlaufTage) || 0)));
}
// Zinsen grob (einfache Verzinsung, vor Steuern) — reicht als Orientierung.
function computeFestgeldZinsen(betrag, zinsProzent, beginnISO, faelligISO) {
  const b = Number(betrag), z = Number(zinsProzent);
  if (!b || !z || !beginnISO || !faelligISO) return null;
  const tage = Math.round((parseISO(faelligISO) - parseISO(beginnISO)) / 86400000);
  if (!(tage > 0)) return null;
  return Math.round(b * z / 100 * tage / 365 * 100) / 100;
}
function formatProzent(v) {
  return Number(v).toLocaleString(FW_LOCALE, { maximumFractionDigits: 3 }) + " %";
}

// Sicherheit: Einträge aus einer importierten Backup-Datei kommen von
// außen (die Datei könnte manipuliert oder von einer fremden Quelle sein).
// Statt die Felder ungeprüft zu übernehmen, wird hier jeder Eintrag auf
// eine feste, bekannte Form zurechtgestutzt — unbekannte/zusätzliche
// Felder fallen weg, Strings werden gekappt, der Typ wird gegen die
// Whitelist oben geprüft.
function sanitizeImportedEntry(raw) {
  const str = (v, max) => (typeof v === "string" ? v.slice(0, max || 500) : "");
  const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
  const type = Object.keys(TYPE_META).includes(raw.type) ? raw.type : "retoure";
  let beleg = null;
  if (raw.beleg && typeof raw.beleg === "object") {
    const validUrl = (v) => typeof v === "string" && /^data:(application\/pdf|image\/(png|jpe?g|webp|gif));base64,/.test(v);
    const dataUrl = validUrl(raw.beleg.dataUrl) ? raw.beleg.dataUrl : null;
    const pages = Array.isArray(raw.beleg.pages) ? raw.beleg.pages.filter(validUrl).slice(0, 20) : null;
    beleg = {
      name: str(raw.beleg.name, 200) || "Beleg",
      mime: raw.beleg.mime === "application/pdf" ? "application/pdf" : "image/jpeg",
      dataUrl: (pages && pages[0]) || dataUrl,
    };
    if (pages && pages.length) beleg.pages = pages;
  }
  return {
    id: str(raw.id, 100) || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    produkt: str(raw.produkt, 200) || "Ohne Titel",
    erhalten: str(raw.erhalten, 10),
    kaufdatum: str(raw.kaufdatum, 10) || null,
    intervall: ["monatlich", "jaehrlich", "einmalig"].includes(raw.intervall) ? raw.intervall : null,
    serie: raw.serie === true,
    erledigtAm: /^\d{4}-\d{2}-\d{2}$/.test(raw.erledigtAm || "") ? raw.erledigtAm : null,
    garantieJahre: (typeof raw.garantieJahre === "number" && raw.garantieJahre >= 0 && raw.garantieJahre <= 30) ? raw.garantieJahre : null,
    deadline: str(raw.deadline, 10) || toISO(new Date()),
    betrag: num(raw.betrag),
    notiz: str(raw.notiz, 1000),
    referenz: str(raw.referenz, 100),
    adresse: str(raw.adresse, 500),
    empfaenger: str(raw.empfaenger, 200),
    iban: str(raw.iban, 40),
    versArt: Object.prototype.hasOwnProperty.call(VERS_ART_LABELS, raw.versArt) ? raw.versArt : null,
    ablauf: /^\d{4}-\d{2}-\d{2}$/.test(raw.ablauf || "") ? raw.ablauf : null,
    fristMonate: [0, 1, 3].includes(raw.fristMonate) ? raw.fristMonate : null,
    zahlweise: Object.prototype.hasOwnProperty.call(ZAHLWEISE_META, raw.zahlweise) ? raw.zahlweise : null,
    beginn: /^\d{4}-\d{2}-\d{2}$/.test(raw.beginn || "") ? raw.beginn : null,
    laufzeitMonate: FG_LAUFZEITEN.includes(raw.laufzeitMonate) ? raw.laufzeitMonate : null,
    zins: (typeof raw.zins === "number" && raw.zins > 0 && raw.zins < 25) ? raw.zins : null,
    vorlaufTage: [0, 7, 14, 30].includes(raw.vorlaufTage) ? raw.vorlaufTage : null,
    beleg,
    status: raw.status === "erledigt" ? "erledigt" : "aktiv",
    createdAt: str(raw.createdAt, 40) || new Date().toISOString(),
    // Nur vorübergehend: wird beim Import sofort mit dem Geräteschlüssel
    // verschlüsselt (und nur aus passwortgeschützten Backups übernommen).
    _zugangKlartext: type === "abo" && raw.zugangKlartext && typeof raw.zugangKlartext === "object" ? cleanZugang(raw.zugangKlartext) : null,
  };
}

function formatEuro(amount) {
  // narrowSymbol: sonst steht im Ukrainischen "EUR" statt "€"
  return new Intl.NumberFormat(FW_LOCALE, { style: "currency", currency: "EUR", currencyDisplay: "narrowSymbol" }).format(amount);
}

/* ---------- Speicherung (localStorage) ---------- */

const STORAGE_KEY = "fw_entries";
const NOTIFIED_KEY = "fw_notified_on";
const SENDER_KEY = "fw_sender";

function loadEntries() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) { return []; }
}
function saveEntries(entries) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    // iOS-App: lokale Erinnerungen neu einplanen (siehe "lokale Erinnerungen")
    if (typeof window.fwRemindersChanged === "function") window.fwRemindersChanged();
    return true;
  } catch (e) {
    showError(tr("Speichern fehlgeschlagen (evtl. Speicher voll). Alte Belege ggf. löschen."));
    return false;
  }
}
function loadSender() {
  try {
    const raw = localStorage.getItem(SENDER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}
function saveSenderData(sender) {
  localStorage.setItem(SENDER_KEY, JSON.stringify(sender));
}

let entries = loadEntries();
let filter = "aktiv";
let searchQuery = "";
let sortMode = "deadline-asc";
let currentBeleg = null;

/* ---------- Bild-Verkleinerung ---------- */

// Lädt ein Foto in ein Canvas mit OCR-tauglicher Auflösung (1600–2200 px
// Breite: kleine Bilder werden vergrößert, riesige verkleinert) und bereitet
// es für die Texterkennung auf.
const OCR_TARGET_WIDTH = 2200;
const OCR_MIN_WIDTH = 1600;
function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
function enhanceCanvasForOcr(canvas) {
  try {
    const ctx = canvas.getContext("2d");
    const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
    ocrEnhanceImageData(id);
    ctx.putImageData(id, 0, 0);
  } catch (e) {
    console.warn("Bildaufbereitung übersprungen:", e);
  }
  return canvas;
}
async function prepareImageForOcr(file) {
  const img = await loadImageFromFile(file);
  let w = Math.min(img.width, OCR_TARGET_WIDTH);
  if (w < OCR_MIN_WIDTH) w = Math.min(OCR_MIN_WIDTH, img.width * 3);
  const scale = w / img.width;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return enhanceCanvasForOcr(canvas);
}

// Typische OCR-Verwechslungen in Zahlen glätten ("84,9O" -> "84,90",
// "84, 90" -> "84,90"), ohne normalen Text zu verändern.
function normalizeOcrText(text) {
  let t = String(text || "");
  for (let k = 0; k < 2; k++) {
    t = t.replace(/(\d[.,]?)[Oo](?=[\d.,\s€]|$)/gm, (m, a) => a + "0");
    t = t.replace(/([.,])[Oo](\d)/g, (m, a, b) => a + "0" + b);
  }
  t = t.replace(/(\d),\s(\d{2})(?!\d)/g, "$1,$2");
  return t;
}

function resizeImage(file, maxWidth = 900, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/* ---------- Rendering ---------- */

const $ = (sel) => document.querySelector(sel);
const listEl = $("#fw-list");
const statDringend = $("#stat-dringend");
const statBald = $("#stat-bald");
const statAktiv = $("#stat-aktiv");
const statGesamt = $("#stat-gesamt");
const statGarantie = $("#stat-garantie");
const statGarantieBtn = $("#stat-garantie-btn");
const garantieOverlay = $("#garantie-overlay");
const garantieList = $("#garantie-list");
const statSavings = $("#stat-savings");
const statSavingsBtn = $("#stat-savings-btn");
const statSavingsLabel = $("#stat-savings-label");
const proOverlay = $("#pro-overlay");
const proReason = $("#pro-reason");
const proStatus = $("#pro-status");
const errorBox = $("#fw-error");

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.style.display = "block";
  setTimeout(() => { errorBox.style.display = "none"; }, 5000);
}

let toastTimer = null;
function showToast(msg) {
  let el = document.getElementById("fw-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "fw-toast";
    el.className = "fw-toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-visible"), 3500);
}

/* ---------- Pro: Ersparnis, Serien, Eintragslimit ---------- */

// Ersparnis dieses Jahr: Abos, die rechtzeitig (am oder vor dem
// Fristende) als erledigt = gekündigt markiert wurden. Gezählt wird der
// vermiedene Jahresbetrag: monatlich × 12, jährlich bzw. einmalig × 1.
// Zugeordnet wird dem Jahr, in dem gekündigt wurde.
const INTERVALL_FAKTOR = { monatlich: 12, jaehrlich: 1, einmalig: 1 };
function computeSavingsThisYear() {
  const year = String(new Date().getFullYear());
  return entries.reduce((sum, e) => {
    if (e.type !== "abo" || e.status !== "erledigt" || !e.erledigtAm) return sum;
    if (!e.erledigtAm.startsWith(year)) return sum;
    if (e.erledigtAm > e.deadline) return sum; // zu spät gekündigt -> keine Ersparnis
    const betrag = Number(e.betrag);
    if (!betrag || !isFinite(betrag)) return sum;
    return sum + betrag * (INTERVALL_FAKTOR[e.intervall] || 1);
  }, 0);
}

// Abo-Serien: Ist die Frist eines laufenden Serien-Abos verstrichen, ohne
// dass gekündigt wurde, springt sie um ein Intervall weiter (so oft wie
// nötig, falls die App länger nicht geöffnet war). Gibt true zurück, wenn
// sich etwas geändert hat.
function advanceSeries() {
  if (!hasProAccess()) return false;
  const today = toISO(new Date());
  let changed = false;
  for (const e of entries) {
    if (e.type === "versicherung" && e.serie && e.status !== "erledigt" && e.ablauf) {
      let g = 0;
      while (e.deadline < today && g < 100) {
        e.ablauf = toISO(addMonths(parseISO(e.ablauf), 12));
        e.deadline = computeVersKuendigungBis(e.ablauf, e.fristMonate);
        g++;
        changed = true;
      }
      continue;
    }
    if (e.type !== "abo" || !e.serie || e.status === "erledigt") continue;
    const step = e.intervall === "jaehrlich" ? 12 : e.intervall === "monatlich" ? 1 : 0;
    if (!step || !e.deadline) continue;
    let guard = 0;
    while (e.deadline < today && guard < 600) {
      e.deadline = toISO(addMonths(parseISO(e.deadline), step));
      guard++;
      changed = true;
    }
  }
  return changed;
}

function countOpenEntries() {
  return entries.filter((e) => e.status !== "erledigt").length;
}


function sortEntries(list, mode) {
  const sorted = list.slice();
  if (mode === "deadline-desc") {
    sorted.sort((a, b) => parseISO(b.deadline) - parseISO(a.deadline));
  } else if (mode === "created-desc") {
    sorted.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  } else if (mode === "alpha") {
    sorted.sort((a, b) => a.produkt.localeCompare(b.produkt, FW_LOCALE, { sensitivity: "base" }));
  } else {
    // deadline-asc (Standard): offene Einträge zuerst nach Frist, erledigte ans Ende
    sorted.sort((a, b) => {
      if (a.status !== b.status) return a.status === "erledigt" ? 1 : -1;
      return parseISO(a.deadline) - parseISO(b.deadline);
    });
  }
  return sorted;
}

function render() {
  if (advanceSeries()) saveEntries(entries);

  const year = new Date().getFullYear();
  statSavingsLabel.textContent = tr("💶 Gespart {year}", { year });
  if (hasProAccess()) {
    statSavings.textContent = formatEuro(computeSavingsThisYear());
    statSavingsBtn.classList.remove("is-locked");
    statSavingsBtn.setAttribute("aria-label", tr("Gespart {year}: {amount}", { year, amount: statSavings.textContent }));
  } else {
    statSavings.textContent = "🔒";
    statSavingsBtn.classList.add("is-locked");
    statSavingsBtn.setAttribute("aria-label", tr("Gespart {year} – Pro-Funktion, gesperrt", { year }));
  }

  // Garantien laufen als eigener Bereich (Garantie-Archiv) getrennt von
  // den übrigen Fristen — sie tauchen weder in der Hauptliste noch in den
  // Dringend/Bald/Aktiv/Gesamt-Zahlen oben auf.
  const fristEntries = entries.filter((e) => e.type !== "garantie");
  const garantieEntries = entries.filter((e) => e.type === "garantie");

  const active = fristEntries.filter((e) => e.status !== "erledigt");
  const dringend = active.filter((e) => ["dringend", "abgelaufen"].includes(statusOf(e)));
  const bald = active.filter((e) => statusOf(e) === "bald");

  statDringend.textContent = dringend.length;
  statBald.textContent = bald.length;
  statAktiv.textContent = active.length;
  statGesamt.textContent = fristEntries.length;

  const activeGarantien = garantieEntries.filter((e) => e.status !== "erledigt");
  const garantienBaldFaellig = activeGarantien.some((e) => ["dringend", "bald", "abgelaufen"].includes(statusOf(e)));
  // Nicht nur über die Farbe: bald ablaufende Garantien bekommen ein „!“
  statGarantie.textContent = garantienBaldFaellig ? `${activeGarantien.length}!` : String(activeGarantien.length);
  statGarantie.style.color = garantienBaldFaellig ? "var(--amber-ink)" : "var(--ink)";
  $("#stat-garantie-btn").setAttribute("aria-label",
    tr(activeGarantien.length === 1 ? "Garantie-Archiv: {n} Garantie" : "Garantie-Archiv: {n} Garantien", { n: activeGarantien.length }) +
    (garantienBaldFaellig ? tr(", davon mindestens eine läuft bald ab") : ""));

  const query = searchQuery.trim().toLowerCase();
  let visible = fristEntries.filter((e) => {
    if (filter === "aktiv") return e.status !== "erledigt";
    if (filter === "erledigt") return e.status === "erledigt";
    return true;
  });
  if (query) {
    visible = visible.filter((e) => {
      const haystack = [e.produkt, e.notiz, e.referenz, e.versArt ? VERS_ART_LABELS[e.versArt] : "", TYPE_META[e.type] ? TYPE_META[e.type].label : ""].filter(Boolean).join(" ").toLowerCase();
      return haystack.includes(query);
    });
  }
  visible = sortEntries(visible, sortMode);

  listEl.innerHTML = "";
  if (visible.length === 0) {
    listEl.innerHTML = fristEntries.length === 0
      ? `<div class="fw-empty">
          <div class="fw-empty-title">${tr("Noch nichts eingetragen")}</div>
          <p>${tr("Trage eine Bestellung oder ein Abo ein — die Frist wird automatisch berechnet.")}</p>
        </div>`
      : `<div class="fw-empty">
          <div class="fw-empty-title">${tr("Keine Treffer")}</div>
          <p>${tr("Keine Einträge passen zur aktuellen Suche/Filterung.")}</p>
        </div>`;
    return;
  }
  visible.forEach((entry) => listEl.appendChild(renderCard(entry)));
  if (garantieOverlay.style.display === "flex") renderGarantieArchiv();
}

function stampSVG(status, dleft) {
  const meta = STATUS_META[status];
  let big = "", small = "";
  if (status === "erledigt") { big = "OK"; small = tr("ERLEDIGT"); }
  else if (status === "abgelaufen") { big = String(Math.abs(dleft)); small = tr(dleft === -1 ? "TAG ÜBERFÄLLIG" : "TAGE ÜBERFÄLLIG", { n: Math.abs(dleft) }); }
  else if (dleft > 365) {
    // Lange Laufzeiten (v. a. Garantien) in Monaten, damit die Zahl in den Stempel passt.
    const months = Math.floor(dleft / 30.44);
    big = String(months); small = tr("MONATE ÜBRIG", { n: months });
  }
  else if (dleft === 0) { big = "0"; small = tr("HEUTE FÄLLIG"); }
  else { big = String(dleft); small = dleft === 1 ? tr("TAG ÜBRIG") : tr("TAGE ÜBRIG", { n: dleft }); }
  const fontSize = big.length > 3 ? 16 : big.length > 2 ? 20 : 26;
  // Lange Übersetzungen verkleinern, damit sie im inneren Kreis bleiben
  const smallSize = small.length > 14 ? (7.2 * 14 / small.length).toFixed(1) : 7.2;
  return `
  <svg viewBox="0 0 100 100" width="70" height="70" class="fw-stamp" aria-hidden="true">
    <g transform="rotate(-9 50 50)">
      <circle cx="50" cy="50" r="46" fill="none" stroke="${meta.color}" stroke-width="2.5" stroke-dasharray="3 3" opacity="0.85"/>
      <circle cx="50" cy="50" r="38" fill="none" stroke="${meta.color}" stroke-width="1.4" opacity="0.9"/>
      <text x="50" y="48" text-anchor="middle" font-size="${fontSize}" font-weight="800" fill="${meta.color}" font-family="var(--font-mono)">${big}</text>
      <text x="50" y="66" text-anchor="middle" font-size="${smallSize}" font-weight="700" letter-spacing="0.5" fill="${meta.color}" font-family="var(--font-mono)">${small}</text>
    </g>
  </svg>`;
}

// Klartext für Screenreader (der Stempel selbst ist nur Grafik)
function srStatusText(status, dleft) {
  if (status === "erledigt") return tr("erledigt.");
  if (status === "abgelaufen") return tr(Math.abs(dleft) === 1 ? "abgelaufen, seit {n} Tag überfällig." : "abgelaufen, seit {n} Tagen überfällig.", { n: Math.abs(dleft) });
  const label = STATUS_META[status] ? STATUS_META[status].label : "";
  if (dleft === 0) return tr("{label}, heute fällig.", { label });
  if (dleft === 1) return tr("{label}, noch 1 Tag.", { label });
  return tr("{label}, noch {n} Tage.", { label, n: dleft });
}

function metaLine(entry) {
  let base;
  if (entry.type === "retoure") base = tr("Erhalten: {a} · Fristende: {b}", { a: formatDate(entry.erhalten), b: formatDate(entry.deadline) });
  else if (entry.type === "abo") {
    const intervallLabel = { monatlich: tr("monatlich"), jaehrlich: tr("jährlich"), einmalig: tr("einmalig") }[entry.intervall];
    base = `${tr("Frist/Stichtag: {d}", { d: formatDate(entry.deadline) })}${intervallLabel ? ` · ${intervallLabel}` : ""}${entry.serie ? tr(" · 🔁 Serie") : ""}${entry.zugang ? tr(" · 🔑 Login gespeichert") : ""}`;
  }
  else if (entry.type === "strafzettel") base = tr("Zahlungs-/Einspruchsfrist: {d}", { d: formatDate(entry.deadline) });
  else if (entry.type === "rechnung") base = tr("Fällig am: {d}", { d: formatDate(entry.deadline) });
  else if (entry.type === "sonstiges") base = tr("Frist/Stichtag: {d}", { d: formatDate(entry.deadline) });
  else if (entry.type === "garantie") base = `${entry.kaufdatum ? tr("Gekauft: {d}", { d: formatDate(entry.kaufdatum) }) + " · " : ""}${tr("Garantie bis: {d}", { d: formatDate(entry.deadline) })}`;
  else if (entry.type === "versicherung") {
    const parts = [];
    if (entry.versArt && VERS_ART_LABELS[entry.versArt]) parts.push(VERS_ART_LABELS[entry.versArt]);
    if (entry.ablauf) parts.push(tr("Ablauf: {d}", { d: formatDate(entry.ablauf) }));
    parts.push(entry.fristMonate ? tr("Kündigen bis: {d}", { d: formatDate(entry.deadline) }) : tr("Stichtag: {d}", { d: formatDate(entry.deadline) }));
    const zw = ZAHLWEISE_META[entry.zahlweise];
    if (zw) {
      const betrag = Number(entry.betrag);
      parts.push(betrag && zw.proJahr > 1 ? tr("Beitrag {zw} ({amount}/Jahr)", { zw: zw.label, amount: formatEuro(betrag * zw.proJahr) }) : tr("Beitrag {zw}", { zw: zw.label }));
    }
    if (entry.serie) parts.push(tr("🔁 jährlich"));
    base = parts.join(" · ");
  }
  else if (entry.type === "festgeld") {
    const faellig = entry.ablauf || entry.deadline;
    const parts = [tr("Fällig: {d}", { d: formatDate(faellig) })];
    if (entry.zins) parts.push(tr("{p} p. a.", { p: formatProzent(entry.zins) }));
    const zinsen = computeFestgeldZinsen(entry.betrag, entry.zins, entry.beginn, faellig);
    if (zinsen) parts.push(tr("Zinsen ca. {amount}", { amount: formatEuro(zinsen) }));
    if (entry.vorlaufTage) parts.push(tr("Erinnerung: {d}", { d: formatDate(entry.deadline) }));
    base = parts.join(" · ");
  }
  else base = tr("Fristende: {d}", { d: formatDate(entry.deadline) });
  if (entry.referenz) {
    base += ` · ${tr("Ref.:")} ${entry.referenz}`;
  }
  return base;
}

function renderCard(entry) {
  const status = statusOf(entry);
  const dleft = daysUntil(entry.deadline);
  const isErledigt = entry.status === "erledigt";
  const meta = STATUS_META[status];
  // Sicherheit: entry.type kommt bei importierten Backups potenziell von
  // außen. Nie den Rohwert ins HTML einsetzen — nur über die feste
  // TYPE_META-Liste auflösen, sonst neutralen Text anzeigen.
  const typeLabel = TYPE_META[entry.type] ? TYPE_META[entry.type].label : tr("Eintrag");

  const card = document.createElement("div");
  card.className = `fw-card ${isErledigt ? "is-erledigt" : ""}`;
  card.setAttribute("role", "listitem");
  card.innerHTML = `
    ${stampSVG(status, dleft)}
    <div class="fw-card-body">
      <span class="fw-sr-only fw-sr-status"></span>
      <div class="fw-card-top" aria-hidden="true">
        <span class="fw-type-badge"></span>
        <span class="fw-type-badge" style="color:${meta.color};border-color:${meta.color}">${meta.label}</span>
      </div>
      <div class="fw-title-row">
        <p class="fw-produkt ${isErledigt ? "strike" : ""}" role="heading" aria-level="2"></p>
        ${entry.betrag !== null && entry.betrag !== undefined && entry.betrag !== "" ? `<p class="fw-amount"></p>` : ""}
      </div>
      <p class="fw-meta"></p>
      ${entry.notiz ? `<p class="fw-notiz"></p>` : ""}
      ${entry.type === "rechnung" && entry.iban ? `<p class="fw-notiz" id="iban-line" style="font-family:var(--font-mono)"></p>` : ""}
      <div class="fw-actions">
        <button class="fw-action" data-action="toggle">${isErledigt ? tr("Wieder aktivieren") : tr("Als erledigt markieren")}</button>
        ${entry.beleg ? `<button class="fw-action" data-action="view">${tr("Beleg ansehen")}</button>` : ""}
        ${entry.type === "abo" ? `<button class="fw-action" data-action="zugang">${entry.zugang ? tr("🔑 Zugangsdaten") : tr("🔑 Zugang hinzufügen")}</button>` : ""}
        ${entry.type === "abo" || entry.type === "versicherung" ? `<button class="fw-action" data-action="letter">${tr("Kündigung erstellen")}</button>` : ""}
        ${entry.type === "abo" || entry.type === "versicherung" ? `<button class="fw-action" data-action="compare">${tr("Alternativen vergleichen")}</button>` : ""}
        ${entry.type === "festgeld" ? `<button class="fw-action" data-action="compare">${tr("Zinsen vergleichen")}</button>` : ""}
        ${entry.type === "strafzettel" ? `<button class="fw-action" data-action="letter">${tr("Einspruch erstellen")}</button>` : ""}
        ${entry.type === "rechnung" && entry.iban ? `<button class="fw-action" data-action="copy-iban">${tr("IBAN kopieren")}</button>` : ""}
        <button class="fw-action danger" data-action="delete">${tr("Löschen")}</button>
      </div>
    </div>
  `;
  card.querySelector(".fw-type-badge").textContent = typeLabel;
  card.querySelector(".fw-sr-status").textContent = `${typeLabel}, ${srStatusText(status, dleft)}`;
  // Buttons mit Eintragsnamen, damit „Löschen“ & Co. im Screenreader eindeutig sind
  card.querySelectorAll(".fw-action").forEach((b) => b.setAttribute("aria-label", `${b.textContent.replace(/^[^\p{L}\p{N}]+/u, "")}: ${entry.produkt}`));
  const zugangBtn = card.querySelector('[data-action="zugang"]');
  if (zugangBtn) zugangBtn.addEventListener("click", () => openZugangDialog(entry.id));
  // Texte per textContent setzen (XSS-sicher bei Nutzereingaben)
  card.querySelector(".fw-produkt").textContent = entry.produkt;
  const amountEl = card.querySelector(".fw-amount");
  if (amountEl) amountEl.textContent = formatEuro(Number(entry.betrag));
  card.querySelector(".fw-meta").textContent = metaLine(entry);
  if (entry.notiz) card.querySelector(".fw-notiz").textContent = entry.notiz;
  const ibanLine = card.querySelector("#iban-line");
  if (ibanLine) {
    ibanLine.textContent = `${entry.empfaenger ? entry.empfaenger + " · " : ""}${entry.iban}`;
  }

  card.querySelector('[data-action="toggle"]').addEventListener("click", () => {
    if (entry.status === "erledigt") {
      // Wieder aktivieren erhöht die Zahl offener Einträge -> Limit beachten
      if (!hasProAccess() && countOpenEntries() >= FREE_ENTRY_LIMIT) {
        openProPaywall(tr("Die Gratis-Version erlaubt {n} offene Einträge.", { n: FREE_ENTRY_LIMIT }));
        return;
      }
      entry.status = "aktiv";
      entry.erledigtAm = null;
    } else {
      entry.status = "erledigt";
      entry.erledigtAm = toISO(new Date());
    }
    saveEntries(entries);
    render();
  });
  const viewBtn = card.querySelector('[data-action="view"]');
  if (viewBtn) viewBtn.addEventListener("click", () => openViewer(entry.beleg));
  const letterBtn = card.querySelector('[data-action="letter"]');
  if (letterBtn) letterBtn.addEventListener("click", () => {
    try {
      generateLetterPdf(entry);
    } catch (err) {
      console.error("Schreiben fehlgeschlagen:", err);
      window.alert(tr("Das Schreiben konnte nicht erstellt werden.") + "\n\n(" + String((err && err.message) || err).slice(0, 120) + ")");
    }
  });
  const compareBtn = card.querySelector('[data-action="compare"]');
  if (compareBtn) compareBtn.addEventListener("click", () => openComparePopup(entry));
  const copyIbanBtn = card.querySelector('[data-action="copy-iban"]');
  if (copyIbanBtn) {
    copyIbanBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(entry.iban.replace(/\s+/g, ""));
        copyIbanBtn.textContent = tr("Kopiert ✓");
        setTimeout(() => { copyIbanBtn.textContent = tr("IBAN kopieren"); }, 1500);
      } catch (e) {
        window.alert(entry.iban);
      }
    });
  }
  card.querySelector('[data-action="delete"]').addEventListener("click", () => {
    if (!confirm(tr("\"{name}\" wirklich löschen?", { name: entry.produkt }))) return;
    entries = entries.filter((e) => e.id !== entry.id);
    saveEntries(entries);
    render();
  });

  return card;
}

/* ---------- Tabs ---------- */

document.querySelectorAll(".fw-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    filter = btn.dataset.filter;
    document.querySelectorAll(".fw-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    render();
  });
});

const searchInput = $("#search-input");
const sortSelect = $("#sort-select");
searchInput.addEventListener("input", () => {
  searchQuery = searchInput.value;
  render();
});
sortSelect.addEventListener("change", () => {
  sortMode = sortSelect.value;
  render();
});

/* ---------- Modal: neue Frist ---------- */

const overlay = $("#fw-overlay");
const form = $("#fw-form");
const typeOpts = document.querySelectorAll(".fw-type-opt");
// Jeder Typ (außer "retoure", der die 14-Tage-Berechnung nutzt) hat ein
// eigenes Datumsfeld, in das der Stichtag direkt eingetragen wird.
const DIRECT_DATE_FIELDS = {
  abo: { field: $("#field-abo"), input: $("#input-abo") },
  strafzettel: { field: $("#field-strafzettel"), input: $("#input-strafzettel") },
  rechnung: { field: $("#field-rechnung"), input: $("#input-rechnung") },
  sonstiges: { field: $("#field-sonstiges"), input: $("#input-sonstiges") },
};
const fieldVersicherung = $("#field-versicherung");
const versArtInput = $("#input-vers-art");
const versAblaufInput = $("#input-vers-ablauf");
const versFristInput = $("#input-vers-frist");
const versZahlweiseInput = $("#input-vers-zahlweise");
const versSerieInput = $("#input-vers-serie");
const versSerieRow = $("#vers-serie-row");
const fieldFestgeld = $("#field-festgeld");
const fgBeginnInput = $("#input-fg-beginn");
const fgLaufzeitInput = $("#input-fg-laufzeit");
const fgFaelligInput = $("#input-fg-faellig");
const fgZinsInput = $("#input-fg-zins");
const fgVorlaufInput = $("#input-fg-vorlauf");
const fgZinsenLine = $("#fg-zinsen-line");
const labelProdukt = $("#label-produkt");
const labelBetrag = $("#label-betrag");
const labelPreview = $("#label-preview");
let versFristTouched = false;
// Feldbeschriftungen, die je nach Kategorie wechseln
const TYPE_FORM_TEXTS = {
  default: { produkt: tr("Produkt / Anbieter"), produktPh: tr("z. B. Winterjacke, Zalando"), betrag: tr("Betrag in € (optional)"), betragPh: tr("z. B. 49,90"), preview: tr("Berechnetes Fristende"), notizPh: tr("z. B. Bestellnummer, Rücksendegrund …") },
  versicherung: { produkt: tr("Versicherer / Tarif"), produktPh: tr("z. B. HUK-COBURG Kfz"), betrag: tr("Beitrag in € pro Zahlung (optional)"), betragPh: tr("z. B. 39,90"), preview: tr("Kündigung spätestens bis"), notizPh: tr("z. B. Kennzeichen, Selbstbeteiligung, Ansprechpartner …") },
  festgeld: { produkt: tr("Bank / Anlage"), produktPh: tr("z. B. Consorsbank Festgeld 12 Monate"), betrag: tr("Anlagebetrag in € (optional)"), betragPh: tr("z. B. 10.000"), preview: tr("Erinnerung am"), notizPh: tr("z. B. Referenzkonto, was danach mit dem Geld passieren soll …") },
};
const erhaltenField = $("#field-erhalten");
const erhaltenInput = $("#input-erhalten");
const produktInput = $("#input-produkt");
const betragInput = $("#input-betrag");
const notizInput = $("#input-notiz");
const fieldReferenz = $("#field-referenz");
const labelReferenz = $("#label-referenz");
const hintReferenz = $("#hint-referenz");
const referenzInput = $("#input-referenz");
const fieldAdresse = $("#field-adresse");
const labelAdresse = $("#label-adresse");
const adresseInput = $("#input-adresse");
const fieldZahlung = $("#field-zahlung");
const empfaengerInput = $("#input-empfaenger");
const ibanInput = $("#input-iban");
const fieldGarantie = $("#field-garantie");
const intervallInput = $("#input-intervall");
const serieInput = $("#input-serie");
const serieRow = $("#serie-row");
const formTitle = $("#fw-form-title");
const fieldArt = $("#field-art");
const kaufdatumInput = $("#input-kaufdatum");
const garantiedauerInput = $("#input-garantiedauer");
const fileInput = $("#input-file");
const previewLine = $("#preview-line");
const fileRow = $("#file-row");
const fileError = $("#file-error");
const fileAddPageInput = $("#input-file-addpage");
const fileAddPageCameraInput = $("#input-file-addpage-camera");
const pageThumbs = $("#page-thumbs");
const btnAddPage = $("#btn-add-page");
const ocrStatus = $("#ocr-status");
const ocrSpinner = $("#ocr-spinner");
const ocrStatusText = $("#ocr-status-text");
const saveBtn = $("#btn-save");

let currentType = "retoure";
let currentBelegDraft = null;
let currentBelegPages = []; // mehrere Foto-Seiten desselben Belegs (nur bei Fotos, nicht bei PDF)
// Verhindert, dass eine spät eintreffende OCR-Vermutung ein Feld
// überschreibt, das der Mensch inzwischen selbst bearbeitet hat.
let dateTouched = false;
let betragTouched = false;
let produktTouched = false;
let referenzTouched = false;
let ibanTouched = false;
let empfaengerTouched = false;
// Getrennt von "Touched": merkt sich, ob ein Feld schon durch die
// Texterkennung EINER vorherigen Seite gefüllt wurde, damit eine weitere
// Seite Lücken auffüllt statt einen bereits guten Treffer zu überschreiben.
let dateAutoFilled = false;
let betragAutoFilled = false;
let produktAutoFilled = false;
let produktAutoScore = 0;
let referenzAutoFilled = false;
let ibanAutoFilled = false;
let empfaengerAutoFilled = false;

const REFERENZ_LABELS = {
  abo: { label: tr("Kundennummer (optional)"), hint: tr("Wird, falls angegeben, im Kündigungsschreiben genannt.") },
  strafzettel: { label: tr("Aktenzeichen / Bescheidnummer (optional)"), hint: tr("Wird, falls angegeben, im Einspruchsschreiben genannt.") },
  rechnung: { label: tr("Rechnungs-/Verwendungszweck-Nummer (optional)"), hint: tr("Praktisch als Verwendungszweck bei der Überweisung.") },
  sonstiges: { label: tr("Referenz/Nummer (optional)"), hint: tr("Beliebige Notiznummer, falls hilfreich.") },
  versicherung: { label: tr("Versicherungsscheinnummer (optional)"), hint: tr("Wird, falls angegeben, im Kündigungsschreiben genannt.") },
  festgeld: { label: tr("Konto-/Vertragsnummer (optional)"), hint: tr("Praktisch, wenn du der Bank vor Fälligkeit Bescheid gibst.") },
};

function setVisibleFields(type) {
  erhaltenField.style.display = type === "retoure" ? "block" : "none";
  Object.entries(DIRECT_DATE_FIELDS).forEach(([key, { field }]) => {
    field.style.display = key === type ? "block" : "none";
  });

  const refMeta = REFERENZ_LABELS[type];
  fieldReferenz.style.display = refMeta ? "block" : "none";
  if (refMeta) {
    labelReferenz.textContent = refMeta.label;
    hintReferenz.textContent = refMeta.hint;
  }

  const showAdresse = type === "abo" || type === "strafzettel" || type === "versicherung";
  fieldAdresse.style.display = showAdresse ? "block" : "none";
  if (showAdresse) {
    labelAdresse.textContent = type === "abo" ? tr("Anbieter-Adresse (optional)") : type === "versicherung" ? tr("Adresse des Versicherers (optional)") : tr("Behörden-/Anbieteradresse (optional)");
    adresseInput.placeholder = type === "abo"
      ? tr("Firma GmbH\nMusterstraße 2\n12345 Musterstadt")
      : type === "versicherung"
        ? tr("Versicherung AG\nMusterstraße 2\n12345 Musterstadt")
        : tr("Bußgeldstelle Musterstadt\nMusterstraße 2\n12345 Musterstadt");
  }
  fieldVersicherung.style.display = type === "versicherung" ? "block" : "none";
  fieldFestgeld.style.display = type === "festgeld" ? "block" : "none";
  const texts = TYPE_FORM_TEXTS[type] || TYPE_FORM_TEXTS.default;
  labelProdukt.textContent = texts.produkt;
  produktInput.placeholder = texts.produktPh;
  labelBetrag.textContent = texts.betrag;
  betragInput.placeholder = texts.betragPh;
  labelPreview.textContent = texts.preview;
  notizInput.placeholder = texts.notizPh;

  fieldZahlung.style.display = type === "rechnung" ? "block" : "none";
  fieldGarantie.style.display = type === "garantie" ? "block" : "none";
}

function openModal(presetType) {
  if (!hasProAccess() && countOpenEntries() >= FREE_ENTRY_LIMIT) {
    openProPaywall(tr("Die Gratis-Version erlaubt {n} offene Einträge. Erledigte Einträge zählen nicht mit.", { n: FREE_ENTRY_LIMIT }));
    return;
  }
  currentType = presetType || "retoure";
  if (isProType(currentType) && !hasProAccess()) currentType = "retoure";
  updateTypeLocks();
  currentBelegDraft = null;
  currentBelegPages = [];
  dateTouched = false;
  betragTouched = false;
  produktTouched = false;
  referenzTouched = false;
  ibanTouched = false;
  empfaengerTouched = false;
  dateAutoFilled = false;
  betragAutoFilled = false;
  produktAutoFilled = false;
  produktAutoScore = 0;
  referenzAutoFilled = false;
  ibanAutoFilled = false;
  empfaengerAutoFilled = false;
  produktInput.value = "";
  betragInput.value = "";
  notizInput.value = "";
  referenzInput.value = "";
  adresseInput.value = "";
  empfaengerInput.value = "";
  ibanInput.value = "";
  erhaltenInput.value = toISO(new Date());
  kaufdatumInput.value = toISO(new Date());
  garantiedauerInput.value = "2";
  intervallInput.value = "monatlich";
  serieInput.checked = false;
  resetZugangFormFields();
  serieRow.classList.toggle("is-locked", !hasProAccess());
  versArtInput.value = "";
  versAblaufInput.value = toISO(new Date(new Date().getFullYear() + 1, 0, 1));
  versFristInput.value = "3";
  versFristTouched = false;
  versZahlweiseInput.value = "jaehrlich";
  versSerieInput.checked = false;
  versSerieRow.classList.toggle("is-locked", !hasProAccess());
  fgBeginnInput.value = toISO(new Date());
  fgLaufzeitInput.value = "12";
  fgFaelligInput.value = toISO(addMonths(new Date(), 12));
  fgZinsInput.value = "";
  fgVorlaufInput.value = "14";
  Object.values(DIRECT_DATE_FIELDS).forEach(({ input }) => { input.value = toISO(addDays(new Date(), 14)); });
  fileInput.value = "";
  fileAddPageInput.value = "";
  fileAddPageCameraInput.value = "";
  fileRow.style.display = "none";
  pageThumbs.style.display = "none";
  pageThumbs.innerHTML = "";
  btnAddPage.style.display = "none";
  fileError.style.display = "none";
  ocrStatus.style.display = "none";
  typeOpts.forEach((o) => o.classList.toggle("active", o.dataset.type === currentType));
  // Garantie wird nicht über die normale Kategorie-Auswahl angelegt
  // (seltener gebraucht), sondern nur über das Garantie-Archiv — dort ist
  // der Typ schon feststehend, die Auswahl wird dann ausgeblendet.
  fieldArt.style.display = presetType ? "none" : "block";
  formTitle.textContent = presetType === "garantie" ? tr("Neue Garantie eintragen") : tr("Neue Frist eintragen");
  setVisibleFields(currentType);
  updatePreview();
  overlay.style.display = "flex";
  produktInput.focus();
}
function closeModal() {
  overlay.style.display = "none";
  // Keine Klartext-Zugangsdaten im (versteckten) Formular stehen lassen
  zugangLoginInput.value = "";
  zugangPwInput.value = "";
  zugangUrlInput.value = "";
}

function activeDateInput() {
  if (currentType === "retoure") return erhaltenInput;
  if (currentType === "garantie") return kaufdatumInput;
  if (currentType === "versicherung") return versAblaufInput;
  if (currentType === "festgeld") return fgFaelligInput;
  const conf = DIRECT_DATE_FIELDS[currentType];
  return conf ? conf.input : null;
}

function currentDeadline() {
  if (currentType === "retoure") return computeRetourenDeadline(erhaltenInput.value || toISO(new Date()));
  if (currentType === "garantie") return computeGarantieEnde(kaufdatumInput.value || toISO(new Date()), garantiedauerInput.value || 0);
  if (currentType === "versicherung") return computeVersKuendigungBis(versAblaufInput.value || toISO(new Date()), versFristInput.value);
  if (currentType === "festgeld") return computeFestgeldErinnerung(fgFaelligInput.value || toISO(new Date()), fgVorlaufInput.value);
  const conf = DIRECT_DATE_FIELDS[currentType];
  return (conf && conf.input.value) || toISO(new Date());
}
function updatePreview() {
  const deadline = currentDeadline();
  const d = daysUntil(deadline);
  const rest = d >= 0
    ? tr(d === 1 ? "noch {n} Tag" : "noch {n} Tage", { n: d })
    : tr(Math.abs(d) === 1 ? "{n} Tag überfällig" : "{n} Tage überfällig", { n: Math.abs(d) });
  previewLine.textContent = `${formatDate(deadline)} (${rest})`;
  if (currentType === "festgeld") {
    const zins = parseBetragInput(fgZinsInput.value);
    const betrag = parseBetragInput(betragInput.value);
    const zinsen = computeFestgeldZinsen(betrag, zins, fgBeginnInput.value, fgFaelligInput.value);
    fgZinsenLine.style.display = zinsen ? "block" : "none";
    if (zinsen) fgZinsenLine.textContent = tr("Zinsen bis zur Fälligkeit: ca. {amount} (vor Steuern)", { amount: formatEuro(zinsen) });
  }
}

typeOpts.forEach((opt) => {
  opt.addEventListener("click", () => {
    if (isProType(opt.dataset.type) && !hasProAccess()) {
      closeModal();
      openProPaywall(PRO_TYPE_REASON);
      return;
    }
    currentType = opt.dataset.type;
    typeOpts.forEach((o) => o.classList.toggle("active", o === opt));
    setVisibleFields(currentType);
    updatePreview();
  });
});
erhaltenInput.addEventListener("input", () => { dateTouched = true; });
kaufdatumInput.addEventListener("input", () => { dateTouched = true; });
serieInput.addEventListener("change", () => {
  if (!hasProAccess()) {
    serieInput.checked = false;
    openProPaywall(tr("Abo-Serien sind eine Pro-Funktion."));
    return;
  }
  if (intervallInput.value === "einmalig") {
    serieInput.checked = false;
  }
});
intervallInput.addEventListener("change", () => {
  if (intervallInput.value === "einmalig") serieInput.checked = false;
});
kaufdatumInput.addEventListener("change", updatePreview);
// Versicherung
versAblaufInput.addEventListener("input", () => { dateTouched = true; });
versAblaufInput.addEventListener("change", updatePreview);
versFristInput.addEventListener("change", () => { versFristTouched = true; updatePreview(); });
versArtInput.addEventListener("change", () => {
  // Kfz: Hauptfälligkeit meist 01.01., Kündigung 1 Monat vorher (30.11.)
  if (!versFristTouched) versFristInput.value = versArtInput.value === "kfz" ? "1" : "3";
  updatePreview();
});
versSerieInput.addEventListener("change", () => {
  if (!hasProAccess()) {
    versSerieInput.checked = false;
    openProPaywall(tr("Jährliche Erinnerungen sind eine Pro-Funktion."));
  }
});
// Festgeld: Fälligkeit aus Beginn + Laufzeit, direkt eintragen geht auch
function updateFestgeldFaellig() {
  const monate = Number(fgLaufzeitInput.value);
  if (monate && fgBeginnInput.value) fgFaelligInput.value = toISO(addMonths(parseISO(fgBeginnInput.value), monate));
  updatePreview();
}
fgBeginnInput.addEventListener("change", updateFestgeldFaellig);
fgLaufzeitInput.addEventListener("change", updateFestgeldFaellig);
fgFaelligInput.addEventListener("input", () => { dateTouched = true; });
fgFaelligInput.addEventListener("change", () => {
  // Passt das Datum nicht mehr zur gewählten Laufzeit -> "Individuell"
  const monate = Number(fgLaufzeitInput.value);
  if (monate && fgBeginnInput.value && fgFaelligInput.value !== toISO(addMonths(parseISO(fgBeginnInput.value), monate))) {
    fgLaufzeitInput.value = "";
  }
  updatePreview();
});
fgVorlaufInput.addEventListener("change", updatePreview);
fgZinsInput.addEventListener("input", () => {
  const cleaned = fgZinsInput.value.replace(/[^\d.,]/g, "");
  if (cleaned !== fgZinsInput.value) fgZinsInput.value = cleaned;
  fgZinsInput.setCustomValidity("");
  updatePreview();
});
garantiedauerInput.addEventListener("input", updatePreview);
erhaltenInput.addEventListener("change", updatePreview);
Object.values(DIRECT_DATE_FIELDS).forEach(({ input }) => {
  input.addEventListener("input", () => { dateTouched = true; });
  input.addEventListener("change", updatePreview);
});
betragInput.addEventListener("input", () => {
  betragTouched = true;
  betragInput.setCustomValidity("");
  // nur Ziffern, Komma und Punkt zulassen (wie ein Zahlenfeld)
  const cleaned = betragInput.value.replace(/[^\d.,]/g, "");
  if (cleaned !== betragInput.value) betragInput.value = cleaned;
  if (currentType === "festgeld") updatePreview();
});
referenzInput.addEventListener("input", () => { referenzTouched = true; });
ibanInput.addEventListener("input", () => { ibanTouched = true; });
empfaengerInput.addEventListener("input", () => { empfaengerTouched = true; });
produktInput.addEventListener("input", () => {
  produktTouched = true;
  saveBtn.disabled = !produktInput.value.trim();
});

fileInput.addEventListener("change", async () => {
  const file = fileInput.files && fileInput.files[0];
  if (!file) return;
  fileError.style.display = "none";
  ocrStatus.style.display = "none";
  pageThumbs.style.display = "none";
  pageThumbs.innerHTML = "";
  btnAddPage.style.display = "none";
  currentBelegPages = [];
  try {
    if (isPdfFile(file)) {
      if (file.size > 2.5 * 1024 * 1024) {
        fileError.textContent = tr("PDF ist größer als 2,5 MB — es wird nur der Dateiname gespeichert.");
        fileError.style.display = "block";
        currentBelegDraft = { name: file.name, mime: "application/pdf", dataUrl: null };
        showFileRow();
        runOcr(file); // Texterkennung funktioniert unabhängig von der Speicherung
        return;
      }
      const reader = new FileReader();
      reader.onload = (ev) => {
        let dataUrl = ev.target.result;
        // Ohne MIME-Typ liefert FileReader "data:application/octet-stream" — korrigieren,
        // damit die PDF-Vorschau den Beleg später als PDF öffnet.
        if (typeof dataUrl === "string") dataUrl = dataUrl.replace(/^data:(application\/octet-stream)?;base64,/, "data:application/pdf;base64,");
        currentBelegDraft = { name: file.name, mime: "application/pdf", dataUrl };
        showFileRow();
      };
      reader.onerror = () => {
        fileError.textContent = tr("Die Datei konnte nicht gelesen werden. Liegt sie nur in der Cloud (z. B. Google Drive), lade sie zuerst auf das Gerät herunter.");
        fileError.style.display = "block";
      };
      reader.readAsDataURL(file);
      runOcr(file);
    } else {
      const dataUrl = await resizeImage(file);
      currentBelegPages = [dataUrl];
      currentBelegDraft = { name: file.name, mime: "image/jpeg", dataUrl, pages: currentBelegPages };
      fileRow.style.display = "none";
      renderPageThumbs();
      btnAddPage.style.display = "flex";
      runOcr(file); // im Hintergrund, blockiert das Formular nicht
    }
  } catch (e) {
    fileError.textContent = tr("Datei konnte nicht gelesen werden. Unterstützt werden Fotos (JPG, PNG) und PDF.");
    fileError.style.display = "block";
  }
});

// Zwei getrennte Wege für weitere Seiten: Android (ab 14) öffnet bei
// reinen Bild-Feldern die Fotoauswahl OHNE Kamera — deshalb gibt es einen
// eigenen Kamera-Knopf (capture), der direkt die Kamera startet.
$("#btn-add-page-camera").addEventListener("click", () => {
  fileAddPageCameraInput.value = "";
  fileAddPageCameraInput.click();
});
$("#btn-add-page-gallery").addEventListener("click", () => {
  fileAddPageInput.value = "";
  fileAddPageInput.click();
});

const MAX_BELEG_PAGES = 10;

async function handleAddPageInput(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  fileError.style.display = "none";
  if (currentBelegPages.length >= MAX_BELEG_PAGES) {
    fileError.textContent = tr("Maximal {n} Seiten pro Beleg.", { n: MAX_BELEG_PAGES });
    fileError.style.display = "block";
    return;
  }
  try {
    const dataUrl = await resizeImage(file);
    currentBelegPages.push(dataUrl);
    updateBelegDraftFromPages();
    renderPageThumbs();
    runOcr(file); // füllt nur noch offene Lücken, siehe die *AutoFilled-Sperren in runOcr()
  } catch (e) {
    fileError.textContent = tr("Seite konnte nicht gelesen werden. Bitte ein Foto (JPG oder PNG) wählen.");
    fileError.style.display = "block";
  }
}
fileAddPageInput.addEventListener("change", () => handleAddPageInput(fileAddPageInput));
fileAddPageCameraInput.addEventListener("change", () => handleAddPageInput(fileAddPageCameraInput));

function updateBelegDraftFromPages() {
  currentBelegDraft = {
    name: currentBelegPages.length > 1 ? tr("Beleg ({n} Seiten)", { n: currentBelegPages.length }) : (currentBelegDraft && currentBelegDraft.name) || tr("Beleg"),
    mime: "image/jpeg",
    dataUrl: currentBelegPages[0] || null,
    pages: currentBelegPages,
  };
}

function renderPageThumbs() {
  pageThumbs.innerHTML = "";
  if (!currentBelegPages.length) {
    pageThumbs.style.display = "none";
    btnAddPage.style.display = "none";
    return;
  }
  pageThumbs.style.display = "flex";
  btnAddPage.style.display = currentBelegPages.length < MAX_BELEG_PAGES ? "flex" : "none";
  currentBelegPages.forEach((src, idx) => {
    const wrap = document.createElement("div");
    wrap.className = "fw-page-thumb-wrap";
    const img = document.createElement("img");
    img.src = src;
    const num = document.createElement("span");
    num.className = "fw-page-thumb-num";
    num.textContent = String(idx + 1);
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "fw-page-thumb-remove";
    removeBtn.setAttribute("aria-label", tr("Seite entfernen"));
    removeBtn.textContent = "×";
    removeBtn.addEventListener("click", () => {
      currentBelegPages.splice(idx, 1);
      if (currentBelegPages.length === 0) {
        currentBelegDraft = null;
        fileInput.value = "";
      } else {
        updateBelegDraftFromPages();
      }
      renderPageThumbs();
    });
    wrap.appendChild(img);
    wrap.appendChild(num);
    wrap.appendChild(removeBtn);
    pageThumbs.appendChild(wrap);
  });
}

// Liefert erkannten Text — aus der Textebene eines PDFs (mit OCR-Fallback
// für gescannte PDFs) oder per Bild-OCR für Fotos.
async function getTextFromFile(file) {
  if (isPdfFile(file)) return extractTextFromPdf(file);
  // Eigene, größere und aufbereitete Version nur für die Texterkennung — die
  // gespeicherte Beleg-Vorschau bleibt bei der kleineren Auflösung.
  const ocrCanvas = await prepareImageForOcr(file);
  const worker = await getOcrWorker();
  const { data } = await worker.recognize(ocrCanvas);
  return { text: (data && data.text) || "", lines: linesFromTesseractData(data) };
}

function setOcrStatus(state, text) {
  // state: "loading" | "success" | "neutral"
  ocrStatus.style.display = "flex";
  ocrStatus.className = `fw-ocr-status is-${state}`;
  ocrSpinner.style.display = state === "loading" ? "block" : "none";
  ocrStatusText.textContent = text;
}

async function runOcr(file) {
  // Deutlich sichtbarer Hinweis, solange der Scan läuft — leicht zu
  // übersehen, wenn es nur ein kleiner grauer Text ist.
  setOcrStatus("loading", isPdfFile(file) ? tr("PDF wird gelesen …") : tr("Beleg wird gelesen …"));
  try {
    const raw = await getTextFromFile(file);
    const text = normalizeOcrText(raw.text);
    const lines = raw.lines;
    const applied = [];

    if (!dateTouched && !dateAutoFilled) {
      const guessedDate = parseDateFromText(text, currentType);
      const input = activeDateInput();
      if (guessedDate && input) {
        input.value = toISO(guessedDate);
        if (currentType === "festgeld") fgLaufzeitInput.value = "";
        updatePreview();
        dateAutoFilled = true;
        applied.push(tr("Datum"));
      }
    }
    if (!betragTouched && !betragAutoFilled) {
      const amount = parseAmountFromText(text);
      if (amount !== null && !isNaN(amount)) {
        betragInput.value = formatBetragInput(amount);
        betragAutoFilled = true;
        applied.push(tr("Betrag"));
      }
    }
    // Anbieter/Absender: Punktesystem aus mehreren Hinweisen (Absender-
    // Kennzeichnung, Rücksendezeile, Rechtsform, Briefkopf, Zahlungsempfänger …),
    // siehe detectProvider(). Ist der Anbieter nicht gut gekennzeichnet, wird
    // der Zahlungsempfänger übernommen.
    const providerInfo = detectProvider(text, lines, currentType, loadSender());
    const headerGuess = providerInfo.provider;
    if (!produktTouched && headerGuess) {
      const fresh = !produktAutoFilled && !produktInput.value.trim();
      // Bei weiteren Seiten einen deutlich sichereren Treffer nachträglich übernehmen
      const better = produktAutoFilled && providerInfo.score > produktAutoScore + 1.5 && produktInput.value.trim() !== headerGuess;
      if (fresh || better) {
        produktInput.value = headerGuess;
        saveBtn.disabled = false;
        produktAutoFilled = true;
        produktAutoScore = providerInfo.score;
        applied.push(tr("Anbieter"));
      }
    }
    if (!referenzTouched && !referenzAutoFilled && (REFERENZ_LABELS[currentType])) {
      const ref = parseReferenceFromText(text, currentType);
      if (ref) {
        referenzInput.value = ref;
        referenzAutoFilled = true;
        applied.push(tr({ rechnung: "Referenznummer", abo: "Kundennummer", versicherung: "Versicherungsscheinnummer", festgeld: "Kontonummer", sonstiges: "Referenz" }[currentType] || "Aktenzeichen"));
      }
    }
    if (currentType === "versicherung") {
      const art = parseVersArtFromText(text);
      if (art && !versArtInput.value) {
        versArtInput.value = art;
        if (!versFristTouched) versFristInput.value = art === "kfz" ? "1" : "3";
        applied.push(tr("Versicherungsart"));
      }
      const zw = parseZahlweiseFromText(text);
      if (zw) { versZahlweiseInput.value = zw; applied.push(tr("Zahlweise")); }
      updatePreview();
    }
    if (currentType === "festgeld" && !fgZinsInput.value.trim()) {
      const zins = parseZinsFromText(text);
      if (zins) {
        fgZinsInput.value = FW_LANG === "en" ? String(zins) : String(zins).replace(".", ",");
        applied.push(tr("Zinssatz"));
        updatePreview();
      }
    }
    if (currentType === "rechnung") {
      if (!ibanTouched && !ibanAutoFilled) {
        const iban = parseIbanFromText(text);
        if (iban) {
          ibanInput.value = formatIban(iban);
          ibanAutoFilled = true;
          applied.push("IBAN");
        }
      }
      if (!empfaengerTouched && !empfaengerAutoFilled) {
        // Gleiches Verfahren wie beim Anbieter: erst explizites Stichwort
        // ("Zahlungsempfänger", "Kontoinhaber" …), sonst dieselbe
        // Kopfzeilen-Erkennung, sonst als letzte Rückfallebene das bereits
        // erkannte Anbieter-Feld.
        const recipient = providerInfo.recipient || headerGuess || produktInput.value.trim() || null;
        if (recipient) {
          empfaengerInput.value = recipient;
          empfaengerAutoFilled = true;
          applied.push(tr("Zahlungsempfänger"));
        }
      }
    }

    if (applied.length) {
      setOcrStatus("success", tr("Aus dem Beleg erkannt: {fields} — bitte prüfen.", { fields: applied.join(", ") }));
    } else {
      setOcrStatus("neutral", tr("Auf dieser Seite konnte nichts Eindeutiges (mehr) erkannt werden."));
    }
  } catch (e) {
    console.warn("Texterkennung fehlgeschlagen:", e);
    const msg = String((e && e.message) || e || "");
    if (navigator.onLine === false) {
      setOcrStatus("neutral", tr("Keine Internetverbindung — die Texterkennung braucht beim ersten Mal Internet. Der Beleg ist trotzdem gespeichert, die Felder kannst du von Hand ausfüllen."));
    } else if (/password/i.test(msg)) {
      setOcrStatus("neutral", tr("Das PDF ist passwortgeschützt und kann nicht gelesen werden. Der Beleg ist trotzdem gespeichert."));
    } else if (/invalid pdf|corrupt|unexpected/i.test(msg)) {
      setOcrStatus("neutral", tr("Das PDF konnte nicht gelesen werden (Datei beschädigt oder kein echtes PDF)."));
    } else {
      setOcrStatus("neutral", tr("Automatische Erkennung hat diesmal nicht geklappt — bitte die Felder von Hand ausfüllen."));
    }
  }
}
function showFileRow() {
  fileRow.style.display = "flex";
  fileRow.innerHTML = "";
  if (currentBelegDraft.dataUrl && currentBelegDraft.mime !== "application/pdf") {
    const img = document.createElement("img");
    img.src = currentBelegDraft.dataUrl;
    img.className = "fw-file-thumb";
    fileRow.appendChild(img);
  } else {
    const span = document.createElement("span");
    span.textContent = "📄";
    fileRow.appendChild(span);
  }
  const name = document.createElement("span");
  name.textContent = currentBelegDraft.name;
  fileRow.appendChild(name);
}

$("#btn-add").addEventListener("click", () => openModal());
$("#fab-add").addEventListener("click", () => openModal());
$("#btn-cancel").addEventListener("click", closeModal);
overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) closeModal(); });

/* =========================================================
   Zugangsdaten-Tresor (Abos)
   ---------------------------------------------------------
   Login, Passwort und Login-Seite werden mit AES-GCM (256 Bit)
   verschlüsselt. Der Schlüssel wird einmalig auf dem Gerät erzeugt und
   als NICHT exportierbarer CryptoKey in IndexedDB abgelegt: Er kann
   nicht ausgelesen oder kopiert werden, nur diese App kann damit ver-
   und entschlüsseln. In fw_entries (localStorage) und in Backups ohne
   Passwort steht nie Klartext.
   ========================================================= */
const VAULT_DB = "fw-vault";
const VAULT_STORE = "keys";
const VAULT_KEY_ID = "zugang-v1";
let vaultKeyCache = null;

function vaultAvailable() {
  return !!(window.isSecureContext && window.crypto && window.crypto.subtle && window.indexedDB);
}
function openVaultDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(VAULT_DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(VAULT_STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB nicht verfügbar"));
    req.onblocked = () => reject(new Error("IndexedDB blockiert"));
  });
}
function vaultTx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(VAULT_STORE, mode);
    const store = tx.objectStore(VAULT_STORE);
    const req = fn(store);
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Abgebrochen"));
  });
}
async function getVaultKey(create) {
  if (vaultKeyCache) return vaultKeyCache;
  if (!vaultAvailable()) throw new Error("NO_VAULT");
  const db = await openVaultDb();
  try {
    let key = await vaultTx(db, "readonly", (st) => st.get(VAULT_KEY_ID));
    if (!key && create) {
      key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      await vaultTx(db, "readwrite", (st) => st.put(key, VAULT_KEY_ID));
      // Erneut lesen: falls parallel schon ein Schlüssel angelegt wurde, gilt der gespeicherte
      key = await vaultTx(db, "readonly", (st) => st.get(VAULT_KEY_ID));
    }
    if (key) vaultKeyCache = key;
    return key || null;
  } finally {
    db.close();
  }
}
function cleanZugang(raw) {
  if (!raw || typeof raw !== "object") return null;
  const s = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const z = { login: s(raw.login, 200), passwort: typeof raw.passwort === "string" ? raw.passwort.slice(0, 200) : "", url: s(raw.url, 300) };
  return z.login || z.passwort || z.url ? z : null;
}
async function encryptZugang(plain) {
  const key = await getVaultKey(true);
  if (!key) throw new Error("NO_KEY");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(plain));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  return { v: 1, iv: bufToBase64(iv), ct: bufToBase64(ct) };
}
async function decryptZugang(box) {
  if (!box || box.v !== 1 || typeof box.iv !== "string" || typeof box.ct !== "string") throw new Error("BAD_FORMAT");
  const key = await getVaultKey(false);
  if (!key) throw new Error("NO_KEY");
  const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(base64ToBuf(box.iv)) }, key, base64ToBuf(box.ct));
  return cleanZugang(JSON.parse(new TextDecoder().decode(plainBuf))) || { login: "", passwort: "", url: "" };
}
// Gespeicherte Zugang-Box auf bekannte Form prüfen (Schutz gegen kaputte Daten)
function validZugangBox(z) {
  return !!(z && typeof z === "object" && z.v === 1 && typeof z.iv === "string" && typeof z.ct === "string" && z.ct.length < 4000);
}
function zugangUrlForOpen(url) {
  if (!url) return null;
  let u = url.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = "https://" + u;
  try {
    const parsed = new URL(u);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch (e) {
    return null;
  }
}

// Formularfelder beim Anlegen
const zugangBox = $("#zugang-box");
const zugangLoginInput = $("#input-zugang-login");
const zugangPwInput = $("#input-zugang-pw");
const zugangUrlInput = $("#input-zugang-url");
const zugangUnavailable = $("#zugang-unavailable");
function resetZugangFormFields() {
  zugangLoginInput.value = "";
  zugangPwInput.value = "";
  zugangUrlInput.value = "";
  zugangPwInput.classList.remove("is-revealed");
  document.querySelectorAll('.fw-secret-toggle[data-target="input-zugang-pw"]').forEach((b) => { b.textContent = tr("Anzeigen"); b.setAttribute("aria-pressed", "false"); });
  zugangBox.open = false;
  zugangUnavailable.style.display = "none";
}
// Ein-/Ausblenden der maskierten Passwortfelder
document.querySelectorAll(".fw-secret-toggle").forEach((btn) => {
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.target);
    if (!input) return;
    const show = !input.classList.contains("is-revealed");
    input.classList.toggle("is-revealed", show);
    btn.textContent = show ? tr("Verbergen") : tr("Anzeigen");
    btn.setAttribute("aria-pressed", String(show));
  });
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!produktInput.value.trim()) return;
  if (!hasProAccess() && countOpenEntries() >= FREE_ENTRY_LIMIT) {
    closeModal();
    openProPaywall(tr("Die Gratis-Version erlaubt {n} offene Einträge.", { n: FREE_ENTRY_LIMIT }));
    return;
  }
  if (isProType(currentType) && !hasProAccess()) {
    closeModal();
    openProPaywall(PRO_TYPE_REASON);
    return;
  }
  const betragWert = parseBetragInput(betragInput.value);
  if (Number.isNaN(betragWert)) {
    betragInput.setCustomValidity(tr("Bitte den Betrag als Zahl eingeben, z. B. 49,90"));
    betragInput.reportValidity();
    betragInput.focus();
    return;
  }
  let zinsWert = null;
  if (currentType === "festgeld" && fgZinsInput.value.trim()) {
    zinsWert = parseBetragInput(fgZinsInput.value);
    if (Number.isNaN(zinsWert) || !(zinsWert > 0 && zinsWert < 25)) {
      fgZinsInput.setCustomValidity(tr("Bitte den Zinssatz als Zahl eingeben, z. B. 2,75"));
      fgZinsInput.reportValidity();
      fgZinsInput.focus();
      return;
    }
  }
  const deadline = currentDeadline();
  const isVers = currentType === "versicherung";
  const isFg = currentType === "festgeld";
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: currentType,
    produkt: produktInput.value.trim(),
    erhalten: currentType === "retoure" ? erhaltenInput.value : null,
    kaufdatum: currentType === "garantie" ? kaufdatumInput.value : null,
    garantieJahre: currentType === "garantie" ? Number(garantiedauerInput.value) || 0 : null,
    intervall: currentType === "abo" ? intervallInput.value : null,
    serie: (currentType === "abo" && hasProAccess() && serieInput.checked && intervallInput.value !== "einmalig")
      || (isVers && hasProAccess() && versSerieInput.checked),
    erledigtAm: null,
    deadline,
    betrag: betragWert,
    notiz: notizInput.value.trim(),
    referenz: (REFERENZ_LABELS[currentType]) ? referenzInput.value.trim() : "",
    adresse: (currentType === "abo" || currentType === "strafzettel" || isVers) ? adresseInput.value.trim() : "",
    versArt: isVers ? (versArtInput.value || null) : null,
    ablauf: isVers ? (versAblaufInput.value || null) : isFg ? (fgFaelligInput.value || null) : null,
    fristMonate: isVers ? Number(versFristInput.value) : null,
    zahlweise: isVers ? versZahlweiseInput.value : null,
    beginn: isFg ? (fgBeginnInput.value || null) : null,
    laufzeitMonate: isFg && fgLaufzeitInput.value ? Number(fgLaufzeitInput.value) : null,
    zins: isFg ? zinsWert : null,
    vorlaufTage: isFg ? Number(fgVorlaufInput.value) : null,
    empfaenger: currentType === "rechnung" ? empfaengerInput.value.trim() : "",
    iban: currentType === "rechnung" ? ibanInput.value.trim().toUpperCase() : "",
    beleg: currentBelegDraft,
    status: "aktiv",
    createdAt: new Date().toISOString(),
  };
  const zugangPlain = currentType === "abo"
    ? cleanZugang({ login: zugangLoginInput.value, passwort: zugangPwInput.value, url: zugangUrlInput.value })
    : null;
  if (zugangPlain) {
    saveBtn.disabled = true;
    try {
      entry.zugang = await encryptZugang(zugangPlain);
    } catch (err) {
      console.warn("Zugangsdaten konnten nicht verschlüsselt werden:", err);
      zugangBox.open = true;
      zugangUnavailable.textContent = tr("Zugangsdaten können auf diesem Gerät nicht sicher gespeichert werden (z. B. im privaten Modus). Bitte die Felder leeren oder die App normal öffnen.");
      zugangUnavailable.style.display = "block";
      saveBtn.disabled = false;
      return;
    }
    saveBtn.disabled = false;
  }
  entries.unshift(entry);
  if (saveEntries(entries)) {
    closeModal();
    render();
    checkAndNotify(true);
  }
});

/* ---------- Beleg-Viewer ---------- */

const viewerOverlay = $("#fw-viewer-overlay");
const viewerBox = $("#fw-viewer-content");
// Prüft die echten Datei-Signaturen (Magic Bytes) gängiger Bildformate,
// statt nur dem behaupteten "data:image/..."-Präfix zu vertrauen — eine
// über einen Backup-Import eingeschleuste, falsch benannte Datei fällt
// damit auf. Gibt bei gültigem Bild die (ggf. bereinigte) Data-URL zurück,
// sonst null.
function sanitizeImageDataUrl(value) {
  if (typeof value !== "string") return null;
  const m = value.match(/^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/i);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const b64 = m[2].replace(/\s+/g, "");
  if (!b64 || b64.length % 4 !== 0) return null;

  let bin;
  try {
    bin = atob(b64);
  } catch (e) {
    return null;
  }
  if (!bin || bin.length < 4) return null;

  const hasPngSig =
    bin.length >= 8 &&
    bin.charCodeAt(0) === 0x89 && bin.charCodeAt(1) === 0x50 && bin.charCodeAt(2) === 0x4e && bin.charCodeAt(3) === 0x47 &&
    bin.charCodeAt(4) === 0x0d && bin.charCodeAt(5) === 0x0a && bin.charCodeAt(6) === 0x1a && bin.charCodeAt(7) === 0x0a;
  const hasJpegSig = bin.length >= 3 && bin.charCodeAt(0) === 0xff && bin.charCodeAt(1) === 0xd8 && bin.charCodeAt(2) === 0xff;
  const hasGifSig = bin.startsWith("GIF87a") || bin.startsWith("GIF89a");
  const hasWebpSig = bin.length >= 12 && bin.startsWith("RIFF") && bin.slice(8, 12) === "WEBP";

  if (mime === "png" && !hasPngSig) return null;
  if ((mime === "jpg" || mime === "jpeg") && !hasJpegSig) return null;
  if (mime === "gif" && !hasGifSig) return null;
  if (mime === "webp" && !hasWebpSig) return null;

  return `data:image/${mime};base64,${b64}`;
}

function openViewer(beleg) {
  currentBeleg = beleg;
  viewerBox.innerHTML = "";
  // Sicherheit: nicht dem behaupteten Data-URL-Präfix allein vertrauen —
  // die echten Datei-Signaturen (Magic Bytes) der gängigen Bildformate
  // prüfen. Der PDF-Viewer läuft zusätzlich in einem "sandbox"-iframe
  // ohne Skriptrechte.
  const isRealPdf = typeof beleg.dataUrl === "string" && beleg.dataUrl.startsWith("data:application/pdf");
  if (isRealPdf && /^data:application\/pdf;filename=[^;]*;/.test(beleg.dataUrl)) {
    beleg = Object.assign({}, beleg, { dataUrl: beleg.dataUrl.replace(/^data:application\/pdf;filename=[^;]*;/, "data:application/pdf;") });
    currentBeleg = beleg;
  }
  // Mehrseitige Fotobelege: jede Seite einzeln validieren, ungültige
  // Seiten werden übersprungen statt die ganze Ansicht zu blockieren.
  const pageList = Array.isArray(beleg.pages) && beleg.pages.length ? beleg.pages : [beleg.dataUrl];
  const safeImagePages = pageList.map((p) => sanitizeImageDataUrl(p)).filter((p) => p !== null);
  const isRealImage = safeImagePages.length > 0;

  if (isRealPdf) {
    const iframe = document.createElement("iframe");
    iframe.src = beleg.dataUrl;
    iframe.style.width = "80vw";
    iframe.style.height = "78vh";
    iframe.style.border = "none";
    iframe.setAttribute("sandbox", ""); // keine Skriptausführung, keine Formulare, keine Navigation
    viewerBox.appendChild(iframe);
  } else if (isRealImage) {
    const wrap = document.createElement("div");
    wrap.className = "fw-viewer-scroll";
    wrap.style.display = "flex";
    wrap.style.flexDirection = "column";
    wrap.style.gap = "10px";
    safeImagePages.forEach((src) => {
      const img = document.createElement("img");
      img.src = src;
      img.className = "fw-viewer-img";
      img.alt = tr("Beleg");
      // Zoom per Tippen (Seiten-Zoom ist in der iOS-App abgeschaltet)
      img.addEventListener("click", () => img.classList.toggle("is-zoomed"));
      wrap.appendChild(img);
    });
    viewerBox.appendChild(wrap);
  } else {
    const p = document.createElement("p");
    p.style.padding = "20px";
    p.textContent = beleg.dataUrl
      ? tr("Diese Datei kann aus Sicherheitsgründen nicht angezeigt werden.")
      : tr("Datei zu groß für die lokale Vorschau: {name}", { name: beleg.name });
    viewerBox.appendChild(p);
  }
  const hint = $("#fw-viewer-hint");
  const shareBtn = $("#fw-viewer-share");
  hint.textContent = isRealImage && !isRealPdf ? tr("Zum Vergrößern aufs Bild tippen.") : "";
  // In der iOS-App zeigt die Webansicht PDFs nur eingeschränkt an -> Teilen/Öffnen anbieten
  shareBtn.style.display = IS_NATIVE_APP && (isRealPdf || isRealImage) ? "" : "none";
  viewerOverlay.style.display = "flex";
}
$("#fw-viewer-share").addEventListener("click", async () => {
  if (!currentBeleg) return;
  try {
    const isPdf = typeof currentBeleg.dataUrl === "string" && currentBeleg.dataUrl.startsWith("data:application/pdf");
    const src = isPdf ? currentBeleg.dataUrl : (Array.isArray(currentBeleg.pages) && currentBeleg.pages[0]) || currentBeleg.dataUrl;
    if (isPdf) {
      if (!src) return;
    } else if (!sanitizeImageDataUrl(src)) {
      return;
    }
    const blob = await (await fetch(src)).blob();
    const base = (currentBeleg.name || "Beleg").replace(/\.[a-z0-9]+$/i, "").replace(/[^\w\-]+/g, "_").slice(0, 40) || "Beleg";
    await deliverFile(blob, `${base}.${isPdf ? "pdf" : "jpg"}`, tr("Beleg"));
  } catch (err) {
    console.warn("Beleg teilen fehlgeschlagen:", err);
    window.alert(fileErrorMessage(err));
  }
});
$("#fw-viewer-close").addEventListener("click", () => { viewerOverlay.style.display = "none"; });
viewerOverlay.addEventListener("mousedown", (e) => { if (e.target === viewerOverlay) viewerOverlay.style.display = "none"; });

/* ---------- Benachrichtigungen (lokal, Best-Effort) ----------
   Echte Push-Benachrichtigungen bei komplett geschlossener App
   erfordern einen Server (Web Push API). Ohne Backend zeigen wir
   verlässlich Erinnerungen, sobald die App geöffnet wird bzw. im
   Hintergrund-Tab aktiv bleibt — plus einen Best-Effort-Versuch
   über die (eingeschränkt verfügbare) Periodic Background Sync API. */

const notifBanner = $("#fw-notif-banner");
const notifBtn = $("#fw-notif-btn");

function updateNotifBanner() {
  if (IS_NATIVE_APP) { updateIosNotifBanner(); return; }
  if (!("Notification" in window)) { notifBanner.style.display = "none"; return; }
  if (Notification.permission === "granted") { notifBanner.style.display = "none"; return; }
  if (Notification.permission === "denied") {
    notifBanner.querySelector("span").textContent = tr("Benachrichtigungen sind blockiert. Aktiviere sie in den Android-Einstellungen der App, um Erinnerungen zu erhalten.");
    notifBtn.style.display = "none";
    notifBanner.style.display = "flex";
    return;
  }
  notifBanner.querySelector("span").textContent = tr("Erinnerungen aktivieren, damit dringende Fristen dich benachrichtigen.");
  notifBtn.style.display = "inline-block";
  notifBanner.style.display = "flex";
}
notifBtn.addEventListener("click", async () => {
  if (IS_NATIVE_APP) { requestReminderPermission(); return; }
  const perm = await Notification.requestPermission();
  updateNotifBanner();
  if (perm === "granted") checkAndNotify(true);
  registerPeriodicSync();
});

function checkAndNotify(force = false) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const today = toISO(new Date());
  const notifiedOn = localStorage.getItem(NOTIFIED_KEY);
  if (!force && notifiedOn === today) return; // schon heute benachrichtigt
  const urgent = entries.filter((e) => e.status !== "erledigt" && ["dringend", "abgelaufen"].includes(statusOf(e)));
  if (urgent.length === 0) return;
  const body = urgent
    .slice(0, 3)
    .map((e) => {
      const d = daysUntil(e.deadline);
      return d < 0 ? tr("{name}: überfällig", { name: e.produkt }) : tr(d === 1 ? "{name}: noch {n} Tag" : "{name}: noch {n} Tage", { name: e.produkt, n: d });
    })
    .join(" · ");
  const show = (reg) => {
    const opts = { body, icon: "icons/icon-192.png", badge: "icons/icon-192.png", tag: "fristen-waechter" };
    if (reg && reg.showNotification) reg.showNotification(tr("Fristen-Wächter — dringende Fristen"), opts);
    else new Notification(tr("Fristen-Wächter — dringende Fristen"), opts);
  };
  if (navigator.serviceWorker && navigator.serviceWorker.ready) {
    navigator.serviceWorker.ready.then(show).catch(() => show(null));
  } else {
    show(null);
  }
  localStorage.setItem(NOTIFIED_KEY, today);
}

async function registerPeriodicSync() {
  try {
    const reg = await navigator.serviceWorker.ready;
    if ("periodicSync" in reg) {
      const status = await navigator.permissions.query({ name: "periodic-background-sync" });
      if (status.state === "granted") {
        await reg.periodicSync.register("fristen-check", { minInterval: 12 * 60 * 60 * 1000 });
      }
    }
  } catch (e) {
    // Nicht unterstützt — kein Problem, App prüft beim Öffnen weiterhin zuverlässig.
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") checkAndNotify();
});

/* ---------- iOS: lokale Erinnerungen pro Eintrag (7 / 5 / 3 / 0 Tage) ----------
   Nur in der iOS-App. Die App plant die Erinnerungen direkt im Betriebssystem
   ein (Capacitor-Plugin LocalNotifications). Sie kommen auch, wenn die App
   geschlossen ist und kein Internet da ist. Es gibt keinen Server.

   - Pro offenem Eintrag: 7, 5 und 3 Tage vorher sowie am Fristtag, je 9:00 Uhr.
   - Mehrere Fristen mit Erinnerung zur selben Zeit -> eine gebündelte Mitteilung.
   - iOS erlaubt pro App höchstens 64 geplante Mitteilungen. Geplant werden
     daher immer nur die zeitlich nächsten; bei jedem Speichern und jedem
     Öffnen der App wird alles neu berechnet und nachgefüllt.
   - IDs ab 90000 sind für Test-Mitteilungen reserviert und werden beim
     Neuberechnen nicht gelöscht. */
const LocalNotif = IS_NATIVE_APP ? nativePlugin("LocalNotifications") : null;
const REMINDER_STAGES = [7, 5, 3, 0];
const REMINDER_HOUR = 9;
const REMINDER_MAX = 58; // + 1 Hinweis + 4 Test-Mitteilungen = 63 < iOS-Limit 64
const REMINDER_TEST_ID_BASE = 90000;
let reminderPermission = "prompt"; // "granted" | "denied" | "prompt"
let reminderSyncTimer = null;
let reminderSyncRunning = false;
let reminderSyncAgain = false;

function reminderDate(deadlineISO, daysBefore) {
  const d = parseISO(deadlineISO);
  d.setDate(d.getDate() - daysBefore);
  d.setHours(REMINDER_HOUR, 0, 0, 0);
  return d;
}
function reminderStageText(daysBefore) {
  if (daysBefore === 0) return tr("endet heute");
  if (daysBefore === 1) return tr("endet morgen");
  return tr("endet in {n} Tagen", { n: daysBefore });
}
function reminderEntryName(e) {
  const name = (e.produkt || "").trim();
  return name || (TYPE_META[e.type] ? TYPE_META[e.type].label : tr("Eintrag"));
}

// Alle künftigen Erinnerungen, zeitlich sortiert und nach Zeitpunkt gebündelt.
function buildReminderPlan(list) {
  const now = Date.now() + 30 * 1000; // nichts planen, was sofort feuern würde
  const byTime = new Map();
  for (const e of list || []) {
    if (!e || e.status === "erledigt" || !/^\d{4}-\d{2}-\d{2}$/.test(e.deadline || "")) continue;
    for (const stage of REMINDER_STAGES) {
      const at = reminderDate(e.deadline, stage);
      if (at.getTime() <= now) continue;
      const key = at.getTime();
      if (!byTime.has(key)) byTime.set(key, { at, items: [] });
      byTime.get(key).items.push({ entry: e, stage });
    }
  }
  return [...byTime.values()].sort((a, b) => a.at - b.at);
}

function reminderNotification(slot, id) {
  const items = slot.items;
  if (items.length === 1) {
    const { entry, stage } = items[0];
    const label = TYPE_META[entry.type] ? TYPE_META[entry.type].label : tr("Frist");
    return {
      id,
      title: stage === 0 ? tr("⏰ Heute: {name}", { name: reminderEntryName(entry) }) : `Fristen-Wächter: ${reminderEntryName(entry)}`,
      body: tr("{label} – Frist {stage} ({date}).", { label, stage: reminderStageText(stage), date: formatDate(entry.deadline) }),
      schedule: { at: slot.at, allowWhileIdle: true },
      isExactNotification: false,
      extra: { entryId: entry.id },
    };
  }
  const today = items.filter((i) => i.stage === 0).length;
  const lines = items
    .slice()
    .sort((a, b) => a.stage - b.stage)
    .slice(0, 4)
    .map((i) => `${reminderEntryName(i.entry)}: ${reminderStageText(i.stage)}`);
  if (items.length > 4) lines.push(tr("… und {n} weitere", { n: items.length - 4 }));
  return {
    id,
    title: today > 0 ? tr("⏰ {n} Fristen – {today} davon heute", { n: items.length, today }) : tr("Fristen-Wächter: {n} Fristen stehen an", { n: items.length }),
    body: lines.join("\n"),
    schedule: { at: slot.at, allowWhileIdle: true },
    isExactNotification: false,
  };
}

async function refreshReminderPermission() {
  if (!LocalNotif) return reminderPermission;
  try {
    const res = await LocalNotif.checkPermissions();
    const state = res && res.display;
    reminderPermission = state === "granted" ? "granted" : state === "denied" ? "denied" : "prompt";
  } catch (err) {
    console.warn("Mitteilungs-Berechtigung nicht lesbar:", err);
  }
  return reminderPermission;
}

async function syncNativeReminders() {
  if (!LocalNotif) return;
  if (reminderSyncRunning) { reminderSyncAgain = true; return; }
  reminderSyncRunning = true;
  try {
    if ((await refreshReminderPermission()) !== "granted") return;
    // Bisher geplante Erinnerungen (ohne Test-Mitteilungen) entfernen ...
    const pending = await LocalNotif.getPending();
    const oldIds = ((pending && pending.notifications) || [])
      .map((n) => Number(n.id))
      .filter((id) => Number.isFinite(id) && id >= 1 && id < REMINDER_TEST_ID_BASE);
    if (oldIds.length) await LocalNotif.cancel({ notifications: oldIds.map((id) => ({ id })) });

    // ... und die zeitlich nächsten neu planen.
    const plan = buildReminderPlan(entries);
    const slots = plan.slice(0, REMINDER_MAX);
    const notifications = slots.map((slot, i) => reminderNotification(slot, i + 1));
    if (plan.length > REMINDER_MAX && slots.length) {
      // Letzte Mitteilung im Fenster: daran erinnern, die App zu öffnen,
      // damit die weiteren Erinnerungen eingeplant werden.
      const last = slots[slots.length - 1].at;
      notifications.push({
        id: REMINDER_MAX + 1,
        title: "Fristen-Wächter",
        body: tr("Öffne kurz die App, damit deine nächsten Erinnerungen eingeplant werden."),
        schedule: { at: new Date(last.getTime() + 60 * 60 * 1000), allowWhileIdle: true },
        isExactNotification: false,
      });
    }
    if (notifications.length) await LocalNotif.schedule({ notifications });
  } catch (err) {
    console.warn("Erinnerungen konnten nicht geplant werden:", err);
  } finally {
    reminderSyncRunning = false;
    if (reminderSyncAgain) { reminderSyncAgain = false; scheduleReminderSync(); }
  }
}
function scheduleReminderSync() {
  if (!LocalNotif) return;
  clearTimeout(reminderSyncTimer);
  reminderSyncTimer = setTimeout(syncNativeReminders, 400);
}
// Wird von saveEntries() aufgerufen (dort per window, weil saveEntries
// früher im Skript steht als dieser Block).
window.fwRemindersChanged = scheduleReminderSync;

async function requestReminderPermission() {
  if (!LocalNotif) return false;
  try {
    const res = await LocalNotif.requestPermissions();
    reminderPermission = res && res.display === "granted" ? "granted" : "denied";
  } catch (err) {
    console.warn("Mitteilungs-Berechtigung abgelehnt/fehlgeschlagen:", err);
    await refreshReminderPermission();
  }
  updateNotifBanner();
  if (reminderPermission === "granted") {
    await syncNativeReminders();
    showToast(tr("🔔 Erinnerungen sind aktiv: 7, 5 und 3 Tage vorher und am Fristtag."));
    return true;
  }
  return false;
}

function updateIosNotifBanner() {
  const span = notifBanner.querySelector("span");
  if (reminderPermission === "granted") { notifBanner.style.display = "none"; return; }
  if (reminderPermission === "denied") {
    span.textContent = IS_ANDROID_APP
      ? tr("Benachrichtigungen sind aus. Aktiviere sie unter Einstellungen → Apps → Fristen-Wächter → Benachrichtigungen, um an Fristen erinnert zu werden.")
      : tr("Mitteilungen sind aus. Aktiviere sie unter Einstellungen → Apps → Fristen-Wächter → Mitteilungen, um an Fristen erinnert zu werden.");
    notifBtn.style.display = "none";
    notifBanner.style.display = "flex";
    return;
  }
  // Erst fragen, wenn es etwas zu erinnern gibt.
  if (!entries.some((e) => e.status !== "erledigt")) { notifBanner.style.display = "none"; return; }
  span.textContent = tr("Erinnerungen aktivieren: 7, 5 und 3 Tage vor jeder Frist und am Fristtag.");
  notifBtn.style.display = "inline-block";
  notifBanner.style.display = "flex";
}

// Menüpunkt "Erinnerungen": Status anzeigen und auf Wunsch eine Testfolge senden.
async function openReminderInfo() {
  menuDropdown.style.display = "none";
  await refreshReminderPermission();
  if (reminderPermission !== "granted") {
    if (reminderPermission === "denied") {
      window.alert(IS_ANDROID_APP
        ? tr("Benachrichtigungen sind für Fristen-Wächter ausgeschaltet.\n\nEinstellungen → Apps → Fristen-Wächter → Benachrichtigungen → einschalten.")
        : tr("Mitteilungen sind für Fristen-Wächter ausgeschaltet.\n\nEinstellungen → Apps → Fristen-Wächter → Mitteilungen → „Mitteilungen erlauben“."));
      return;
    }
    if (window.confirm(tr("Fristen-Wächter erinnert dich 7, 5 und 3 Tage vor jeder Frist und am Fristtag um 9:00 Uhr.\n\nErinnerungen jetzt aktivieren?"))) {
      await requestReminderPermission();
    }
    return;
  }
  await syncNativeReminders();
  let pendingCount = 0;
  let next = null;
  try {
    const pending = await LocalNotif.getPending();
    const list = ((pending && pending.notifications) || []).filter((n) => Number(n.id) < REMINDER_TEST_ID_BASE);
    pendingCount = list.length;
  } catch (err) { /* nur Anzeige */ }
  const plan = buildReminderPlan(entries);
  if (plan.length) next = plan[0];
  const nextText = next
    ? tr("Nächste: {date}, {time} – {what}", {
      date: next.at.toLocaleDateString(FW_LOCALE, { ...(FW_LOCALE_OK ? { weekday: "short" } : {}), day: "2-digit", month: "2-digit" }),
      time: FW_LANG === "de" ? `${pad(REMINDER_HOUR)}:00 Uhr` : `${pad(REMINDER_HOUR)}:00`,
      what: next.items.length === 1 ? reminderEntryName(next.items[0].entry) : tr("{n} Fristen", { n: next.items.length }),
    })
    : tr("Zurzeit steht keine Erinnerung an.");
  const msg = tr("🔔 Erinnerungen sind aktiv\n\nZeitpunkte: 7, 5 und 3 Tage vorher und am Fristtag, jeweils 9:00 Uhr.") + "\n" +
    tr(pendingCount === 1 ? "Geplant: {n} Mitteilung" : "Geplant: {n} Mitteilungen", { n: pendingCount }) + "\n" + nextText + "\n\n" +
    (entries.some((e) => e.status !== "erledigt")
      ? tr("Test: Die vier Erinnerungen für deine nächste Frist in den nächsten 4 Minuten (eine pro Minute) senden?")
      : tr("Test: Die vier Erinnerungen für einen Beispiel-Eintrag in den nächsten 4 Minuten (eine pro Minute) senden?"));
  if (!window.confirm(msg)) return;
  await sendReminderTest();
}

async function sendReminderTest() {
  const open = entries
    .filter((e) => e.status !== "erledigt" && /^\d{4}-\d{2}-\d{2}$/.test(e.deadline || ""))
    .sort((a, b) => parseISO(a.deadline) - parseISO(b.deadline));
  const sample = open[0] || { id: "test", type: "retoure", produkt: tr("Beispiel: Winterjacke"), deadline: toISO(new Date()) };
  const now = Date.now();
  const notifications = REMINDER_STAGES.map((stage, i) => {
    const n = reminderNotification({ at: new Date(now + (i + 1) * 60 * 1000), items: [{ entry: sample, stage }] }, REMINDER_TEST_ID_BASE + 1 + i);
    n.title = `[Test] ${n.title}`;
    return n;
  });
  try {
    await LocalNotif.cancel({ notifications: notifications.map((n) => ({ id: n.id })) });
    await LocalNotif.schedule({ notifications });
    window.alert(tr("Test geplant: 4 Mitteilungen, die erste in etwa 1 Minute.") + "\n\n" +
      tr("Du kannst die App jetzt schließen oder das {device} sperren.", { device: IS_ANDROID_APP ? tr("Handy") : "iPhone" }) +
      (IS_ANDROID_APP ? "\n\n" + tr("Hinweis: Android kann Erinnerungen um einige Minuten verzögern.") : ""));
  } catch (err) {
    console.warn("Test-Erinnerung fehlgeschlagen:", err);
    window.alert(tr("Die Test-Mitteilungen konnten nicht geplant werden."));
  }
}

if (LocalNotif) {
  const menuReminders = $("#menu-reminders");
  if (menuReminders) {
    menuReminders.style.display = "";
    menuReminders.addEventListener("click", openReminderInfo);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    refreshReminderPermission().then(() => { updateNotifBanner(); syncNativeReminders(); });
  });
  refreshReminderPermission().then(() => { updateNotifBanner(); syncNativeReminders(); });
}

/* ---------- Backup: Export & Import (optional passwortverschlüsselt) ----------
   Format: JSON-Wrapper { app, version, encrypted, ... , data }.
   Unverschlüsselt: data = Einträge-Array direkt.
   Verschlüsselt: data = Base64-Chiffretext (AES-GCM), Schlüssel wird aus dem
   Passwort per PBKDF2 (SHA-256, 200.000 Runden) + zufälligem Salt abgeleitet.
   Ver-/Entschlüsselung läuft komplett lokal über die Web-Crypto-API des
   Browsers — das Passwort verlässt nie das Gerät. */

const BACKUP_APP_ID = "fristen-waechter";
const PBKDF2_ITERATIONS = 600000; // OWASP-Empfehlung (Stand 2026) für PBKDF2-HMAC-SHA256

function bufToBase64(buf) {
  let binary = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}
function base64ToBuf(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
async function deriveBackupKey(password, saltBytes, iterations) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(password), { name: "PBKDF2" }, false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}
async function encryptBackupData(entriesArray, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(password, salt, PBKDF2_ITERATIONS);
  const enc = new TextEncoder();
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(entriesArray)));
  return {
    app: BACKUP_APP_ID,
    version: 1,
    encrypted: true,
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    salt: bufToBase64(salt),
    iv: bufToBase64(iv),
    data: bufToBase64(ciphertext),
  };
}
async function decryptBackupData(wrapper, password) {
  const salt = new Uint8Array(base64ToBuf(wrapper.salt));
  const iv = new Uint8Array(base64ToBuf(wrapper.iv));
  const key = await deriveBackupKey(password, salt, wrapper.iterations || PBKDF2_ITERATIONS);
  const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, base64ToBuf(wrapper.data));
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

/* ---- Header-Menü ---- */
const menuBtn = $("#btn-menu");
const menuDropdown = $("#menu-dropdown");
menuBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const open = menuDropdown.style.display === "block";
  menuDropdown.style.display = open ? "none" : "block";
  menuBtn.setAttribute("aria-expanded", String(!open));
});
document.addEventListener("click", () => { menuDropdown.style.display = "none"; menuBtn.setAttribute("aria-expanded", "false"); });
menuDropdown.addEventListener("click", (e) => e.stopPropagation());
menuDropdown.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    menuDropdown.style.display = "none";
    menuBtn.setAttribute("aria-expanded", "false");
    menuBtn.focus();
  }
});

/* ---- Export ---- */
const exportOverlay = $("#export-overlay");
const exportEncryptToggle = $("#export-encrypt-toggle");
const exportPwField = $("#export-pw-field");
const exportPw2Field = $("#export-pw2-field");
const exportPw = $("#export-pw");
const exportPw2 = $("#export-pw2");
const exportError = $("#export-error");

$("#menu-export").addEventListener("click", () => {
  menuDropdown.style.display = "none";
  exportEncryptToggle.checked = false;
  exportPwField.style.display = "none";
  exportPw2Field.style.display = "none";
  exportPw.value = "";
  exportPw2.value = "";
  exportError.style.display = "none";
  $("#export-zugang-hint").style.display = entries.some((e) => e.zugang) ? "block" : "none";
  exportOverlay.style.display = "flex";
});
$("#export-cancel").addEventListener("click", () => { exportOverlay.style.display = "none"; });
exportOverlay.addEventListener("mousedown", (e) => { if (e.target === exportOverlay) exportOverlay.style.display = "none"; });
exportEncryptToggle.addEventListener("change", () => {
  const on = exportEncryptToggle.checked;
  exportPwField.style.display = on ? "block" : "none";
  exportPw2Field.style.display = on ? "block" : "none";
});

$("#export-confirm").addEventListener("click", async () => {
  exportError.style.display = "none";
  const encrypt = exportEncryptToggle.checked;
  if (encrypt) {
    if (!window.isSecureContext || !window.crypto || !window.crypto.subtle) {
      exportError.textContent = tr("Verschlüsselung benötigt eine sichere (https) Verbindung.");
      exportError.style.display = "block";
      return;
    }
    if (exportPw.value.length < 6) {
      exportError.textContent = tr("Passwort sollte mindestens 6 Zeichen haben.");
      exportError.style.display = "block";
      return;
    }
    if (exportPw.value !== exportPw2.value) {
      exportError.textContent = tr("Die beiden Passwörter stimmen nicht überein.");
      exportError.style.display = "block";
      return;
    }
  }
  try {
    // Zugangsdaten: im passwortgeschützten Backup als Klartext INNERHALB der
    // verschlüsselten Datei (damit sie auf einem neuen Gerät wiederherstellbar
    // sind), im unverschlüsselten Backup komplett weggelassen.
    let lostZugang = 0;
    const exportEntries = encrypt
      ? await Promise.all(entries.map(async (en) => {
        if (!en.zugang) return en;
        const { zugang, ...rest } = en;
        try { return { ...rest, zugangKlartext: await decryptZugang(zugang) }; }
        catch (err) { lostZugang++; return rest; }
      }))
      : entries.map(({ zugang, ...rest }) => rest);
    if (lostZugang) console.warn(`${lostZugang} Zugangsdaten nicht lesbar – nicht im Backup.`);
    const wrapper = encrypt
      ? await encryptBackupData(exportEntries, exportPw.value)
      : { app: BACKUP_APP_ID, version: 1, encrypted: false, data: exportEntries };
    const blob = new Blob([JSON.stringify(wrapper)], { type: "application/json" });
    await deliverFile(blob, `fristen-waechter-backup-${toISO(new Date())}.json`, "Fristen-Wächter Backup");
    exportOverlay.style.display = "none";
  } catch (e) {
    console.warn("Backup-Export fehlgeschlagen:", e);
    exportError.textContent = IS_NATIVE_APP ? fileErrorMessage(e) : tr("Backup konnte nicht erstellt werden.");
    exportError.style.display = "block";
  }
});

/* ---- Import ---- */
const importOverlay = $("#import-overlay");
const importFileInput = $("#import-file");
const importPwField = $("#import-pw-field");
const importPw = $("#import-pw");
const importInfo = $("#import-info");
const importError = $("#import-error");
const importInitialActions = $("#import-initial-actions");
const importModeActions = $("#import-mode-actions");

let importWrapper = null;
let importedEntries = null;

function resetImportModal() {
  importWrapper = null;
  importedEntries = null;
  importFileInput.value = "";
  importPwField.style.display = "none";
  importPw.value = "";
  importInfo.style.display = "none";
  importError.style.display = "none";
  importInitialActions.style.display = "flex";
  importModeActions.style.display = "none";
}

$("#menu-import").addEventListener("click", () => {
  menuDropdown.style.display = "none";
  resetImportModal();
  importOverlay.style.display = "flex";
});
$("#import-cancel").addEventListener("click", () => { importOverlay.style.display = "none"; });
importOverlay.addEventListener("mousedown", (e) => { if (e.target === importOverlay) importOverlay.style.display = "none"; });

importFileInput.addEventListener("change", async () => {
  importError.style.display = "none";
  importInfo.style.display = "none";
  importModeActions.style.display = "none";
  importInitialActions.style.display = "flex";
  importedEntries = null;
  const file = importFileInput.files && importFileInput.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const wrapper = JSON.parse(text);
    if (!wrapper || wrapper.app !== BACKUP_APP_ID || !("data" in wrapper)) {
      importError.textContent = tr("Das ist keine gültige Fristen-Wächter-Backup-Datei.");
      importError.style.display = "block";
      importWrapper = null;
      return;
    }
    importWrapper = wrapper;
    if (wrapper.encrypted) {
      importPwField.style.display = "block";
      importInfo.style.display = "block";
      importInfo.textContent = tr("Verschlüsseltes Backup — bitte Passwort eingeben und \"Backup lesen\" klicken.");
    } else {
      importPwField.style.display = "none";
      const count = Array.isArray(wrapper.data) ? wrapper.data.length : 0;
      importInfo.style.display = "block";
      importInfo.textContent = tr("{n} Eintrag/Einträge in dieser Datei gefunden.", { n: count });
    }
  } catch (e) {
    importWrapper = null;
    importError.textContent = tr("Datei konnte nicht gelesen werden — ist es eine Backup-JSON-Datei?");
    importError.style.display = "block";
  }
});

$("#import-confirm").addEventListener("click", async () => {
  importError.style.display = "none";
  if (!importWrapper) {
    importError.textContent = tr("Bitte zuerst eine Backup-Datei auswählen.");
    importError.style.display = "block";
    return;
  }
  try {
    if (importWrapper.encrypted) {
      if (!importPw.value) {
        importError.textContent = tr("Bitte Passwort eingeben.");
        importError.style.display = "block";
        return;
      }
      importedEntries = await decryptBackupData(importWrapper, importPw.value);
    } else {
      importedEntries = importWrapper.data;
    }
    if (!Array.isArray(importedEntries)) throw new Error("Ungültiges Format");
    // Sicherheit: jeden Eintrag auf eine bekannte, feste Form zurechtstutzen,
    // statt beliebige Felder/Werte aus der Datei ungeprüft zu übernehmen.
    const before = importedEntries.length;
    importedEntries = importedEntries.filter((e) => e && typeof e === "object" && typeof e.id === "string").map(sanitizeImportedEntry);
    // Zugangsdaten sofort mit dem Schlüssel DIESES Geräts verschlüsseln.
    // Nur aus passwortgeschützten Backups übernehmen.
    let zugangCount = 0;
    for (const en of importedEntries) {
      const z = en._zugangKlartext;
      delete en._zugangKlartext;
      if (!z || !importWrapper.encrypted) continue;
      try { en.zugang = await encryptZugang(z); zugangCount++; }
      catch (err) { console.warn("Zugangsdaten konnten nicht übernommen werden:", err); }
    }
    if (importedEntries.length < before) {
      importInfo.style.display = "block";
      importInfo.textContent = tr("{n} Eintrag/Einträge übersprungen (ungültiges Format).", { n: before - importedEntries.length });
    }
    importInfo.style.display = "block";
    importInfo.textContent = (zugangCount
      ? tr("{n} Eintrag/Einträge bereit zur Wiederherstellung (inkl. {z}× Zugangsdaten).", { n: importedEntries.length, z: zugangCount })
      : tr("{n} Eintrag/Einträge bereit zur Wiederherstellung.", { n: importedEntries.length }));
    importInitialActions.style.display = "none";
    importModeActions.style.display = "flex";
  } catch (e) {
    importedEntries = null;
    importError.textContent = tr("Falsches Passwort oder beschädigte Datei.");
    importError.style.display = "block";
  }
});

$("#import-merge").addEventListener("click", () => {
  if (!importedEntries) return;
  const existingIds = new Set(entries.map((e) => e.id));
  const toAdd = importedEntries.filter((e) => e && e.id && !existingIds.has(e.id));
  const next = [...toAdd, ...entries];
  persistAndReload(next, tr("{n} neue Einträge hinzugefügt.", { n: toAdd.length }));
});
$("#import-replace").addEventListener("click", () => {
  if (!importedEntries) return;
  if (!confirm(tr("Alle {a} lokalen Einträge durch die {b} Einträge aus dem Backup ersetzen? Das kann nicht rückgängig gemacht werden.", { a: entries.length, b: importedEntries.length }))) return;
  persistAndReload(importedEntries, tr("{n} Einträge wiederhergestellt.", { n: importedEntries.length }));
});
function persistAndReload(next, message) {
  try { localStorage.setItem("fw_import_hint_done", "1"); } catch (err) { /* egal */ }
  entries = next;
  saveEntries(entries);
  render();
  checkAndNotify(true);
  importOverlay.style.display = "none";
  window.alert(message);
}

/* ---- Feedback ---- */
const FEEDBACK_EMAIL = "echoreachai@gmail.com";
const feedbackOverlay = $("#feedback-overlay");
const feedbackText = $("#feedback-text");
const feedbackCounter = $("#feedback-counter");
const feedbackError = $("#feedback-error");
const feedbackSend = $("#feedback-send");

function updateFeedbackCounter() {
  const len = feedbackText.value.length;
  feedbackCounter.textContent = tr("{n} / 1500 Zeichen", { n: len });
  feedbackSend.disabled = feedbackText.value.trim().length === 0;
}
feedbackText.addEventListener("input", updateFeedbackCounter);

$("#menu-feedback").addEventListener("click", () => {
  menuDropdown.style.display = "none";
  feedbackText.value = "";
  feedbackError.style.display = "none";
  updateFeedbackCounter();
  feedbackOverlay.style.display = "flex";
  feedbackText.focus();
});
$("#feedback-cancel").addEventListener("click", () => { feedbackOverlay.style.display = "none"; });
feedbackOverlay.addEventListener("mousedown", (e) => { if (e.target === feedbackOverlay) feedbackOverlay.style.display = "none"; });

feedbackSend.addEventListener("click", () => {
  const message = feedbackText.value.trim();
  if (!message) return;
  feedbackError.style.display = "none";
  try {
    const subject = "Fristen-Wächter Feedback";
    const body = `${message}\n\n—\n${tr("Gesendet aus der Fristen-Wächter App")}`;
    const mailto = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    window.location.href = mailto;
    feedbackOverlay.style.display = "none";
  } catch (e) {
    feedbackError.textContent = tr("Mail-App konnte nicht geöffnet werden.");
    feedbackError.style.display = "block";
  }
});

/* ---- Absenderdaten ---- */
const senderOverlay = $("#sender-overlay");
const senderNameInput = $("#sender-name");
const senderStrasseInput = $("#sender-strasse");
const senderPlzOrtInput = $("#sender-plzort");
const senderError = $("#sender-error");

function openSenderModal() {
  const s = loadSender() || {};
  senderNameInput.value = s.name || "";
  senderStrasseInput.value = s.strasse || "";
  senderPlzOrtInput.value = s.plzOrt || "";
  senderError.style.display = "none";
  senderOverlay.style.display = "flex";
}
$("#menu-sender").addEventListener("click", () => { menuDropdown.style.display = "none"; openSenderModal(); });
$("#sender-cancel").addEventListener("click", () => { senderOverlay.style.display = "none"; });
senderOverlay.addEventListener("mousedown", (e) => { if (e.target === senderOverlay) senderOverlay.style.display = "none"; });
$("#sender-save").addEventListener("click", () => {
  const name = senderNameInput.value.trim();
  const strasse = senderStrasseInput.value.trim();
  const plzOrt = senderPlzOrtInput.value.trim();
  if (!name || !strasse || !plzOrt) {
    senderError.textContent = tr("Bitte alle drei Felder ausfüllen.");
    senderError.style.display = "block";
    return;
  }
  saveSenderData({ name, strasse, plzOrt });
  senderOverlay.style.display = "none";
});

/* ---- Garantie-Archiv ---- */
function renderGarantieArchiv() {
  const garantieEntries = sortEntries(entries.filter((e) => e.type === "garantie"), sortMode);
  garantieList.innerHTML = "";
  if (garantieEntries.length === 0) {
    garantieList.innerHTML = `<div class="fw-empty">
      <div class="fw-empty-title">${tr("Noch keine Garantie eingetragen")}</div>
      <p>${tr("Kaufbeleg fotografieren — Kaufdatum, Händler und Betrag werden automatisch erkannt.")}</p>
    </div>`;
    return;
  }
  garantieEntries.forEach((entry) => garantieList.appendChild(renderCard(entry)));
}
function openGarantieArchiv() {
  menuDropdown.style.display = "none";
  renderGarantieArchiv();
  garantieOverlay.style.display = "flex";
}
$("#menu-garantie").addEventListener("click", openGarantieArchiv);
statGarantieBtn.addEventListener("click", openGarantieArchiv);
$("#garantie-close").addEventListener("click", () => { garantieOverlay.style.display = "none"; });
garantieOverlay.addEventListener("mousedown", (e) => { if (e.target === garantieOverlay) garantieOverlay.style.display = "none"; });
$("#btn-add-garantie").addEventListener("click", () => openModal("garantie"));

/* ---- Pro-Fenster (Paywall) & Kauf über den App Store ---- */
let selectedPlan = "yearly";
let storeProducts = {};   // productId -> Produkt aus StoreKit (Preis lokalisiert)
let purchaseBusy = false;

function setProStatus(msg) {
  if (!msg) { proStatus.style.display = "none"; proStatus.textContent = ""; return; }
  proStatus.textContent = msg;
  proStatus.style.display = "block";
}

function saveProCache() {
  try {
    localStorage.setItem(PRO_CACHE_KEY, JSON.stringify({
      active: proActive, until: proUntil, checkedAt: new Date().toISOString(),
    }));
  } catch (err) { /* Speicher voll/gesperrt -> nur kein Offline-Cache */ }
}

// Fragt bei StoreKit die aktuell gültigen Abos ab (nur von Apple
// signierte, verifizierte Transaktionen; abgelaufene/erstattete fallen raus).
async function refreshProStatus() {
  if (playService) return refreshPlayStatus();
  if (!Store) return proActive;
  try {
    const res = await Store.getPurchases({ productType: "subs", onlyCurrentEntitlements: true });
    const now = Date.now();
    const valid = ((res && res.purchases) || []).filter((t) =>
      PRO_PRODUCT_IDS.includes(t.productIdentifier) &&
      // Android: "2" = ausstehend (noch nicht bezahlt) -> noch kein Pro
      String(t.purchaseState || "") !== "2" &&
      !t.revocationDate &&
      t.isActive !== false &&
      (!t.expirationDate || new Date(t.expirationDate).getTime() > now));
    const wasActive = proActive;
    proActive = valid.length > 0;
    proUntil = valid
      .map((t) => t.expirationDate)
      .filter(Boolean)
      .sort()
      .pop() || null;
    saveProCache();
    if (wasActive !== proActive) render();
    updateProView();
  } catch (err) {
    // Offline o. Ä.: letzten bekannten Status behalten.
    console.warn("Pro-Status konnte nicht geprüft werden:", err);
  }
  return proActive;
}

// Google Play: aktive Abos über die Digital Goods API (listPurchases liefert
// nur gültige, nicht abgelaufene Abos).
async function refreshPlayStatus() {
  try {
    const purchases = (await playService.listPurchases()) || [];
    const valid = purchases.filter((p) => PRO_PRODUCT_IDS.includes(p.itemId));
    const wasActive = proActive;
    proActive = valid.length > 0;
    proUntil = null;
    saveProCache();
    if (wasActive !== proActive) render();
    updateProView();
  } catch (err) {
    console.warn("Pro-Status (Google Play) konnte nicht geprüft werden:", err);
  }
  return proActive;
}
async function playPurchase(productId) {
  const request = new PaymentRequest(
    [{ supportedMethods: PLAY_BILLING_METHOD, data: { sku: productId } }],
    // Pflichtfeld der Payment Request API, wird von Google Play ignoriert
    { total: { label: "Total", amount: { currency: "EUR", value: "0" } } });
  const response = await request.show();
  // Die Bestätigung (acknowledge) übernimmt die Android-Hülle direkt nach dem Kauf.
  await response.complete("success");
}
function storeAccountText() {
  return playService || IS_ANDROID_TWA || IS_ANDROID_APP
    ? tr("Verlängerung und Kündigung verwaltest du im Google Play Store unter „Zahlungen & Abos“.")
    : tr("Verlängerung und Kündigung verwaltest du über deine Apple-ID.");
}

function formatStorePrice(product, unit) {
  return `${product.priceString} / ${unit}`;
}

const playBasePlans = {}; // Android: Abo-ID -> Basis-Tarif-ID
async function loadStoreProducts() {
  if (!Store && !playService) return;
  try {
    storeProducts = {};
    if (playService) {
      const details = (await playService.getDetails(PRO_PRODUCT_IDS)) || [];
      for (const d of details) {
        const value = Number(d.price && d.price.value);
        const currency = (d.price && d.price.currency) || "EUR";
        if (!isFinite(value)) continue;
        storeProducts[d.itemId] = {
          identifier: d.itemId,
          price: value,
          priceString: new Intl.NumberFormat(FW_LOCALE, { style: "currency", currency }).format(value),
        };
      }
    } else {
      const res = await Store.getProducts({ productIdentifiers: PRO_PRODUCT_IDS, productType: "subs" });
      for (const p of (res && res.products) || []) {
        // Android liefert pro Abo den Basis-Tarif: identifier = Basis-Tarif-ID,
        // planIdentifier = Abo-ID. Für den Kauf wird die Basis-Tarif-ID gebraucht.
        const key = IS_ANDROID_APP && p.planIdentifier ? p.planIdentifier : p.identifier;
        if (IS_ANDROID_APP && p.planIdentifier) playBasePlans[p.planIdentifier] = p.identifier;
        storeProducts[key] = p;
      }
    }
    const y = storeProducts[PRO_PRODUCTS.yearly.id];
    const m = storeProducts[PRO_PRODUCTS.monthly.id];
    if (y) $("#price-yearly").textContent = formatStorePrice(y, PRO_PRODUCTS.yearly.unit);
    if (m) $("#price-monthly").textContent = formatStorePrice(m, PRO_PRODUCTS.monthly.unit);
    const noteY = $("#note-yearly");
    if (y && m && m.price > 0) {
      const pct = Math.round((1 - y.price / (m.price * 12)) * 100);
      noteY.textContent = pct > 0 ? tr("{pct} % günstiger als monatlich", { pct }) : tr("jährlich abgerechnet");
    }
  } catch (err) {
    console.warn("Abo-Produkte konnten nicht geladen werden:", err);
  }
}

function updateProView() {
  const active = hasProAccess() && proGatingEnabled() && isPro();
  $("#pro-offer").style.display = active ? "none" : "block";
  $("#pro-active").style.display = active ? "block" : "none";
  const untilEl = $("#pro-active-until");
  if (active && proUntil) {
    untilEl.textContent = `${tr("Aktueller Abo-Zeitraum bis {d}.", { d: formatDate(proUntil.slice(0, 10)) })} ${storeAccountText()}`;
  } else {
    untilEl.textContent = active ? storeAccountText() : "";
  }
}

function openProPaywall(reason) {
  proReason.textContent = reason || tr("Schalte alle Pro-Funktionen frei:");
  setProStatus("");
  updateProView();
  proOverlay.style.display = "flex";
  if ((Store || playService) && !Object.keys(storeProducts).length) loadStoreProducts();
}

function closeProPaywall() { proOverlay.style.display = "none"; }

function openExternal(url) {
  if (IS_ANDROID_APP) { window.location.href = url; return; }
  window.open(url, "_blank", "noopener,noreferrer");
}

$("#pro-close").addEventListener("click", closeProPaywall);
$("#pro-close-active").addEventListener("click", closeProPaywall);
proOverlay.addEventListener("mousedown", (e) => { if (e.target === proOverlay && !purchaseBusy) closeProPaywall(); });
document.querySelectorAll(".fw-plan").forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedPlan = btn.dataset.plan;
    document.querySelectorAll(".fw-plan").forEach((b) => b.classList.toggle("is-selected", b === btn));
  });
});

function setPurchaseBusy(busy) {
  purchaseBusy = busy;
  for (const id of ["#pro-buy", "#pro-restore", "#pro-close"]) $(id).disabled = busy;
  $("#pro-buy").textContent = busy ? tr("Bitte warten …") : tr("Pro freischalten");
}

$("#pro-buy").addEventListener("click", async () => {
  if (!Store && !playService && playBillingReady) await playReady;
  if (!Store && !playService) {
    setProStatus(IS_ANDROID_TWA
      ? tr("Google Play ist gerade nicht erreichbar. Bitte prüfe deine Internetverbindung und öffne die App erneut.")
      : tr("Der Kauf ist in dieser Version nicht verfügbar."));
    return;
  }
  if (purchaseBusy) return;
  const productId = PRO_PRODUCTS[selectedPlan].id;
  setPurchaseBusy(true);
  setProStatus(playService || IS_ANDROID_APP ? tr("Verbindung zu Google Play …") : tr("Verbindung zum App Store …"));
  try {
    if (playService) {
      await playPurchase(productId);
    } else {
      if (IS_ANDROID_APP) {
        if (!playBasePlans[productId]) await loadStoreProducts();
        // Ohne bekannte Basis-Tarif-ID nimmt das Plugin den ersten Tarif des Abos.
        await Store.purchaseProduct({ productIdentifier: productId, productType: "subs", planIdentifier: playBasePlans[productId] || "default" });
      } else {
        await Store.purchaseProduct({ productIdentifier: productId, productType: "subs" });
      }
    }
    await refreshProStatus();
    if (isPro()) {
      setProStatus("");
      closeProPaywall();
      render();
      showToast(tr("⭐ Pro ist aktiv — viel Spaß!"));
    } else {
      setProStatus(tr("Der Kauf wurde abgeschlossen, das Abo ist aber noch nicht aktiv. Tippe gleich auf „Käufe wiederherstellen“."));
    }
  } catch (err) {
    const msg = String((err && (err.message || err.errorMessage)) || err || "");
    if (/cancel/i.test(msg) || (err && err.name === "AbortError")) {
      setProStatus("");
    } else if (/pending/i.test(msg)) {
      setProStatus(tr("Der Kauf wartet noch auf eine Bestätigung (z. B. durch die Familienfreigabe). Pro wird automatisch aktiv, sobald er bestätigt ist."));
    } else if (/cannot find product|not found|item.?unavailable/i.test(msg) || (err && err.name === "NotSupportedError")) {
      setProStatus(tr("Das Abo ist im {store} gerade nicht verfügbar. Bitte versuche es später noch einmal.", { store: playService || IS_ANDROID_APP ? "Google Play Store" : "App Store" }));
    } else {
      setProStatus(tr("Der Kauf konnte nicht abgeschlossen werden. Bitte prüfe deine Internetverbindung und versuche es erneut."));
    }
    console.warn("Kauf fehlgeschlagen:", err);
  } finally {
    setPurchaseBusy(false);
  }
});

$("#pro-restore").addEventListener("click", async () => {
  if ((!Store && !playService) || purchaseBusy) return;
  setPurchaseBusy(true);
  setProStatus(tr("Käufe werden wiederhergestellt …"));
  if (Store) {
    try {
      await Store.restorePurchases();
    } catch (err) {
      console.warn("Wiederherstellen (AppStore.sync) fehlgeschlagen:", err);
    }
  }
  try {
    await refreshProStatus();
    if (isPro()) {
      closeProPaywall();
      render();
      showToast(tr("⭐ Pro wurde wiederhergestellt."));
      setProStatus("");
    } else {
      setProStatus(playService || IS_ANDROID_APP ? tr("Für dein Google-Konto wurde kein aktives Pro-Abo gefunden.") : tr("Für deine Apple-ID wurde kein aktives Pro-Abo gefunden."));
    }
  } finally {
    setPurchaseBusy(false);
  }
});

$("#pro-manage").addEventListener("click", async () => {
  if (playService || IS_ANDROID_TWA || IS_ANDROID_APP) {
    openExternal(`https://play.google.com/store/account/subscriptions?package=${ANDROID_PACKAGE}`);
    return;
  }
  if (!Store) return;
  try {
    await Store.manageSubscriptions();
    await refreshProStatus();
  } catch (err) {
    openExternal("https://apps.apple.com/account/subscriptions");
  }
});

$("#pro-link-eula").addEventListener("click", () => openExternal(IS_ANDROID_TWA || IS_ANDROID_APP ? `https://play.google.com/intl/${FW_LANG === "hy" ? "en" : FW_LANG}/about/play-terms/` : APPLE_EULA_URL));
$("#pro-link-privacy").addEventListener("click", () => openExternal(PRIVACY_URL));

$("#menu-version").textContent = `Version ${APP_WEB_VERSION}${IS_IOS_APP ? " · iOS" : IS_ANDROID_APP ? " · Android-App" : IS_ANDROID_TWA ? " · Android" : ""}`;
let storeUiEnabled = false;
function enableStoreUi() {
  if (storeUiEnabled) return;
  storeUiEnabled = true;
  const menuPro = $("#menu-pro");
  const menuLegal = $("#menu-legal");
  menuPro.style.display = "";
  menuLegal.style.display = "";
  menuPro.addEventListener("click", () => {
    menuDropdown.style.display = "none";
    openProPaywall(isPro() ? "" : tr("Schalte alle Pro-Funktionen frei:"));
  });
  menuLegal.addEventListener("click", () => {
    menuDropdown.style.display = "none";
    openExternal(PRIVACY_URL);
  });
}
function applyPlayTexts() {
  const terms = document.querySelector(".fw-pro-terms");
  if (terms) {
    terms.textContent = tr("Abo mit automatischer Verlängerung. Die Zahlung erfolgt über dein Google-Play-Konto. " +
      "Das Abo verlängert sich automatisch um den gewählten Zeitraum zum angezeigten Preis, bis du es kündigst. " +
      "Kündigen und verwalten kannst du das Abo jederzeit im Google Play Store unter „Zahlungen & Abos“.");
  }
  $("#pro-link-eula").textContent = tr("Google-Play-Nutzungsbedingungen");
}
async function initPlayBilling() {
  if (!IS_ANDROID_TWA || typeof window.getDigitalGoodsService !== "function") return;
  try {
    playService = await window.getDigitalGoodsService(PLAY_BILLING_METHOD);
    if (!playService) throw new Error("Digital Goods Service fehlt");
  } catch (err) {
    // z. B. alte Android-App ohne Play Billing oder Seite nicht verifiziert
    console.warn("Google Play Billing nicht verfügbar:", err);
    playService = null;
    if (playBillingReady) {
      playBillingReady = false;
      try { localStorage.removeItem(PLAY_OK_KEY); } catch (e) { /* egal */ }
      render();
    }
    return;
  }
  const wasReady = playBillingReady;
  playBillingReady = true;
  try { localStorage.setItem(PLAY_OK_KEY, "1"); } catch (e) { /* egal */ }
  applyPlayTexts();
  enableStoreUi();
  await refreshPlayStatus();
  if (!wasReady) render();
  loadStoreProducts();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshPlayStatus();
  });
}
if (playBillingReady) { applyPlayTexts(); enableStoreUi(); }
const playReady = initPlayBilling();

if (IS_NATIVE_APP) {
  if (IS_ANDROID_APP) applyPlayTexts();
  enableStoreUi();

  // Verlängerungen, Käufe auf anderen Geräten, Erstattungen usw.
  try {
    Store.addListener("transactionUpdated", () => { refreshProStatus(); });
  } catch (err) { /* Listener optional */ }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshProStatus();
  });
  refreshProStatus();
  loadStoreProducts();
}

statSavingsBtn.addEventListener("click", () => {
  if (!hasProAccess()) {
    openProPaywall(tr("Die Ersparnis-Auswertung ist eine Pro-Funktion."));
  }
});

/* ---- Kündigungs-/Einspruchsschreiben als PDF ----
   Erzeugt eine fertig formatierte Brief-Vorlage (DIN-5008-ähnlich) direkt
   im Browser (jsPDF) und bietet sie zum Download an. Ohne hinterlegte
   Anbieter-Adresse bleibt ein Platzhalter im Dokument stehen. Das ist eine
   Vorlage zum Prüfen vor dem Versand, keine Rechtsberatung — bei einem
   Einspruch ggf. noch eine eigene Begründung ergänzen. */

// Das Schreiben selbst bleibt immer deutsch: Es geht an deutsche Anbieter
// und Behörden. Übersetzt werden nur die Hinweise in der App.
function generateLetterPdf(entry) {
  const sender = loadSender();
  if (!sender || !sender.name || !sender.strasse || !sender.plzOrt) {
    window.alert(tr("Bitte zuerst deine Absenderdaten hinterlegen (Menü → Absenderdaten)."));
    openSenderModal();
    return;
  }
  if (typeof window.jspdf === "undefined") {
    window.alert(tr("PDF-Bibliothek konnte nicht geladen werden — bitte Internetverbindung prüfen und erneut versuchen."));
    return;
  }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const marginLeft = 25;
  const marginRight = 25;
  const pageWidth = 210;
  const textWidth = pageWidth - marginLeft - marginRight;
  let y = 22;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(90, 90, 90);
  [sender.name, sender.strasse, sender.plzOrt].forEach((line) => { doc.text(line, marginLeft, y); y += 4.2; });
  doc.setTextColor(0, 0, 0);
  y += 10;

  doc.setFontSize(10.5);
  doc.text(entry.produkt, marginLeft, y); y += 4.5;
  if (entry.adresse) {
    entry.adresse.split("\n").forEach((line) => {
      if (line.trim()) { doc.text(line.trim(), marginLeft, y); y += 4.5; }
    });
  } else {
    doc.setTextColor(150, 150, 150);
    doc.text("[Adresse des Empfängers hier ergänzen]", marginLeft, y);
    doc.setTextColor(0, 0, 0);
    y += 4.5;
  }
  y += 10;

  const ort = (sender.plzOrt || "").replace(/^\s*\d{4,6}\s*/, "").trim() || sender.plzOrt;
  const todayStr = new Date().toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
  doc.setFontSize(10);
  doc.text(`${ort}, den ${todayStr}`, pageWidth - marginRight, y, { align: "right" });
  y += 14;

  const isAbo = entry.type === "abo";
  const isVers = entry.type === "versicherung";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11.5);
  const subject = isVers
    ? `Kündigung meines Versicherungsvertrags${entry.referenz ? " – Versicherungsscheinnummer " + entry.referenz : ""}`
    : isAbo
    ? `Kündigung: ${entry.produkt}${entry.referenz ? " – Kundennummer " + entry.referenz : ""}`
    : `Einspruch gegen Bußgeld-/Verwarnungsbescheid${entry.referenz ? " – Aktenzeichen " + entry.referenz : ""}`;
  const subjectLines = doc.splitTextToSize(subject, textWidth);
  doc.text(subjectLines, marginLeft, y);
  y += subjectLines.length * 5.5 + 9;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text("Sehr geehrte Damen und Herren,", marginLeft, y);
  y += 9;

  const bodyText = isVers
    ? `hiermit kündige ich den oben genannten Versicherungsvertrag${entry.versArt && entry.versArt !== "sonstige" ? " (" + VERS_ART_LABELS_DE[entry.versArt] + ")" : ""} fristgerecht zum Ablauf des Versicherungsjahres${entry.ablauf && entry.fristMonate ? " (Hauptfälligkeit " + formatDateDe(entry.ablauf) + ")" : ""}, hilfsweise zum nächstmöglichen Zeitpunkt.\n\nBitte bestätigen Sie mir den Erhalt dieser Kündigung sowie das genaue Vertragsende schriftlich. Ein erteiltes SEPA-Lastschriftmandat widerrufe ich zum Vertragsende.`
    : isAbo
    ? `hiermit kündige ich den oben genannten Vertrag ordentlich zum nächstmöglichen Zeitpunkt${entry.deadline ? ", spätestens zum " + formatDateDe(entry.deadline) : ""}.\n\nBitte bestätigen Sie mir den Erhalt dieser Kündigung sowie das genaue Vertragsende schriftlich.`
    : `gegen den oben genannten Bescheid lege ich hiermit form- und fristgerecht Einspruch ein.\n\nEine ausführliche Begründung reiche ich gegebenenfalls gesondert nach. Ich bitte um Bestätigung des Eingangs dieses Einspruchs.`;
  const bodyLines = doc.splitTextToSize(bodyText, textWidth);
  doc.text(bodyLines, marginLeft, y);
  y += bodyLines.length * 5.4 + 16;

  doc.text("Mit freundlichen Grüßen", marginLeft, y);
  y += 18;
  doc.text(sender.name, marginLeft, y);

  // Kleiner Hinweis unten: Vorlage, kein fertiges Rechtsdokument.
  doc.setFontSize(8);
  doc.setTextColor(150, 150, 150);
  const disclaimer = "Automatisch erstellte Vorlage aus der Fristen-Wächter App. Bitte vor dem Versand prüfen und bei Bedarf ergänzen.";
  doc.text(doc.splitTextToSize(disclaimer, textWidth), marginLeft, 285);
  doc.setTextColor(0, 0, 0);

  const prefix = isAbo || isVers ? "Kuendigung" : "Einspruch";
  const safeName = entry.produkt.replace(/[^\w\-]+/g, "_").replace(/_+/g, "_").slice(0, 40) || "Schreiben";
  const pdfName = `${prefix}_${safeName}.pdf`;
  if (!IS_NATIVE_APP) {
    doc.save(pdfName);
    return;
  }
  showToast(tr("📄 Schreiben wird erstellt …"));
  deliverFile(doc.output("blob"), pdfName, isAbo || isVers ? tr("Kündigungsschreiben") : tr("Einspruchsschreiben")).catch((err) => {
    console.warn("Schreiben konnte nicht geteilt werden:", err);
    // Notlösung: PDF wenigstens in der App anzeigen
    openViewer({ name: pdfName, mime: "application/pdf", dataUrl: doc.output("datauristring") });
    window.alert(fileErrorMessage(err) + "\n\n(" + String((err && err.message) || err).slice(0, 120) + ")");
  });
}

/* ---------- Alternativen-Vergleich (nur per Button, keine Automatik) ----------
   Bewusst KEINE fest eingebauten Preise: Abo-Preise ändern sich laufend,
   und die App hat keinen Server/keine Live-Recherche zur Laufzeit. Falsche
   Preisangaben wären hier schlimmer als gar keine. Stattdessen verweist die
   PDF auf die offizielle Anbieter-Seite (falls erkannt) und auf unabhängige
   Vergleichsportale — beides bleibt aktuell, weil es nur auf die Quelle
   verlinkt statt Zahlen zu kopieren. */

const KNOWN_PROVIDERS = [
  { match: ["netflix"], name: "Netflix", url: "https://www.netflix.com/de/", category: "streaming" },
  { match: ["disney"], name: "Disney+", url: "https://www.disneyplus.com/de-de", category: "streaming" },
  { match: ["amazon prime", "prime video"], name: "Amazon Prime Video", url: "https://www.primevideo.com/", category: "streaming" },
  { match: ["spotify"], name: "Spotify", url: "https://www.spotify.com/de/premium/", category: "streaming" },
  { match: ["dazn"], name: "DAZN", url: "https://www.dazn.com/de-DE/welcome", category: "streaming" },
  { match: ["sky", "wow"], name: "WOW (ehem. Sky Ticket)", url: "https://www.wow.de/", category: "streaming" },
  { match: ["apple tv"], name: "Apple TV+", url: "https://www.apple.com/de/apple-tv-plus/", category: "streaming" },
  { match: ["youtube premium", "youtube music"], name: "YouTube Premium", url: "https://www.youtube.com/premium", category: "streaming" },
  { match: ["audible"], name: "Audible", url: "https://www.audible.de/", category: "streaming" },
  { match: ["paramount"], name: "Paramount+", url: "https://www.paramountplus.com/de/", category: "streaming" },
  { match: ["magenta"], name: "MagentaTV", url: "https://www.telekom.de/magenta-tv", category: "streaming" },
  { match: ["joyn"], name: "Joyn", url: "https://www.joyn.de/", category: "streaming" },
  { match: ["vodafone"], name: "Vodafone", url: "https://www.vodafone.de/", category: "mobilfunk" },
  { match: ["telekom", "t-mobile"], name: "Telekom", url: "https://www.telekom.de/mobilfunk", category: "mobilfunk" },
  { match: ["o2", "telefónica", "telefonica"], name: "o2", url: "https://www.o2online.de/", category: "mobilfunk" },
  { match: ["1&1", "1&amp;1"], name: "1&1", url: "https://www.1und1.de/", category: "mobilfunk" },
  { match: ["congstar"], name: "congstar", url: "https://www.congstar.de/", category: "mobilfunk" },
];
function matchKnownProvider(produktName) {
  const lower = produktName.toLowerCase();
  return KNOWN_PROVIDERS.find((p) => p.match.some((m) => lower.includes(m))) || null;
}

// Verivox/Check24 sind riesige Portale mit vielen Sparten (Strom, DSL,
// Mobilfunk, Streaming, Versicherung …) — ein einzelner fest verdrahteter
// Link passt fast nie zum tatsächlichen Abo. Deshalb wird hier erst die
// Kategorie des Eintrags bestimmt (über den erkannten Anbieter oder über
// Schlüsselwörter im Titel) und nur bei einer Kategorie mit verifizierter
// Vergleichsseite werden Verivox/Check24 überhaupt angezeigt. Ohne
// eindeutige Kategorie bleibt nur die Google-Suche übrig, statt einen
// falschen Vergleichslink zu zeigen.
const CATEGORY_KEYWORDS = {
  mobilfunk: ["mobilfunk", "handyvertrag", "handytarif", "sim-only", "sim only", "prepaid"],
};
const CATEGORY_PORTALS = {
  streaming: {
    subLabel: tr("Unabhängiger Streaming-Vergleich"),
    verivoxUrl: "https://www.verivox.de/streaming/angebote/",
    check24Url: "https://www.check24.de/internet/streaming/",
  },
  kfz: {
    subLabel: tr("Unabhängiger Kfz-Versicherungsvergleich"),
    verivoxUrl: "https://www.verivox.de/kfz-versicherung/",
    check24Url: "https://www.check24.de/kfz-versicherung/",
  },
  festgeld: {
    subLabel: tr("Unabhängiger Festgeld-Vergleich"),
    verivoxUrl: "https://www.verivox.de/festgeld/",
    check24Url: "https://www.check24.de/festgeld/",
  },
  mobilfunk: {
    subLabel: tr("Unabhängiger Mobilfunk-Vergleich"),
    verivoxUrl: "https://www.verivox.de/handy/mobilfunk/",
    check24Url: "https://handytarife.check24.de/",
  },
};
function detectCategory(produktName, provider) {
  if (provider) return provider.category;
  const lower = produktName.toLowerCase();
  for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    if (keywords.some((k) => lower.includes(k))) return cat;
  }
  return null;
}

const compareOverlay = $("#compare-overlay");
const compareSubtitle = $("#compare-subtitle");
const compareButtonsWrap = $("#compare-buttons");

function makeCompareButton({ label, sub, url }) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "fw-compare-btn";

  const left = document.createElement("span");
  const labelEl = document.createElement("span");
  labelEl.className = "fw-compare-label";
  labelEl.textContent = label;
  const subEl = document.createElement("span");
  subEl.className = "fw-compare-sub";
  subEl.textContent = sub;
  left.appendChild(labelEl);
  left.appendChild(subEl);

  const arrow = document.createElement("span");
  arrow.className = "fw-compare-arrow";
  arrow.textContent = "↗";

  btn.appendChild(left);
  btn.appendChild(arrow);
  btn.addEventListener("click", () => {
    openExternal(url);
  });
  return btn;
}

// Zeigt ein Popup mit Buttons statt einer PDF — Klick auf eine Option
// leitet direkt (neuer Tab) zur Zielseite weiter. Bewusst keine
// Preisangaben, da sich Abo-Preise laufend ändern; die Links bleiben
// dadurch immer aktuell.
function openComparePopup(entry) {
  const isVers = entry.type === "versicherung";
  const isFg = entry.type === "festgeld";
  const provider = isVers || isFg ? null : matchKnownProvider(entry.produkt);
  const category = isFg ? "festgeld" : isVers ? (entry.versArt === "kfz" ? "kfz" : null) : detectCategory(entry.produkt, provider);
  const searchText = isFg
    ? tr("Festgeld Zinsen Vergleich") + (entry.laufzeitMonate ? " " + tr("{n} Monate", { n: entry.laufzeitMonate }) : "")
    : isVers
      ? tr("günstigere {art} als {name}", { art: VERS_ART_LABELS[entry.versArt] || tr("Versicherung"), name: entry.produkt })
      : tr("günstigere Alternative zu {name}", { name: entry.produkt });
  const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(searchText.trim())}`;

  compareSubtitle.textContent = tr("Für: {name}", { name: entry.produkt });
  compareButtonsWrap.innerHTML = "";

  if (provider) {
    compareButtonsWrap.appendChild(
      makeCompareButton({ label: provider.name, sub: tr("Offizielle Seite – aktuelle Tarife/Pakete"), url: provider.url })
    );
  }
  const portals = category ? CATEGORY_PORTALS[category] : null;
  if (portals) {
    compareButtonsWrap.appendChild(
      makeCompareButton({ label: "Verivox", sub: portals.subLabel, url: portals.verivoxUrl })
    );
    compareButtonsWrap.appendChild(
      makeCompareButton({ label: "Check24", sub: portals.subLabel, url: portals.check24Url })
    );
  }
  compareButtonsWrap.appendChild(
    makeCompareButton({ label: tr("Google-Suche"), sub: `"${searchText.trim()}"`, url: searchUrl })
  );

  compareOverlay.style.display = "flex";
}
$("#compare-close").addEventListener("click", () => { compareOverlay.style.display = "none"; });
compareOverlay.addEventListener("mousedown", (e) => { if (e.target === compareOverlay) compareOverlay.style.display = "none"; });


/* ---------- Zugangsdaten-Dialog ---------- */
const zugangOverlay = $("#zugang-overlay");
const zugangView = $("#zugang-view");
const zugangForm = $("#zugang-form");
const zugangError = $("#zugang-error");
const zugangShowPw = $("#zugang-show-pw");
const zugangRevealBtn = $("#zugang-reveal");
let zugangEntryId = null;
let zugangPlainCache = null; // nur solange der Dialog offen ist
let zugangRevealTimer = null;
let clipboardClearTimer = null;

function zugangEntry() { return entries.find((e) => e.id === zugangEntryId) || null; }
function maskZugangPw() {
  clearTimeout(zugangRevealTimer);
  zugangShowPw.textContent = zugangPlainCache && zugangPlainCache.passwort ? "••••••••" : "—";
  zugangRevealBtn.textContent = tr("Anzeigen");
  zugangRevealBtn.setAttribute("aria-pressed", "false");
}
function showZugangView() {
  const z = zugangPlainCache || { login: "", passwort: "", url: "" };
  zugangForm.style.display = "none";
  zugangView.style.display = "block";
  $("#zugang-show-login").textContent = z.login || "—";
  $("#zugang-copy-login").style.display = z.login ? "" : "none";
  $("#zugang-row-pw").style.display = z.passwort ? "" : "none";
  $("#zugang-show-url").textContent = z.url || "—";
  $("#zugang-row-url").style.display = z.url ? "" : "none";
  $("#zugang-open-url").style.display = zugangUrlForOpen(z.url) ? "" : "none";
  maskZugangPw();
}
function showZugangForm(errorText) {
  const z = zugangPlainCache || { login: "", passwort: "", url: "" };
  zugangView.style.display = "none";
  zugangForm.style.display = "block";
  $("#zugang-edit-login").value = z.login;
  $("#zugang-edit-pw").value = z.passwort;
  $("#zugang-edit-url").value = z.url;
  $("#zugang-edit-pw").classList.remove("is-revealed");
  document.querySelectorAll('.fw-secret-toggle[data-target="zugang-edit-pw"]').forEach((b) => { b.textContent = tr("Anzeigen"); b.setAttribute("aria-pressed", "false"); });
  zugangError.textContent = errorText || "";
  zugangError.style.display = errorText ? "block" : "none";
  $("#zugang-cancel").textContent = zugangPlainCache ? tr("Abbrechen") : tr("Schließen");
}
async function openZugangDialog(id) {
  zugangEntryId = id;
  zugangPlainCache = null;
  const entry = zugangEntry();
  if (!entry) return;
  $("#zugang-sub").textContent = entry.produkt;
  if (!vaultAvailable()) {
    zugangPlainCache = null;
    showZugangForm(tr("Zugangsdaten können hier nicht sicher gespeichert werden (z. B. im privaten Modus oder ohne https)."));
    $("#zugang-save").disabled = true;
    zugangOverlay.style.display = "flex";
    return;
  }
  $("#zugang-save").disabled = false;
  if (entry.zugang) {
    try {
      zugangPlainCache = await decryptZugang(entry.zugang);
      showZugangView();
    } catch (err) {
      console.warn("Zugangsdaten nicht lesbar:", err);
      zugangPlainCache = null;
      showZugangForm(tr("Die gespeicherten Zugangsdaten lassen sich auf diesem Gerät nicht mehr entschlüsseln (z. B. nach dem Löschen der App-Daten). Bitte neu eingeben."));
    }
  } else {
    showZugangForm("");
  }
  zugangOverlay.style.display = "flex";
}
function closeZugangDialog() {
  zugangOverlay.style.display = "none";
  clearTimeout(zugangRevealTimer);
  zugangPlainCache = null;
  zugangEntryId = null;
  // Klartext aus dem DOM entfernen
  ["#zugang-show-login", "#zugang-show-url"].forEach((sel) => { $(sel).textContent = ""; });
  zugangShowPw.textContent = "••••••••";
  ["#zugang-edit-login", "#zugang-edit-pw", "#zugang-edit-url"].forEach((sel) => { $(sel).value = ""; });
}
async function copySecret(text, label, isPassword) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(isPassword ? tr("{label} kopiert – wird in 60 s aus der Zwischenablage entfernt", { label }) : tr("{label} kopiert", { label }));
    if (isPassword) {
      clearTimeout(clipboardClearTimer);
      clipboardClearTimer = setTimeout(() => {
        if (document.hasFocus()) navigator.clipboard.writeText("").catch(() => {});
      }, 60000);
    }
  } catch (e) {
    showToast(tr("Kopieren nicht möglich – bitte Text markieren"));
  }
}

$("#zugang-close").addEventListener("click", closeZugangDialog);
zugangOverlay.addEventListener("mousedown", (e) => { if (e.target === zugangOverlay) closeZugangDialog(); });
zugangRevealBtn.addEventListener("click", () => {
  if (!zugangPlainCache || !zugangPlainCache.passwort) return;
  if (zugangRevealBtn.getAttribute("aria-pressed") === "true") { maskZugangPw(); return; }
  zugangShowPw.textContent = zugangPlainCache.passwort;
  zugangRevealBtn.textContent = tr("Verbergen");
  zugangRevealBtn.setAttribute("aria-pressed", "true");
  clearTimeout(zugangRevealTimer);
  zugangRevealTimer = setTimeout(maskZugangPw, 30000);
});
$("#zugang-copy-login").addEventListener("click", () => { if (zugangPlainCache) copySecret(zugangPlainCache.login, tr("Login"), false); });
$("#zugang-copy-pw").addEventListener("click", () => { if (zugangPlainCache) copySecret(zugangPlainCache.passwort, tr("Passwort"), true); });
$("#zugang-open-url").addEventListener("click", () => {
  const url = zugangPlainCache && zugangUrlForOpen(zugangPlainCache.url);
  if (url) openExternal(url);
});
$("#zugang-edit").addEventListener("click", () => showZugangForm(""));
$("#zugang-cancel").addEventListener("click", () => {
  if (zugangPlainCache) showZugangView(); else closeZugangDialog();
});
$("#zugang-remove").addEventListener("click", () => {
  const entry = zugangEntry();
  if (!entry) return;
  if (!confirm(tr("Zugangsdaten für \"{name}\" wirklich entfernen?", { name: entry.produkt }))) return;
  delete entry.zugang;
  saveEntries(entries);
  render();
  closeZugangDialog();
  showToast(tr("Zugangsdaten entfernt"));
});
zugangForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const entry = zugangEntry();
  if (!entry) return;
  const plain = cleanZugang({ login: $("#zugang-edit-login").value, passwort: $("#zugang-edit-pw").value, url: $("#zugang-edit-url").value });
  if (!plain) {
    if (entry.zugang) {
      delete entry.zugang;
      saveEntries(entries);
      render();
      showToast(tr("Zugangsdaten entfernt"));
    }
    closeZugangDialog();
    return;
  }
  const saveBtnZ = $("#zugang-save");
  saveBtnZ.disabled = true;
  try {
    entry.zugang = await encryptZugang(plain);
    if (!saveEntries(entries)) throw new Error("Speichern fehlgeschlagen");
    zugangPlainCache = plain;
    render();
    showZugangView();
    showToast(tr("Zugangsdaten verschlüsselt gespeichert"));
  } catch (err) {
    console.warn("Zugangsdaten speichern fehlgeschlagen:", err);
    zugangError.textContent = tr("Speichern nicht möglich – Zugangsdaten können auf diesem Gerät nicht sicher abgelegt werden.");
    zugangError.style.display = "block";
  } finally {
    saveBtnZ.disabled = false;
  }
});
// App in den Hintergrund: Passwort wieder verdecken und Dialog schließen
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && zugangOverlay.style.display !== "none") closeZugangDialog();
});

/* =========================================================
   Bedienungshilfen
   - Design (Automatisch/Hell/Dunkel), Kontrast, Textgröße, Bewegung
   - Dialoge für Screenreader (Fokus, Escape, Hintergrund sperren)
   - Tastaturbedienung der Art-Auswahl, ARIA-Zustände
   ========================================================= */
const A11Y_KEY = "fw_a11y";
const A11Y_DEFAULTS = { theme: "auto", contrast: "auto", textSize: "auto", motion: "auto" };
const IS_IOS_DEVICE = IS_IOS_APP || /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const StatusBarPlugin = IS_NATIVE_APP ? nativePlugin("StatusBar") : null;

function loadA11y() {
  try {
    const raw = JSON.parse(localStorage.getItem(A11Y_KEY) || "{}");
    const out = { ...A11Y_DEFAULTS };
    if (["auto", "light", "dark"].includes(raw.theme)) out.theme = raw.theme;
    if (["auto", "normal", "more"].includes(raw.contrast)) out.contrast = raw.contrast;
    if (raw.textSize === "auto" || (Number(raw.textSize) >= 0.85 && Number(raw.textSize) <= 1.6)) out.textSize = String(raw.textSize);
    if (["auto", "reduce"].includes(raw.motion)) out.motion = raw.motion;
    return out;
  } catch (e) {
    return { ...A11Y_DEFAULTS };
  }
}
function saveA11y(settings) {
  try { localStorage.setItem(A11Y_KEY, JSON.stringify(settings)); } catch (e) { /* privater Modus o. ä. */ }
}
let a11ySettings = loadA11y();

function mq(query) { return !!(window.matchMedia && window.matchMedia(query).matches); }

// iPhone: „Automatisch“ übernimmt die Textgröße aus Einstellungen > Anzeige & Helligkeit > Textgröße
// (Dynamic Type). Standard ist 17 pt -> Faktor 1. Android/Chrome skaliert selbst nach der Systemschrift.
function systemTextScale() {
  if (!IS_IOS_DEVICE || !document.body) return 1;
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;font:-apple-system-body";
  probe.textContent = "A";
  document.body.appendChild(probe);
  const px = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  if (!px || !isFinite(px)) return 1;
  return Math.min(1.6, Math.max(0.85, Math.round((px / 17) * 100) / 100));
}

function resolvedA11y() {
  const s = a11ySettings;
  return {
    theme: s.theme === "auto" ? (mq("(prefers-color-scheme: dark)") ? "dark" : "light") : s.theme,
    contrast: s.contrast === "auto" ? (mq("(prefers-contrast: more)") ? "more" : "normal") : s.contrast,
    motion: s.motion === "reduce" || mq("(prefers-reduced-motion: reduce)") ? "reduce" : "auto",
    textSize: s.textSize === "auto" ? systemTextScale() : Number(s.textSize),
  };
}

function applyA11y() {
  const r = resolvedA11y();
  const root = document.documentElement;
  root.setAttribute("data-theme", r.theme);
  root.setAttribute("data-contrast", r.contrast);
  root.setAttribute("data-motion", r.motion);
  root.style.setProperty("--fs", String(r.textSize));
  root.setAttribute("data-text", r.textSize >= 1.25 ? "large" : "normal");
  // Browser-/Systemleiste (Android-Chrome, installierte PWA)
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", r.theme === "dark" ? (r.contrast === "more" ? "#000000" : "#171E27") : "#1D2B3A");
  // iOS-App: Uhrzeit/Akku in der Statusleiste hell auf dunklem Design, dunkel auf hellem
  if (StatusBarPlugin) {
    try {
      Promise.resolve(StatusBarPlugin.setStyle({ style: r.theme === "dark" ? "DARK" : "LIGHT" })).catch(() => {});
    } catch (e) { /* ältere App-Version ohne StatusBar-Plugin */ }
  }
  updateA11yDialogInfo(r);
}

// Systemänderungen live übernehmen (z. B. Dunkelmodus nach Sonnenuntergang)
["(prefers-color-scheme: dark)", "(prefers-contrast: more)", "(prefers-reduced-motion: reduce)"].forEach((q) => {
  if (!window.matchMedia) return;
  const m = window.matchMedia(q);
  if (typeof m.addEventListener === "function") m.addEventListener("change", applyA11y);
  else if (typeof m.addListener === "function") m.addListener(applyA11y);
});
// Dynamic Type kann sich ändern, während die App im Hintergrund ist
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && a11ySettings.textSize === "auto") applyA11y();
});

const a11yOverlay = $("#a11y-overlay");
function syncA11yRadios() {
  const map = { "a11y-theme": a11ySettings.theme, "a11y-contrast": a11ySettings.contrast, "a11y-text": a11ySettings.textSize, "a11y-motion": a11ySettings.motion };
  Object.entries(map).forEach(([name, value]) => {
    document.querySelectorAll(`input[name="${name}"]`).forEach((inp) => { inp.checked = inp.value === String(value); });
  });
}
function updateA11yDialogInfo(r) {
  const info = $("#a11y-system");
  if (!info) return;
  const sys = [
    mq("(prefers-color-scheme: dark)") ? tr("dunkel") : tr("hell"),
    mq("(prefers-contrast: more)") ? tr("hoher Kontrast") : tr("normaler Kontrast"),
    mq("(prefers-reduced-motion: reduce)") ? tr("Bewegung reduziert") : tr("Animationen an"),
  ];
  info.textContent = tr("Dein System meldet gerade: {sys}.", { sys: sys.join(" · ") });
  const hint = $("#a11y-text-hint");
  if (hint) {
    hint.textContent = IS_IOS_DEVICE
      ? tr("„Automatisch“ folgt der Textgröße in den iPhone-Einstellungen (aktuell {pct} %).", { pct: Math.round(r.textSize * 100) })
      : tr("„Automatisch“ nutzt die Schriftgröße deines Geräts.");
  }
}
function openA11ySettings() {
  menuDropdown.style.display = "none";
  menuBtn.setAttribute("aria-expanded", "false");
  syncA11yRadios();
  updateA11yDialogInfo(resolvedA11y());
  a11yOverlay.style.display = "flex";
}
function closeA11ySettings() { a11yOverlay.style.display = "none"; }
$("#menu-a11y").addEventListener("click", openA11ySettings);

/* ---- Sprache / Language ---- */
const langOverlay = $("#lang-overlay");
function openLangDialog() {
  menuDropdown.style.display = "none";
  menuBtn.setAttribute("aria-expanded", "false");
  const pref = window.FW_LANG_PREF || "auto";
  document.querySelectorAll('input[name="fw-lang"]').forEach((inp) => { inp.checked = inp.value === pref; });
  langOverlay.style.display = "flex";
}
function closeLangDialog() { langOverlay.style.display = "none"; }
$("#menu-lang").addEventListener("click", openLangDialog);
$("#lang-close").addEventListener("click", closeLangDialog);
$("#lang-cancel").addEventListener("click", closeLangDialog);
langOverlay.addEventListener("mousedown", (e) => { if (e.target === langOverlay) closeLangDialog(); });
$("#lang-apply").addEventListener("click", () => {
  const sel = document.querySelector('input[name="fw-lang"]:checked');
  const value = sel ? sel.value : "auto";
  if (value === (window.FW_LANG_PREF || "auto")) { closeLangDialog(); return; }
  if (typeof window.fwSetLang === "function") window.fwSetLang(value);
  else closeLangDialog();
});
$("#a11y-close").addEventListener("click", closeA11ySettings);
$("#a11y-done").addEventListener("click", closeA11ySettings);
a11yOverlay.addEventListener("mousedown", (e) => { if (e.target === a11yOverlay) closeA11ySettings(); });
$("#a11y-reset").addEventListener("click", () => {
  a11ySettings = { ...A11Y_DEFAULTS };
  saveA11y(a11ySettings);
  syncA11yRadios();
  applyA11y();
  showToast(tr("Darstellung zurückgesetzt"));
});
a11yOverlay.addEventListener("change", (e) => {
  const t = e.target;
  if (!t || t.type !== "radio") return;
  const key = { "a11y-theme": "theme", "a11y-contrast": "contrast", "a11y-text": "textSize", "a11y-motion": "motion" }[t.name];
  if (!key) return;
  a11ySettings = { ...a11ySettings, [key]: t.value };
  saveA11y(a11ySettings);
  applyA11y();
});

/* ---- Dialoge: Rolle, Fokus, Escape, Hintergrund sperren ---- */
const dialogStack = [];
const dialogReturnFocus = new Map();
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isShown(el) { return el && el.style.display !== "none" && el.getClientRects().length > 0; }
function updateInert() {
  const top = dialogStack[dialogStack.length - 1];
  Array.from(document.body.children).forEach((el) => {
    if (el.tagName === "SCRIPT" || el.id === "fw-toast") return;
    const shouldBeInert = !!top && el !== top;
    if (shouldBeInert) { el.setAttribute("inert", ""); el.setAttribute("aria-hidden", "true"); }
    else { el.removeAttribute("inert"); el.removeAttribute("aria-hidden"); }
  });
}
function onDialogShown(ov) {
  if (dialogStack.includes(ov)) return;
  dialogReturnFocus.set(ov, document.activeElement);
  dialogStack.push(ov);
  updateInert();
  const box = ov.querySelector(".fw-modal, .fw-viewer-box");
  const title = box && box.querySelector(".fw-modal-title");
  // Erst den Titel ansagen lassen (VoiceOver/TalkBack), dann kann man weiterwischen
  const target = title || (box && box.querySelector(FOCUSABLE));
  if (target) {
    if (target === title) title.setAttribute("tabindex", "-1");
    setTimeout(() => {
      // Hat der Dialog selbst schon ein Feld fokussiert (z. B. „Produkt“), nichts ändern
      if (ov.contains(document.activeElement)) return;
      try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
    }, 30);
  }
}
function onDialogHidden(ov) {
  const i = dialogStack.indexOf(ov);
  if (i === -1) return;
  dialogStack.splice(i, 1);
  updateInert();
  let back = dialogReturnFocus.get(ov);
  dialogReturnFocus.delete(ov);
  // Kam der Dialog aus dem (inzwischen geschlossenen) Menü, zurück auf den Menü-Knopf
  if (back && back.closest && back.closest("#menu-dropdown")) back = menuBtn;
  if (back && document.contains(back) && typeof back.focus === "function" && back.getClientRects().length > 0) {
    try { back.focus({ preventScroll: true }); } catch (e) { /* egal */ }
  }
}
function closeTopDialog() {
  const top = dialogStack[dialogStack.length - 1];
  if (!top) return false;
  const closer = Array.from(top.querySelectorAll(
    '.fw-viewer-close, [id$="-close"], [id$="-cancel"], #btn-cancel, #pro-close-active'
  )).find((b) => isShown(b) || b.offsetParent !== null);
  if (closer) { closer.click(); return true; }
  return false;
}
function initDialogs() {
  document.querySelectorAll(".fw-overlay, .fw-viewer-overlay").forEach((ov) => {
    const box = ov.querySelector(".fw-modal, .fw-viewer-box");
    if (box) {
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-modal", "true");
      const title = box.querySelector(".fw-modal-title");
      if (title) {
        if (!title.id) title.id = `${ov.id || "dlg"}-title`;
        box.setAttribute("aria-labelledby", title.id);
      } else if (ov.id === "fw-viewer-overlay") {
        box.setAttribute("aria-label", tr("Beleg"));
      }
    }
    new MutationObserver(() => {
      if (ov.style.display !== "none") onDialogShown(ov); else onDialogHidden(ov);
    }).observe(ov, { attributes: true, attributeFilter: ["style"] });
  });
  document.addEventListener("keydown", (e) => {
    const top = dialogStack[dialogStack.length - 1];
    if (!top) return;
    if (e.key === "Escape") {
      if (closeTopDialog()) e.preventDefault();
      return;
    }
    if (e.key === "Tab") {
      const items = Array.from(top.querySelectorAll(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !top.contains(document.activeElement))) { last.focus(); e.preventDefault(); }
      else if (!e.shiftKey && (document.activeElement === last || !top.contains(document.activeElement))) { first.focus(); e.preventDefault(); }
    }
  });
}

/* ---- ARIA-Zustände aus den vorhandenen CSS-Klassen ableiten ---- */
function syncAriaState(el) {
  if (el.classList.contains("fw-type-opt")) {
    el.setAttribute("aria-checked", String(el.classList.contains("active")));
  } else if (el.classList.contains("fw-tab")) {
    el.setAttribute("aria-pressed", String(el.classList.contains("active")));
  } else if (el.classList.contains("fw-plan")) {
    el.setAttribute("aria-pressed", String(el.classList.contains("is-selected")));
  }
}
function initAriaStates() {
  document.querySelectorAll(".fw-type-opt").forEach((opt) => {
    opt.setAttribute("role", "radio");
    opt.setAttribute("tabindex", "0");
    opt.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); opt.click(); }
      if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key)) {
        const all = Array.from(document.querySelectorAll(".fw-type-opt")).filter((o) => o.getClientRects().length > 0);
        const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
        const next = all[(all.indexOf(opt) + step + all.length) % all.length];
        if (next) { e.preventDefault(); next.focus(); }
      }
    });
  });
  document.querySelectorAll(".fw-type-opt, .fw-tab, .fw-plan").forEach(syncAriaState);
  new MutationObserver((muts) => {
    muts.forEach((m) => { if (m.target.nodeType === 1) syncAriaState(m.target); });
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
}

/* ---- Deko-Emojis am Textanfang nicht vorlesen („Schild Garantie-Archiv“) ---- */
function hideLeadingEmoji(root) {
  const re = /^(\s*)((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|‍(?:\p{Extended_Pictographic}))*\s*)/u;
  root.querySelectorAll("button, label, .fw-label, .fw-stat-label, .fw-modal-title").forEach((el) => {
    const first = el.firstChild;
    if (!first || first.nodeType !== 3) return;
    const m = first.nodeValue.match(re);
    if (!m) return;
    const span = document.createElement("span");
    span.setAttribute("aria-hidden", "true");
    span.textContent = m[2];
    first.nodeValue = first.nodeValue.slice(m[0].length);
    el.insertBefore(span, first);
  });
}

try { initDialogs(); } catch (e) { console.warn("Dialog-Hilfen:", e); }
try { initAriaStates(); } catch (e) { console.warn("ARIA-Hilfen:", e); }
try { hideLeadingEmoji(document); } catch (e) { /* ältere Browser ohne Unicode-Properties */ }
applyA11y();

/* ---------- Service Worker registrieren ---------- */

if ("serviceWorker" in navigator && !IS_NATIVE_APP) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

/* ---------- Start ---------- */

updateNotifBanner();
render();
checkAndNotify();

/* ---------- Android: Zurück-Taste / Zurück-Geste ----------
   Ohne eigenen Handler beendet Android die App, auch wenn ein Dialog offen ist.
   Jetzt in dieser Reihenfolge:
   1. Menü offen          -> Menü schließen
   2. Dialog offen        -> obersten Dialog schließen (wie mit Escape)
   3. Suche ausgefüllt    -> Suche leeren
   4. sonst               -> App in den Hintergrund (wie die Home-Taste; Daten bleiben)
   Läuft gerade ein Kauf, bleibt der Dialog offen. */
const NativeApp = IS_ANDROID_APP ? nativePlugin("App") : null;
function handleAndroidBack() {
  if (menuDropdown.style.display === "block") {
    menuDropdown.style.display = "none";
    menuBtn.setAttribute("aria-expanded", "false");
    return;
  }
  if (dialogStack.length) {
    if (purchaseBusy && dialogStack[dialogStack.length - 1] === proOverlay) return;
    closeTopDialog();
    return; // Dialog ohne Schließen-Knopf: lieber offen lassen als die App beenden
  }
  const search = document.querySelector('input[type="search"]');
  if (search && search.value) {
    search.value = "";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  Promise.resolve(NativeApp.minimizeApp()).catch(() => {
    Promise.resolve(NativeApp.exitApp()).catch(() => {});
  });
}
if (NativeApp) {
  try {
    NativeApp.addListener("backButton", handleAndroidBack);
  } catch (err) {
    console.warn("Zurück-Taste konnte nicht übernommen werden:", err);
  }
}

/* ---------- Android-App: Hinweis auf Backup-Import beim ersten Start ----------
   Wer von der alten Android-Version (TWA) kommt, startet mit leerer App,
   weil die neue App einen eigenen Speicher hat. Solange noch keine Einträge
   da sind, bietet die App den Import des Backups an. */
const IMPORT_HINT_KEY = "fw_import_hint_done";
function updateImportHint() {
  const banner = document.getElementById("fw-import-hint");
  if (!banner) return;
  let done = false;
  try { done = localStorage.getItem(IMPORT_HINT_KEY) === "1"; } catch (err) { /* egal */ }
  banner.style.display = !done && entries.length === 0 ? "flex" : "none";
}
if (IS_ANDROID_APP) {
  // Die Capacitor-Konfiguration legt die Web-Ansicht für iOS unter die
  // Statusleiste; auf Android bleibt sie darunter (Abstände kommen per CSS).
  if (StatusBarPlugin) Promise.resolve(StatusBarPlugin.setOverlaysWebView({ overlay: false })).catch(() => {});

  const banner = document.createElement("div");
  banner.className = "fw-notif-banner";
  banner.id = "fw-import-hint";
  banner.setAttribute("role", "status");
  banner.style.display = "none";
  banner.style.flexWrap = "wrap";
  // Nur feste Texte aus dem Wörterbuch, keine Nutzereingaben -> innerHTML unbedenklich
  banner.innerHTML = `<span><strong>${tr("Willkommen in der neuen Version!")}</strong> ${tr("Du hast vor dem Update ein Backup gespeichert? Dann hol dir deine Einträge hier zurück.")}</span>` +
    `<button type="button" id="fw-import-hint-btn">${tr("Backup importieren")}</button>` +
    `<button type="button" id="fw-import-hint-no" style="background:transparent;color:inherit;border:1px solid currentColor">${tr("Nein, danke")}</button>`;
  const notifBannerEl = document.getElementById("fw-notif-banner");
  notifBannerEl.parentNode.insertBefore(banner, notifBannerEl);
  document.getElementById("fw-import-hint-btn").addEventListener("click", () => {
    document.getElementById("menu-import").click();
  });
  document.getElementById("fw-import-hint-no").addEventListener("click", () => {
    try { localStorage.setItem(IMPORT_HINT_KEY, "1"); } catch (err) { /* egal */ }
    updateImportHint();
  });
  // Nach dem ersten eigenen Eintrag oder einem Import verschwindet der Hinweis
  // (saveEntries() ruft window.fwRemindersChanged auf).
  const origFwChanged = window.fwRemindersChanged;
  window.fwRemindersChanged = () => {
    updateImportHint();
    if (typeof origFwChanged === "function") origFwChanged();
  };
  updateImportHint();
}
