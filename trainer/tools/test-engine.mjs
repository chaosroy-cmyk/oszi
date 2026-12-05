#!/usr/bin/env node
/* Prüft FACTS, Netzlisten und die Schaltungs-Engine gegen Handrechnungen.
 *   node --test trainer/tools/test-engine.mjs
 * Der Kern wird aus trainer/index.html (<script id="kern">) gelesen,
 * damit genau der ausgelieferte Code getestet wird. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import vm from "node:vm";

const dir = path.dirname(fileURLToPath(import.meta.url));
const html = readFileSync(path.join(dir, "..", "index.html"), "utf8");
const m = html.match(/<script id="kern">([\s\S]*?)<\/script>/);
if (!m) throw new Error('<script id="kern"> nicht gefunden');
const ctx = { globalThis: null };
ctx.globalThis = ctx;
vm.runInNewContext(m[1], ctx);
const K = ctx.KERN;
const nah = (ist, soll, tol = 1e-6, msg) =>
  assert.ok(Math.abs(ist - soll) <= tol * Math.max(1, Math.abs(soll)), `${msg || ""} ist ${ist}, soll ${soll}`);

const GSK = K.NETZE.grundstromkreis;
const REL = K.NETZE.relais;
const rhoCu = 1 / 58;

/* ---------------- FACTS ---------------- */
test("FACTS: jeder Eintrag hat Status und Quelle", () => {
  const STATUS = ["belegt", "nominal", "herstellerabhaengig", "sekundaer", "TODO-PRUEFEN"];
  let n = 0;
  (function walk(o, p) {
    if (Array.isArray(o)) return o.forEach((x, i) => walk(x, p + "." + i));
    if (o && typeof o === "object") {
      if ("v" in o || "text" in o) {
        n++;
        assert.ok(STATUS.includes(o.s), `${p}: Status fehlt/ungültig (${o.s})`);
        assert.ok(typeof o.q === "string" && o.q.length > 10, `${p}: Quelle fehlt`);
        if ("v" in o) assert.equal(typeof o.v, "number", `${p}: v keine Zahl`);
        return;
      }
      Object.keys(o).forEach(k => walk(o[k], p ? p + "." + k : k));
    }
  })(K.FACTS, "");
  assert.ok(n > 50, "zu wenige Fachwerte: " + n);
});

test("FACTS: Vorgabewerte (Dezember 2026) exakt", () => {
  const F = K.FACTS;
  assert.equal(F.hv.dcUnten.v, 60); assert.equal(F.hv.dcOben.v, 1500);
  assert.equal(F.hv.acUnten.v, 30); assert.equal(F.hv.acOben.v, 1000);
  assert.equal(F.hv.isoDc.v, 100); assert.equal(F.hv.isoAc.v, 500);
  assert.equal(F.hv.paMax.v, 0.1); assert.equal(F.hv.paStrom.v, 0.2);
  assert.equal(F.hv.entladeU.v, 60); assert.equal(F.hv.entladeT.v, 5);
  assert.equal(F.ove.ausgabe.text, "2024-12-01");
  assert.equal(F.ove.stufen[0].id, "HV-0");
  assert.match(F.ove.stufen.find(s => s.id === "HV-2").text, /Freischalten.*keine Arbeiten unter Spannung/);
  assert.equal(F.ove.stufen.find(s => s.id === "HV-3").s, "TODO-PRUEFEN");
  const c = F.can.hs;
  assert.equal(c.rezessiv.v, 2.5); assert.equal(c.domHigh.v, 3.5); assert.equal(c.domLow.v, 1.5);
  assert.equal(c.diff.v, c.domHigh.v - c.domLow.v);
  assert.equal(c.abschluss.v, 120); assert.equal(c.messGesamt.v, 60); assert.equal(c.messEinFehlt.v, 120);
  assert.equal(c.messGesamt.v, c.abschluss.v / 2, "2 × 120 Ω parallel = 60 Ω");
  assert.equal(c.vwZentral.v, 66); assert.equal(c.vwZentral.s, "herstellerabhaengig");
  assert.match(c.domHigh.n, /TODO-PRUEFEN/);
  assert.deepEqual([F.can.klassisch.bytes.v, F.can.klassisch.rate.v], [8, 1]);
  assert.deepEqual([F.can.fd.bytes.v, F.can.fd.rate.v], [64, 8]);
  assert.deepEqual([F.can.xl.bytes.v, F.can.xl.rate.v], [2048, 20]);
  const l = F.lin;
  assert.deepEqual([l.master.v, l.teilnehmer.v, l.rateMin.v, l.rateMax.v, l.pullMaster.v, l.pullSlave.v, l.breakBits.v], [1, 16, 1, 20, 1, 30, 13]);
  const fr = F.flexray;
  assert.deepEqual([fr.rate.v, fr.ruhe.v, fr.datenHoch.v, fr.datenTief.v, fr.abschlussMin.v, fr.abschlussMax.v], [10, 2.5, 3.5, 1.5, 80, 110]);
  assert.equal(F.hv.schuetzReihenfolge.s, "herstellerabhaengig");
});

