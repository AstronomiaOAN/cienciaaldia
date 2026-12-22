/* Ciencia al día · service worker de la app
   - Guarda la app para usarla sin conexión.
   - Revisa los eventos y muestra recordatorios y avisos de eventos nuevos. */
const VERSION = "cad-app-v1";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "../icono-512.png", "../favicon.svg"];
const DATA = ["../data/eventos.json", "../data/recursos.json"];
const STATE = "cad-estado";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.concat(DATA)).catch(() => c.addAll(SHELL))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== STATE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // Datos: primero la red, si no hay conexión lo guardado.
  if (url.pathname.includes("/data/")) {
    e.respondWith(
      fetch(req).then((r) => {
        const copy = r.clone();
        caches.open(VERSION).then((c) => c.put(url.pathname, copy));
        return r;
      }).catch(() => caches.match(url.pathname))
    );
    return;
  }
  // App: lo guardado al instante y se actualiza en segundo plano.
  if (url.pathname.includes("/app/") || url.pathname.endsWith("/icono-512.png") || url.pathname.endsWith("/favicon.svg")) {
    e.respondWith(
      caches.match(req, { ignoreSearch: true }).then((hit) => {
        const net = fetch(req).then((r) => {
          if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
          return r;
        }).catch(() => hit);
        return hit || net;
      })
    );
  }
});

/* ---------- Estado guardado (preferencias, guardados, memoria de avisos) ---------- */
async function leer(clave, def) {
  const c = await caches.open(STATE);
  const r = await c.match("/__" + clave);
  if (!r) return def;
  try { return await r.json(); } catch (x) { return def; }
}
async function escribir(clave, valor) {
  const c = await caches.open(STATE);
  await c.put("/__" + clave, new Response(JSON.stringify(valor), { headers: { "Content-Type": "application/json" } }));
}

self.addEventListener("message", (e) => {
  const d = e.data || {};
  if (d.type === "estado") {
    e.waitUntil(escribir("estado", { prefs: d.prefs, saved: d.saved || [] }).then(() => (d.check ? revisar() : null)));
  }
});

self.addEventListener("periodicsync", (e) => {
  if (e.tag === "cad-revisar") e.waitUntil(revisar());
});

/* ---------- Revisión de eventos ---------- */
const pd = (s) => { if (!s) return null; const [y, m, d] = String(s).split("-").map(Number); return y ? new Date(y, (m || 1) - 1, d || 1) : null; };
function hoy() { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate()); }
const dias = (d) => Math.round((d - hoy()) / 864e5);
const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

async function revisar() {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const estado = await leer("estado", null);
  if (!estado || !estado.prefs) return;
  let datos;
  try {
    const r = await fetch("../data/eventos.json", { cache: "no-cache" });
    datos = await r.json();
    (await caches.open(VERSION)).put(new URL("../data/eventos.json", location.href).pathname, new Response(JSON.stringify(datos), { headers: { "Content-Type": "application/json" } }));
  } catch (x) { return; }
  const ev = Array.isArray(datos.eventos) ? datos.eventos : [];
  const mem = await leer("memoria", { vistos: null, avisados: [] });
  const avisados = new Set(mem.avisados || []);
  const avisos = [];
  const { prefs } = estado;
  const saved = new Set(estado.saved || []);

  if (prefs.rec) {
    for (const e of ev) {
      if (!saved.has(e.id)) continue;
      const a = pd(e.inicio);
      if (a) {
        const n = dias(a), k = "ini:" + e.id + ":" + e.inicio;
        if (n >= 0 && n <= 1 && !avisados.has(k)) {
          avisos.push({ titulo: n === 0 ? "Hoy: " + e.titulo : "Mañana: " + e.titulo, cuerpo: e.ciudad + " · " + (e.institucion || "").split(" · ")[0], id: e.id, tag: k });
          avisados.add(k);
        }
      }
      const c = pd(e.cierre);
      if (c && e.convocatoria) {
        const n = dias(c), k = "cie:" + e.id + ":" + e.cierre;
        if (n >= 0 && n <= 3 && !avisados.has(k)) {
          avisos.push({ titulo: "Cierra " + (n === 0 ? "hoy" : n === 1 ? "mañana" : "en " + n + " días") + " la convocatoria", cuerpo: e.titulo, id: e.id, tag: k });
          avisados.add(k);
        }
      }
    }
  }

  const ids = ev.map((e) => e.id);
  if (mem.vistos && prefs.nuevos) {
    const vistos = new Set(mem.vistos);
    const ramas = new Set(prefs.ramas || []);
    const nuevos = ev.filter((e) => !vistos.has(e.id) && ramas.has(e.area) && !(pd(e.fin || e.inicio) && dias(pd(e.fin || e.inicio)) < 0));
    if (nuevos.length === 1) {
      const e = nuevos[0], a = pd(e.inicio);
      avisos.push({ titulo: "Nuevo evento de " + e.area, cuerpo: e.titulo + " · " + e.ciudad + (a ? " · " + a.getDate() + " " + MES[a.getMonth()] : ""), id: e.id, tag: "cad-nuevos" });
    } else if (nuevos.length > 1) {
      avisos.push({ titulo: nuevos.length + " eventos nuevos en Ciencia al día", cuerpo: nuevos.slice(0, 3).map((e) => "• " + e.titulo).join("\n"), id: "", tag: "cad-nuevos" });
    }
  }

  await escribir("memoria", { vistos: ids, avisados: [...avisados].slice(-300) });
  for (const a of avisos.slice(0, 5)) {
    await self.registration.showNotification(a.titulo, {
      body: a.cuerpo, tag: a.tag, icon: "icon-192.png", badge: "icon-192.png",
      data: { url: "./" + (a.id ? "#ev=" + encodeURIComponent(a.id) : "?tab=explorar"), id: a.id }
    });
  }
}

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const d = e.notification.data || {};
  const destino = new URL(d.url || "./", self.registration.scope).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
      for (const c of cs) {
        if (c.url.startsWith(self.registration.scope)) {
          if (d.id) c.postMessage({ type: "abrir", id: d.id });
          return c.focus();
        }
      }
      return self.clients.openWindow(destino);
    })
  );
});
