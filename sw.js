const CACHE_NAME = "fristen-waechter-v12";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./i18n.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Netzwerk-zuerst für die eigenen App-Dateien: Solange Internet da ist,
// wird immer die aktuelle, gerade hochgeladene Version geladen (und der
// Cache dabei nebenbei aktualisiert). Nur wenn das Netzwerk nicht
// erreichbar ist, springt der zuletzt gecachte Stand als Offline-Fallback
// ein. So bleiben Updates sichtbar, ohne dass die Cache-Version jedes Mal
// von Hand hochgezählt werden muss.
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || Response.error()))
  );
});

// Best-effort: periodische Hintergrund-Prüfung, falls der Browser
// die Periodic Background Sync API unterstützt (aktuell nur Chrome/Android,
// und nur wenn die App installiert + regelmäßig genutzt wird).
self.addEventListener("periodicsync", (event) => {
  if (event.tag === "fristen-check") {
    event.waitUntil(checkDeadlinesAndNotify());
  }
});

// Fallback: einmaliger Hintergrund-Sync, wenn die App das anfordert.
self.addEventListener("sync", (event) => {
  if (event.tag === "fristen-check-once") {
    event.waitUntil(checkDeadlinesAndNotify());
  }
});

const SW_TEXTS = {
  de: "Öffne die App, um zu prüfen, ob eine Frist bald abläuft.",
  en: "Open the app to check whether a deadline is coming up.",
  es: "Abre la app para comprobar si algún plazo vence pronto.",
  el: "Άνοιξε την εφαρμογή για να δεις αν λήγει σύντομα κάποια προθεσμία.",
  uk: "Відкрийте застосунок, щоб перевірити, чи не спливає якийсь строк.",
  hy: "Բացեք հավելվածը՝ ստուգելու, թե արդյոք որևէ ժամկետ շուտով լրանում է։",
};

async function checkDeadlinesAndNotify() {
  const clientsList = await self.clients.matchAll({ includeUncontrolled: true, type: "window" });
  if (clientsList.length > 0) {
    // App ist offen — die App selbst kümmert sich ums Prüfen/Anzeigen.
    return;
  }
  // Kein offenes Fenster: Service Worker hat keinen Zugriff auf localStorage,
  // daher nur ein allgemeiner Hinweis, falls die API tatsächlich feuert.
  const swLang = String((self.navigator && self.navigator.language) || "de").toLowerCase().split("-")[0];
  await self.registration.showNotification("Fristen-Wächter", {
    // Die Sprachwahl der App (localStorage) ist hier nicht lesbar -> Gerätesprache
    body: SW_TEXTS[swLang] || SW_TEXTS.en,
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    tag: "fristen-reminder",
  });
}