test("FACTS sind unveränderlich", () => {
  assert.ok(Object.isFrozen(K.FACTS.can.hs.rezessiv));
  assert.throws(() => { "use strict"; K.FACTS.can.hs.rezessiv.v = 3; });
});

test("fv/zahl: deutsche Schreibweise", () => {
  assert.equal(K.fv("can.hs.rezessiv"), "2,5 V");
  assert.equal(K.fv("hv.paMax"), "0,1 Ω");
  assert.equal(K.fv("hv.dcOben"), "1500 V");
  assert.equal(K.fv("can.xl.bytes"), "2048 Byte");
  assert.equal(K.fv("ove.ausgabe"), "2024-12-01");
  assert.equal(K.zahl(-1.25, 2), "−1,25");
  assert.throws(() => K.fact("gibt.es.nicht"));
});

/* ---------------- Netzlisten ---------------- */
test("Netzlisten sind strukturell gültig", () => {
  for (const id of Object.keys(K.NETZE)) {
    const e = K.pruefeNetz(K.NETZE[id]);
    assert.equal(e.length, 0, id + ": " + e.join("; "));
  }
});

test("pruefeNetz erkennt Fehler", () => {
  const kaputt = { knoten: [{ id: "A", x: 0, y: 0 }], bauteile: [{ id: "X", typ: "lampe", a: "A", b: "B" }] };
  const e = K.pruefeNetz(kaputt);
  assert.ok(e.some(s => /Masse/.test(s)));
  assert.ok(e.some(s => /unbekanntem Knoten B/.test(s)));
  assert.ok(e.some(s => /Un fehlt/.test(s)));
});

/* ---------------- Engine: Grundstromkreis ---------------- */
function rGesamtGSK() {
  return 0.02 + K.MODELL.rSicherung + K.MODELL.rKontakt + rhoCu * 2 / 1 + 12 * 12 / 21 + rhoCu * 0.5 / 1 + rhoCu * 0.4 / 25;
}

test("Grundstromkreis: Strom = U / R_gesamt (Reihenschaltung)", () => {
  const z = K.neuerZustand(GSK);
  const r = K.loese(GSK, z);
  const I = 12.6 / rGesamtGSK();
  assert.ok(r.konvergiert);
  for (const id of ["G1", "F1", "S1", "L1", "H1", "L2", "L3"]) nah(r.I[id], I, 1e-6, id);
  nah(r.U.H1, I * 144 / 21, 1e-6, "U Lampe");
  nah(r.V.P, 12.6 - I * 0.02, 1e-6, "Klemmenspannung");
  // Maschenregel: Summe der Teilspannungen = Klemmenspannung
  const summe = r.U.F1 + r.U.S1 + r.U.L1 + r.U.H1 + r.U.L2 + r.U.L3;
  nah(summe, r.V.P, 1e-9, "Maschenregel");
});

test("Schalter offen: kein Strom, Spannung über dem Schalter ≈ Batteriespannung", () => {
  const z = K.neuerZustand(GSK); z.schalter.S1 = false;
  const r = K.loese(GSK, z);
  assert.ok(Math.abs(r.I.H1) < 1e-9);
  const u = K.messeU(GSK, z, "N1", "N2");
  nah(u.wert, 12.6, 1e-4, "U über offenem Schalter");
  const u2 = K.messeU(GSK, z, "N3", "M");
  assert.ok(Math.abs(u2.wert) < 1e-3, "Lampe Pin 1 gegen Masse ≈ 0 V");
});

