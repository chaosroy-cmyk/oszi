#!/usr/bin/env node
/* Browser-Rauchtest des Trainers (Playwright/Chromium).
 *   node trainer/tools/smoke.cjs [--shots <ordner>]
 * Startet einen kleinen statischen Server auf einem freien Port (nur localhost),
 * bedient Labor, Multimeter, Fehlereinbau, Trainingsfall, Fachwerte,
 * Export/Import und prüft den Offline-Betrieb über den Service Worker.
 * Exit-Code 1 bei Laufzeitfehlern oder falschen Messwerten. */
"use strict";
const http = require("http"), fs = require("fs"), path = require("path");
let chromium;
try { ({ chromium } = require("playwright")); } catch (e) { console.error("Playwright fehlt."); process.exit(2); }

const ROOT = path.resolve(__dirname, "..");
const TYPEN = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".webmanifest": "application/manifest+json",
                ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json" };
const shotsIdx = process.argv.indexOf("--shots");
const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  const datei = path.join(ROOT, url === "/" ? "index.html" : url);
  if (!datei.startsWith(ROOT) || !fs.existsSync(datei) || fs.statSync(datei).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "Content-Type": TYPEN[path.extname(datei)] || "application/octet-stream", "Cache-Control": "no-cache" });
  fs.createReadStream(datei).pipe(res);
});

const fehler = [];
function pruefe(bed, text) { console.log((bed ? "  ✓ " : "  ✗ ") + text); if (!bed) fehler.push(text); }