test("Unterbrechung Masseleitung: beide Lampenpins auf Plus, Lampe spannungslos", () => {
  const z = K.neuerZustand(GSK); z.fehler.L2 = { typ: "unterbrechung" };
  const r = K.loese(GSK, z);
  assert.ok(Math.abs(r.I.H1) < 1e-6);
  nah(K.messeU(GSK, z, "N3", "M").wert, 12.6, 1e-4);
  nah(K.messeU(GSK, z, "N4", "M").wert, 12.6, 1e-4);
  assert.ok(Math.abs(K.messeU(GSK, z, "N3", "N4").wert) < 1e-3);
  nah(K.messeU(GSK, z, "N4", "K").wert, 12.6, 1e-4, "volle Spannung über der Unterbrechung");
});

test("Übergangswiderstand: Strom sinkt, Spannungsfall = I · R_ü", () => {
  const z = K.neuerZustand(GSK); z.fehler.L1 = { typ: "uebergang", pin: "b", R: 3 };
  const r = K.loese(GSK, z);
  const I = 12.6 / (rGesamtGSK() + 3);
  nah(r.I.H1, I, 1e-6);
  nah(K.messeU(GSK, z, "N2", "N3").wert, I * (rhoCu * 2 + 3), 1e-4, "Spannungsfall über L1 inkl. Stecker");
});

test("Kurzschluss nach Masse vor der Lampe: Sicherung löst aus", () => {
  const z = K.neuerZustand(GSK); z.fehler.L1 = { typ: "masseschluss", pin: "a" };
  const r = K.loese(GSK, z);
  assert.equal(z.sicherungDefekt.F1, true);
  assert.ok(r.ereignisse.some(t => /F1 hat ausgelöst/.test(t)));
  assert.ok(Math.abs(r.I.H1) < 1e-6);
  assert.ok(Math.abs(r.I.F1) < 1e-6);
  nah(K.messeU(GSK, z, "N1", "M").wert, 0, 1e-3);
  nah(K.messeU(GSK, z, "P", "N1").wert, 12.6, 1e-4, "Spannung über ausgelöster Sicherung");
});

test("Kurzschluss nach Plus auf der Masseseite: Lampe überbrückt, hoher Strom ohne Sicherung", () => {
  const z = K.neuerZustand(GSK); z.fehler.H1 = { typ: "plusschluss", pin: "b" };
  const r = K.loese(GSK, z);
  assert.ok(!z.sicherungDefekt.F1, "F1 liegt nicht im Fehlerstromweg");
  const Inenn = 12.6 / rGesamtGSK();
  assert.ok(Math.abs(r.I.H1) < 0.2 * Inenn, "Lampe weitgehend überbrückt: " + r.I.H1);
  assert.ok(Math.abs(r.I.L2) > 100, "sehr hoher Strom über die Masseleitung");
  assert.ok(r.V.P < 8, "Batteriespannung bricht unter dem Kurzschlussstrom ein: " + r.V.P);
});

test("Schwebende Knoten werden erkannt", () => {
  const z = K.neuerZustand(GSK); z.schalter.S1 = false; z.fehler.L2 = { typ: "unterbrechung" };
  const r = K.loese(GSK, z);
  assert.ok(r.schwebend.N2 && r.schwebend.N3 && r.schwebend.N4);
  assert.ok(!r.schwebend.P && !r.schwebend.N1 && !r.schwebend.K);
});

test("Ohmmessung: gesperrt unter Spannung, Werte spannungsfrei", () => {
  const z = K.neuerZustand(GSK);
  assert.equal(K.messeR(GSK, z, "N3", "N4").gesperrt, true);
  z.batterieAb = true;
  nah(K.messeR(GSK, z, "N3", "N4").wert, 144 / 21, 1e-5, "Lampenwiderstand");
  nah(K.messeR(GSK, z, "N2", "N3").wert, rhoCu * 2, 1e-4, "Leitung L1");
  z.schalter.S1 = false;
  assert.equal(K.messeR(GSK, z, "N1", "N2").OL, true, "offener Schalter = OL");
  z.fehler.H1 = { typ: "unterbrechung" };
  assert.equal(K.messeR(GSK, z, "N3", "N4").OL, true, "durchgebrannte Lampe = OL");
  const r = K.loese(GSK, z);
  assert.ok(Math.abs(r.I.H1) < 1e-9, "abgeklemmt: kein Strom");
});

test("Strommessung in Reihe", () => {
  const z = K.neuerZustand(GSK);
  nah(K.messeI(GSK, z, "H1").wert, 12.6 / rGesamtGSK(), 1e-6);
});

/* ---------------- Engine: Relais ---------------- */
test("Relais: Schalter aus – kein Steuer- und kein Laststrom", () => {
  const z = K.neuerZustand(REL);
  const r = K.loese(REL, z);
  assert.ok(Math.abs(r.I.K1S) < 1e-9 && Math.abs(r.I.M1) < 1e-6);
  assert.ok(!z.relaisAn.K1S);
});

test("Relais: Schalter ein – Spule zieht an, Laststrom fließt", () => {
  const z = K.neuerZustand(REL); z.schalter.S1 = true;
  const r = K.loese(REL, z);
  assert.ok(z.relaisAn.K1S, "Relais angezogen");
  assert.ok(r.I.K1S > 0.1 && r.I.K1S < 0.2, "Steuerstrom ~ U/80 Ω: " + r.I.K1S);
  assert.ok(r.I.M1 > 8 && r.I.M1 < 11, "Laststrom ~ U/1,2 Ω: " + r.I.M1);
  nah(r.I.F2, r.I.M1, 1e-9, "Laststrom über F2");
  nah(r.I.F1, r.I.K1S, 1e-9, "Steuerstrom über F1");
  assert.ok(!z.sicherungDefekt.F2);
});

test("Relais: Spulenmasse unterbrochen – Relais zieht nicht an", () => {
  const z = K.neuerZustand(REL); z.schalter.S1 = true; z.fehler.L4 = { typ: "unterbrechung" };
  const r = K.loese(REL, z);
  assert.ok(!z.relaisAn.K1S);
  assert.ok(Math.abs(r.I.M1) < 1e-6);
});

test("Relais: Übergangswiderstand an Kl. 86 unterhalb Abfallspannung – Relais fällt ab", () => {
  const z = K.neuerZustand(REL); z.schalter.S1 = true;
  K.loese(REL, z); assert.ok(z.relaisAn.K1S);
  z.fehler.K1S = { typ: "uebergang", pin: "a", R: 400 };   // Spule bekommt ~12,6·80/480 ≈ 2,1 V < Uab
  K.loese(REL, z); assert.ok(!z.relaisAn.K1S);
});

/* ---------------- Diode ---------------- */
test("Diode: Durchlass- und Sperrrichtung", () => {
  const mk = (a, b) => ({
    id: "d", titel: "d", werte: "rechenbeispiel", ansicht: { w: 100, h: 100 },
    knoten: [{ id: "M", x: 0, y: 0, masse: true }, { id: "P", x: 0, y: 50 }, { id: "X", x: 50, y: 50 }],
    bauteile: [
      { id: "G", typ: "batterie", a: "M", b: "P", U: 12, Ri: 0.01 },
      { id: "D", typ: "diode", a, b },
      { id: "R", typ: "widerstand", a: "X", b: "M", R: 100 }
    ]
  });
  const vorw = mk("P", "X");
  assert.equal(K.pruefeNetz(vorw).length, 0);
  let z = K.neuerZustand(vorw), r = K.loese(vorw, z);
  const I = (12 - 0.7) / (100 + 0.05 + 0.01);
  nah(r.I.D, I, 1e-4, "Durchlassstrom");
  const rueck = mk("X", "P");
  z = K.neuerZustand(rueck); r = K.loese(rueck, z);
  assert.ok(Math.abs(r.I.D) < 1e-9, "Sperrstrom ≈ 0");
  z.batterieAb = true;
  assert.equal(K.messeR(vorw, Object.assign(K.neuerZustand(vorw), { batterieAb: true }), "X", "P").OL, true, "Ohm in Sperrrichtung OL");
});

/* ---------------- Formatierung ---------------- */
test("Anzeigeformat Multimeter", () => {
  assert.equal(K.formatU(12.5432), "12,54 V");
  assert.equal(K.formatU(0.183), "183 mV");
  assert.equal(K.formatU(0), "0,0 mV");
  assert.equal(K.formatI(1.8188), "1,82 A");
  assert.equal(K.formatI(0.157), "157 mA");
  assert.equal(K.formatR(6.857), "6,86 Ω");
  assert.equal(K.formatR(null), "OL");
});