server.listen(0, "127.0.0.1", async () => {
  const base = "http://127.0.0.1:" + server.address().port + "/";
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on("pageerror", e => fehler.push("Laufzeitfehler: " + e.message));
  p.on("console", m => { if (m.type() === "error") fehler.push("Konsole: " + m.text()); });
  const shot = async n => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, n), fullPage: true }); };
  try {
    await p.goto(base + "index.html", { waitUntil: "networkidle" });
    pruefe(/Grundstromkreis/.test(await p.textContent("main")), "Startseite listet Themen");

    await p.goto(base + "index.html#/thema/grundstromkreis/animation");
    await p.waitForSelector(".lab-svg .el");
    await p.waitForTimeout(400);
    pruefe((await p.$$(".punkte circle")).length > 10, "Stromfluss-Punkte werden gezeichnet");
    await shot("gsk.png");

    await p.click("[data-modus=messen]");
    await p.selectOption("[data-wahl=rot]", "N3");
    await p.selectOption("[data-wahl=schwarz]", "N4");
    const uL = await p.textContent(".mm-wert");
    pruefe(/^12,4\d V$/.test(uL), "Spannung über der Lampe ≈ 12,4 V (" + uL + ")");
    await p.click("[data-aktion=loesen]");
    await p.click("[data-knoten=P] circle.treffer", { force: true });
    await p.click("[data-knoten=M] circle.treffer", { force: true });
    const uPM = await p.textContent(".mm-wert");
    pruefe(/^12,5\d V$/.test(uPM), "Klemmenspannung per Antippen gemessen (" + uPM + ")");
    await p.click("[data-art=I]"); await p.selectOption("[data-wahl=element]", "H1");
    pruefe((await p.textContent(".mm-wert")) === "1,82 A", "Strom durch H1 = 1,82 A");
    await p.click("[data-art=R]"); await p.selectOption("[data-wahl=rot]", "N3"); await p.selectOption("[data-wahl=schwarz]", "N4");
    pruefe(/spannungsfreien/.test(await p.textContent(".mm-info")), "Ohmmessung unter Spannung gesperrt");
    await p.check(".opt-batt");
    pruefe((await p.textContent(".mm-wert")) === "6,86 Ω", "Lampenwiderstand spannungsfrei 6,86 Ω");
    await p.uncheck(".opt-batt");

    await p.click("[data-modus=fehler]");
    await p.selectOption("[data-wahl=fehler]", "L1");
    await p.selectOption("[data-wahl=pin]", "a");
    await p.click("[data-fehler=masseschluss]");
    pruefe(/F1 hat ausgelöst/.test(await p.textContent("#toast")), "Masseschluss: Sicherung F1 löst aus");
    pruefe(await p.isVisible(".opt-sich"), "Knopf „Sicherungen erneuern“ sichtbar");
    await shot("gsk-fehler.png");
    await p.click("[data-aktion=alle-weg]"); await p.click(".opt-sich");
    pruefe(!(await p.isVisible(".opt-sich")), "Sicherung erneuert");
    await p.click("[data-richtung=elektronen]");
    pruefe(/Elektronenfluss/.test(await p.textContent(".richtung-text")), "Umschalter Elektronenfluss");
    await p.click("[data-richtung=technisch]");

    await p.goto(base + "index.html#/thema/relais/animation"); await p.waitForSelector(".lab-svg .el");
    pruefe((await p.$$(".punkte.kreis-last circle")).length === 0, "Relais: ohne Steuerstrom kein Laststrom");
    await p.click("[data-schalter=S1]"); await p.waitForTimeout(300);
    pruefe((await p.$$(".punkte.kreis-steuer circle")).length > 0 && (await p.$$(".punkte.kreis-last circle")).length > 0,
      "Relais: Steuer- und Laststrom getrennt animiert");
    await shot("relais.png");

    await p.goto(base + "index.html#/fall/gsk-1"); await p.waitForSelector(".lab-svg .el");
    pruefe((await p.$$(".fehler-mark")).length === 0, "Fehler im Trainingsfall verdeckt");
    await p.selectOption("#antwort", "L2"); await p.click("#pruefen");
    pruefe(/Richtig/.test(await p.textContent("#rueck")), "Fall gelöst, Rückmeldung");
    pruefe((await p.$$(".fehler-mark")).length === 1, "Fehler nach Antwort aufgedeckt");
    const gesp = JSON.parse(await p.evaluate(() => localStorage.getItem("kfz-elektronik-trainer.v1")));
    pruefe(gesp.faelle["gsk-1"].richtig === 1, "Ergebnis in localStorage gespeichert");

    await p.goto(base + "index.html#/fakten");
    pruefe((await p.$$(".fakt")).length > 50, "Fachwerte-Seite listet alle FACTS");
    pruefe((await p.$$(".st-TODO-PRUEFEN")).length >= 3, "TODO-PRÜFEN sichtbar gekennzeichnet");
    await shot("fakten.png");

    await p.goto(base + "index.html#/fortschritt");
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#exp")]);
    const exp = JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
    pruefe(exp.app === "kfz-elektronik-trainer" && exp.faelle["gsk-1"], "Export als JSON");
    exp.faelle["gsk-1"].richtig = 7;
    const tmp = path.join(require("os").tmpdir(), "kfz-trainer-import-test.json");
    fs.writeFileSync(tmp, JSON.stringify(exp));
    p.once("dialog", d => d.accept());
    await p.setInputFiles("#imp", tmp); await p.waitForTimeout(300);
    pruefe(JSON.parse(await p.evaluate(() => localStorage.getItem("kfz-elektronik-trainer.v1"))).faelle["gsk-1"].richtig === 7, "Import übernimmt Fortschritt");
    fs.writeFileSync(tmp, JSON.stringify({ app: "fremd" }));
    await p.setInputFiles("#imp", tmp); await p.waitForTimeout(300);
    pruefe(/Import fehlgeschlagen/.test(await p.textContent("#toast")), "Fremde Datei wird abgelehnt");
    fs.unlinkSync(tmp);

    await p.goto(base + "index.html", { waitUntil: "load" });
    await p.evaluate(() => navigator.serviceWorker.ready);
    await p.reload({ waitUntil: "load" });
    await ctx.setOffline(true);
    await p.reload({ waitUntil: "load" });
    pruefe(/KFZ-Elektronik Trainer/.test(await p.textContent("h1")), "Offline-Start aus dem Service-Worker-Cache");
    await ctx.setOffline(false);
  } catch (e) { fehler.push("Abbruch: " + e.message); }
  await browser.close(); server.close();
  if (fehler.length) { console.error("FEHLGESCHLAGEN:\n  " + fehler.join("\n  ")); process.exit(1); }
  console.log("OK – Rauchtest bestanden");
});
