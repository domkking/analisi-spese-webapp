import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  addFund,
  addMethod,
  addMovement,
  AppError,
  categoriesFor,
  categoryFunds,
  categoryOverview,
  categorySource,
  categoryTotals,
  centsToDecimalString,
  cleanText,
  computeMetrics,
  createDefaultLedger,
  currentKey,
  deleteCategory,
  deleteFunds,
  deleteMovements,
  fundsForKey,
  divRound,
  formatDateIt,
  formatEur,
  formatPercentTenths,
  formatPeriodLabel,
  keyForDate,
  ledgerFromJson,
  parseAmount,
  parseBackup,
  pickTopCategories,
  plural,
  parseIsoDate,
  periodBounds,
  reorderCategories,
  savePeriodParams,
  serializeLedger,
  shiftKey,
  sortCategories,
  startBalance,
  spentByKey,
  totalCategoryBudget,
  updateCategory,
  updateFund,
  updateMethod,
  updateMovement,
  upsertCategory,
  ValidationError,
  type Change,
  type Ledger,
} from "../src/core/index.ts";

let counter = 0;
const newId = (): string => `id${++counter}`;
const TODAY = "2026-10-24";
const K = "2026-10"; /* periodo usato dai test sulle categorie */
const deps = { newId, today: TODAY };

/** Ledger con saldo 10.000 € e minimo 9.500 € nel periodo 2026-10. */
function baseLedger(): Ledger {
  return savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, 950_000, 15).ledger;
}

function add(ledger: Ledger, date: string, category: string, cents: number): Change<ReturnType<typeof addMovement>["value"]> {
  return addMovement(ledger, { date, description: "", category, method: "Contanti", amountCents: cents }, deps);
}

describe("importi", () => {
  it("interpreta formati italiani validi", () => {
    assert.equal(parseAmount("1.234,56"), 123_456);
    assert.equal(parseAmount("12,5"), 1_250);
    assert.equal(parseAmount("€ 7"), 700);
    assert.equal(parseAmount("-5"), -500);
    assert.equal(parseAmount("0,01"), 1);
  });

  it("rifiuta input pericolosi o ambigui", () => {
    for (const text of ["1e5", "nan", "inf", "abc", "", "12,345", "1,2,3", "9".repeat(20), "--1", "1.234", "0x10"]) {
      assert.throws(() => parseAmount(text), ValidationError, text);
    }
  });

  it("formatta in italiano", () => {
    assert.equal(formatEur(123_450), "1.234,50 €");
    assert.equal(formatEur(-5), "-0,05 €");
    assert.equal(formatEur(0), "0,00 €");
    assert.equal(formatEur(100_000_000), "1.000.000,00 €");
    assert.equal(formatPercentTenths(305), "30,5 %");
    assert.equal(centsToDecimalString(1_250), "12.50");
    assert.equal(centsToDecimalString(-5), "-0.05");
    assert.equal(formatDateIt("2026-10-06"), "06/10/2026");
    assert.equal(plural(1, "versamento", "versamenti"), "1 versamento");
    assert.equal(plural(0, "versamento", "versamenti"), "0 versamenti");
    assert.equal(plural(2, "versamento", "versamenti"), "2 versamenti");
    assert.equal(formatPeriodLabel("2026-10-15", "2026-11-14"), "15 ott – 14 nov 2026");
  });

  it("arrotonda mezzo-lontano-da-zero", () => {
    assert.equal(divRound(5n, 2n), 3n);
    assert.equal(divRound(-5n, 2n), -3n);
    assert.equal(divRound(7n, 3n), 2n);
    assert.equal(divRound(1_000n, 3n), 333n);
    assert.throws(() => divRound(1n, 0n), ValidationError);
  });
});

describe("validazione", () => {
  it("pulisce i testi", () => {
    assert.equal(cleanText("  Ciao\u0000 \u202e mondo\n", "x", 40), "Ciao mondo");
    assert.throws(() => cleanText("   ", "x", 10), ValidationError);
    assert.throws(() => cleanText("a".repeat(11), "x", 10), ValidationError);
    assert.throws(() => cleanText(42, "x", 10), ValidationError);
    assert.equal(cleanText("", "x", 10, true), "");
  });

  it("controlla le date", () => {
    assert.equal(parseIsoDate("2026-10-06"), "2026-10-06");
    for (const bad of ["06/10/2026", "2026-02-31", "1999-01-01", "2101-01-01", "", "2026-1-1"]) {
      assert.throws(() => parseIsoDate(bad), ValidationError, bad);
    }
  });
});

describe("periodi", () => {
  it("assegna le date al periodo giusto", () => {
    assert.equal(keyForDate("2026-01-14", 15), "2025-12");
    assert.equal(keyForDate("2026-01-15", 15), "2026-01");
    assert.deepEqual(periodBounds("2026-01", 15), { start: "2026-01-15", end: "2026-02-14" });
    assert.deepEqual(periodBounds("2026-12", 15), { start: "2026-12-15", end: "2027-01-14" });
    assert.deepEqual(periodBounds("2027-02", 28), { start: "2027-02-28", end: "2027-03-27" });
  });

  it("naviga restando nell'intervallo", () => {
    assert.equal(shiftKey("2026-12", 1), "2027-01");
    assert.equal(shiftKey("2026-01", -1), "2025-12");
    assert.equal(shiftKey("2100-12", 1), "2100-12");
    assert.equal(shiftKey("2000-01", -1), "2000-01");
    assert.equal(currentKey(createDefaultLedger(), "2026-10-14"), "2026-09");
  });
});

describe("calcoli del periodo", () => {
  it("calcola gli indicatori", () => {
    let ledger = baseLedger();
    ledger = add(ledger, "2026-10-16", "Casa", 10_000).ledger;
    ledger = add(ledger, "2026-10-20", "Casa", 5_000).ledger;
    const m = computeMetrics(ledger, "2026-10", TODAY); // 10 giorni trascorsi su 31
    assert.equal(m.budgetCents, 50_000);
    assert.equal(m.spentCents, 15_000);
    assert.equal(m.remainingBudgetCents, 35_000);
    assert.equal(m.percentTenths, 300);
    assert.equal(m.daysElapsed, 10);
    assert.equal(m.daysRemaining, 21);
    assert.equal(m.dailyAverageCents, 1_500);
    assert.equal(m.forecastBalanceCents, 953_500); // 9.850 − 15 × 21
    assert.equal(m.dailyBudgetLeftCents, 1_667);
    assert.equal(m.topMovement?.amountCents, 10_000);
    assert.equal(m.movementCount, 2);
    assert.equal(m.overBudget, false);
  });

  it("gestisce periodi futuri e conclusi", () => {
    const ledger = add(baseLedger(), "2026-10-16", "Casa", 10_000).ledger;
    const future = computeMetrics(ledger, "2026-12", TODAY);
    assert.equal(future.daysElapsed, 0);
    assert.equal(future.dailyAverageCents, 0);
    assert.equal(future.forecastBalanceCents, future.currentBalanceCents);
    const past = computeMetrics(ledger, "2026-10", "2027-03-01");
    assert.equal(past.daysRemaining, 0);
    assert.equal(past.dailyBudgetLeftCents, null);
  });

  it("riporta il saldo e non ricorre all'infinito", () => {
    const ledger = add(baseLedger(), "2026-10-20", "Casa", 20_000).ledger;
    const spent = spentByKey(ledger);
    assert.equal(startBalance(ledger, "2026-11", spent, TODAY), 980_000);
    assert.equal(startBalance(ledger, "2100-12", spent, TODAY), 980_000);
    // il minimo manuale vale solo per il suo periodo: gli altri sono automatici (saldo − totale budget)
    assert.equal(computeMetrics(ledger, "2026-11", TODAY).minBalanceCents, 980_000 - totalCategoryBudget(ledger, K));
  });

  it("budget non positivo", () => {
    const ledger = savePeriodParams(createDefaultLedger(), "2026-10", 100, 500, 15).ledger;
    assert.equal(computeMetrics(ledger, "2026-10", TODAY).percentTenths, 0);
    const spent = add(ledger, "2026-10-16", "Casa", 1).ledger;
    assert.equal(computeMetrics(spent, "2026-10", TODAY).percentTenths, 1000);
  });
});

describe("modifica di movimenti e fondi", () => {
  const edit = (ledger: Ledger, id: string, patch: Partial<{ date: string; description: string; category: string; method: string; amountCents: number }>) => {
    const old = ledger.movements.find((m) => m.id === id)!;
    return updateMovement(
      ledger,
      id,
      { date: old.date, description: old.description, category: old.category, method: old.method, amountCents: old.amountCents, ...patch },
      deps,
    );
  };

  it("corregge importo, descrizione, categoria e metodo mantenendo l'id", () => {
    const created = add(baseLedger(), "2026-10-16", "Casa", 25_000);
    const id = created.value.movement.id;
    const fixed = edit(created.ledger, id, { amountCents: 2_500, description: "Pizza", category: "Svago", method: "Bancomat" });
    const m = fixed.ledger.movements.find((x) => x.id === id)!;
    assert.deepEqual([m.amountCents, m.description, m.category, m.method], [2_500, "Pizza", "Svago", "Bancomat"]);
    assert.equal(fixed.ledger.movements.length, 1);
    assert.equal(computeMetrics(fixed.ledger, "2026-10", TODAY).spentCents, 2_500);
  });

  it("spostando la data in un altro periodo ricalcola i saldi riportati", () => {
    const created = add(baseLedger(), "2026-10-16", "Casa", 10_000);
    const id = created.value.movement.id;
    assert.equal(startBalance(created.ledger, "2026-11", spentByKey(created.ledger), TODAY), 990_000);
    const moved = edit(created.ledger, id, { date: "2026-11-20" });
    assert.equal(moved.value.periodKey, "2026-11");
    assert.equal(computeMetrics(moved.ledger, "2026-10", TODAY).spentCents, 0);
    assert.equal(computeMetrics(moved.ledger, "2026-11", TODAY).spentCents, 10_000);
    assert.equal(startBalance(moved.ledger, "2026-11", spentByKey(moved.ledger), TODAY), 1_000_000);
  });

  it("segnala il superamento solo se è la modifica a provocarlo", () => {
    let ledger = baseLedger(); // budget 500 €, Casa 100 €
    const created = add(ledger, "2026-10-16", "Casa", 5_000);
    ledger = created.ledger;
    const fixed = edit(ledger, created.value.movement.id, { amountCents: 12_000 });
    assert.equal(fixed.value.categoryAlert?.spentCents, 12_000);
    assert.equal(fixed.value.periodOverrunCents, null);
    const again = edit(fixed.ledger, created.value.movement.id, { amountCents: 13_000 });
    assert.equal(again.value.categoryAlert, null); // già oltre prima della modifica
    const big = edit(fixed.ledger, created.value.movement.id, { category: "Alimentari", amountCents: 60_000 });
    assert.equal(big.value.periodOverrunCents, 10_000);
  });

  it("riducendo l'importo non produce avvisi", () => {
    const created = add(baseLedger(), "2026-10-16", "Casa", 12_000);
    const fixed = edit(created.ledger, created.value.movement.id, { amountCents: 1_000 });
    assert.equal(fixed.value.categoryAlert, null);
    assert.equal(fixed.value.periodOverrunCents, null);
  });

  it("accetta una categoria/metodo ormai eliminati solo se restano invariati", () => {
    const created = add(baseLedger(), "2026-10-16", "Casa", 1_000);
    const id = created.value.movement.id;
    const withoutCasa = deleteCategory(created.ledger, K, "Casa").ledger;
    const ok = edit(withoutCasa, id, { amountCents: 2_000 });
    assert.equal(ok.ledger.movements[0]?.category, "Casa");
    assert.throws(() => edit(withoutCasa, id, { category: "Inventata" }), ValidationError);
    const noMethod = { ...created.ledger, methods: ["Bonifico"] };
    assert.equal(edit(noMethod, id, { amountCents: 5 }).ledger.movements[0]?.method, "Contanti");
    assert.throws(() => edit(noMethod, id, { method: "Assegno" }), ValidationError);
  });

  it("rifiuta dati non validi e id inesistenti; non modifica lo stato precedente", () => {
    const created = add(baseLedger(), "2026-10-16", "Casa", 1_000);
    const id = created.value.movement.id;
    const before = serializeLedger(created.ledger);
    for (const patch of [{ amountCents: 0 }, { amountCents: 1.5 }, { amountCents: 10_000_000_001 }, { date: "2026-02-31" }, { description: "x".repeat(121) }]) {
      assert.throws(() => edit(created.ledger, id, patch), ValidationError, JSON.stringify(patch));
    }
    assert.throws(() => updateMovement(created.ledger, "nope", { date: "2026-10-16", description: "", category: "Casa", method: "Contanti", amountCents: 1 }, deps), ValidationError);
    assert.equal(serializeLedger(created.ledger), before);
  });

  it("corregge un fondo e ne ricalcola il periodo", () => {
    const base = savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, null, 15).ledger;
    const fund = addFund(base, { date: "2026-10-20", description: "Bonus", amountCents: 300_00 }, deps);
    const fixed = updateFund(fund.ledger, fund.value.fund.id, { date: "2026-11-20", description: "Bonus novembre", amountCents: 150_00 });
    assert.equal(fixed.value.periodKey, "2026-11");
    assert.equal(computeMetrics(fixed.ledger, "2026-10", TODAY).fundsCents, 0);
    assert.equal(computeMetrics(fixed.ledger, "2026-11", TODAY).fundsCents, 15_000);
    assert.equal(fixed.ledger.funds.length, 1);
    assert.throws(() => updateFund(fund.ledger, "nope", { date: "2026-10-20", description: "", amountCents: 1 }), ValidationError);
    assert.throws(() => updateFund(fund.ledger, fund.value.fund.id, { date: "2026-10-20", description: "", amountCents: 0 }), ValidationError);
  });
});

describe("modifica di categorie e metodi", () => {
  it("rinomina una categoria e aggiorna i movimenti già registrati, mantenendo l'ordine", () => {
    let ledger = baseLedger();
    ledger = add(ledger, "2026-10-16", "Casa", 1_000).ledger;
    ledger = add(ledger, "2026-10-17", "Svago", 500).ledger;
    const position = categoriesFor(ledger, K).findIndex((c) => c.name === "Casa");
    const renamed = updateCategory(ledger, K, "Casa", "Abitazione", 15_000).ledger;
    assert.equal(categoriesFor(renamed, K)[position]?.name, "Abitazione");
    assert.equal(categoriesFor(renamed, K)[position]?.budgetCents, 15_000);
    assert.ok(!categoriesFor(renamed, K).some((c) => c.name === "Casa"));
    assert.deepEqual(renamed.movements.map((m) => m.category), ["Abitazione", "Svago"]);
    assert.equal(categoryTotals(renamed, "2026-10").get("Abitazione"), 1_000);
  });

  it("cambia solo il budget senza toccare i movimenti", () => {
    const ledger = add(baseLedger(), "2026-10-16", "Casa", 1_000).ledger;
    const changed = updateCategory(ledger, K, "Casa", "Casa", 99_900);
    assert.equal(categoriesFor(changed.ledger, K).find((c) => c.name === "Casa")?.budgetCents, 99_900);
    assert.deepEqual(changed.ledger.movements, ledger.movements);
  });

  it("rifiuta duplicati, nomi vuoti, budget non validi e categorie inesistenti", () => {
    const ledger = baseLedger();
    assert.throws(() => updateCategory(ledger, K, "Casa", "Svago", 100), ValidationError);
    assert.throws(() => updateCategory(ledger, K, "Casa", "   ", 100), ValidationError);
    assert.throws(() => updateCategory(ledger, K, "Casa", "Casa", -1), ValidationError);
    assert.throws(() => updateCategory(ledger, K, "Casa", "Casa", 1.5), ValidationError);
    assert.throws(() => updateCategory(ledger, K, "Nessuna", "X", 100), ValidationError);
  });

  it("rinomina un metodo e aggiorna i movimenti; rifiuta duplicati", () => {
    let ledger = baseLedger();
    ledger = add(ledger, "2026-10-16", "Casa", 1_000).ledger; // metodo «Contanti»
    const renamed = updateMethod(ledger, "Contanti", "Cash").ledger;
    assert.ok(renamed.methods.includes("Cash") && !renamed.methods.includes("Contanti"));
    assert.equal(renamed.movements[0]?.method, "Cash");
    assert.equal(renamed.methods.indexOf("Cash"), ledger.methods.indexOf("Contanti"));
    assert.throws(() => updateMethod(ledger, "Contanti", "Bonifico"), ValidationError);
    assert.throws(() => updateMethod(ledger, "Inesistente", "X"), ValidationError);
    assert.throws(() => updateMethod(ledger, "Contanti", ""), ValidationError);
  });

  it("dopo la rinomina si può aggiungere un movimento con il nuovo nome ma non con il vecchio", () => {
    const renamed = updateCategory(baseLedger(), K, "Casa", "Abitazione", 10_000).ledger;
    assert.doesNotThrow(() => add(renamed, "2026-10-16", "Abitazione", 100));
    assert.throws(() => add(renamed, "2026-10-16", "Casa", 100), ValidationError);
  });
});

describe("categorie e budget per periodo", () => {
  const P = "2026-09"; // periodo precedente
  const L = "2026-11"; // periodo successivo
  const names = (l: Ledger, key: string) => categoriesFor(l, key).map((c) => c.name);
  const budgetOf = (l: Ledger, key: string, name: string) => categoriesFor(l, key).find((c) => c.name === name)?.budgetCents;
  /** Due periodi con movimenti: settembre (P) e ottobre (K), entrambi in «Casa». */
  const twoPeriods = (): Ledger => {
    let l = savePeriodParams(createDefaultLedger(), P, 1_000_000, null, 15).ledger;
    l = add(l, "2026-09-20", "Casa", 10_000).ledger;
    l = add(l, "2026-10-20", "Casa", 7_000).ledger;
    return l;
  };

  it("un periodo non configurato eredita l'elenco base, poi quello del periodo configurato precedente", () => {
    const base = createDefaultLedger();
    assert.deepEqual(categoriesFor(base, K), base.categories);
    assert.deepEqual(categorySource(base, K), { own: false, from: null });
    const edited = upsertCategory(base, K, "Viaggi", 5_000).ledger;
    assert.deepEqual(categorySource(edited, K), { own: true, from: K });
    assert.ok(names(edited, L).includes("Viaggi")); // il periodo dopo eredita da K
    assert.deepEqual(categorySource(edited, L), { own: false, from: K });
    assert.ok(!names(edited, P).includes("Viaggi")); // il periodo prima NON cambia
    assert.deepEqual(categorySource(edited, P), { own: false, from: null });
  });

  it("modificare un periodo non altera i periodi precedenti: dati, budget, indicatori", () => {
    const ledger = twoPeriods();
    const beforeMetrics = computeMetrics(ledger, P, TODAY);
    const beforeOverview = categoryOverview(ledger, P);
    const beforeCategories = categoriesFor(ledger, P);
    let l = ledger;
    l = updateCategory(l, K, "Casa", "Abitazione", 99_900).ledger;
    l = deleteCategory(l, K, "Svago").ledger;
    l = upsertCategory(l, K, "Viaggi", 12_345).ledger;
    l = sortCategories(l, K).ledger;
    l = reorderCategories(l, K, [...names(l, K)].reverse()).ledger;
    assert.deepEqual(computeMetrics(l, P, TODAY), beforeMetrics);
    assert.deepEqual(categoryOverview(l, P), beforeOverview);
    assert.deepEqual(categoriesFor(l, P), beforeCategories);
    assert.deepEqual(l.movements.filter((m) => m.date < "2026-09-30").map((m) => m.category), ["Casa"]); // il movimento di settembre resta «Casa»
  });

  it("eliminare una categoria in un periodo non toglie nulla agli altri", () => {
    const ledger = deleteCategory(twoPeriods(), K, "Casa").ledger;
    assert.ok(!names(ledger, K).includes("Casa"));
    assert.equal(budgetOf(ledger, P, "Casa"), 10_000); // settembre conserva categoria e budget
    assert.equal(categoryTotals(ledger, P).get("Casa"), 10_000);
    const orphan = categoryOverview(ledger, K).find((r) => r.name === "Casa");
    assert.deepEqual([orphan?.budgetCents, orphan?.spentCents], [null, 7_000]); // in K resta il movimento, «senza budget»
    assert.throws(() => add(ledger, "2026-10-21", "Casa", 100), ValidationError); // non più in K
    assert.doesNotThrow(() => add(ledger, "2026-09-21", "Casa", 100)); // ancora valida in P
  });

  it("rinominare in un periodo cambia solo movimenti e fondi di quel periodo", () => {
    let l = twoPeriods();
    l = addFund(l, { date: "2026-09-25", description: "", amountCents: 500, category: "Casa" }, deps).ledger;
    l = addFund(l, { date: "2026-10-25", description: "", amountCents: 700, category: "Casa" }, deps).ledger;
    l = updateCategory(l, K, "Casa", "Abitazione", 10_000).ledger;
    const byDate = (d: string) => l.movements.find((m) => m.date === d)!.category;
    assert.equal(byDate("2026-10-20"), "Abitazione");
    assert.equal(byDate("2026-09-20"), "Casa"); // settembre intatto
    assert.deepEqual(l.funds.map((f) => [f.date, f.category]), [["2026-09-25", "Casa"], ["2026-10-25", "Abitazione"]]);
    assert.ok(names(l, P).includes("Casa") && !names(l, P).includes("Abitazione"));
  });

  it("budget totale e minimo automatico sono per periodo", () => {
    let l = savePeriodParams(createDefaultLedger(), K, 1_000_000, null, 15).ledger;
    const minBefore = computeMetrics(l, P, TODAY).minBalanceCents;
    l = upsertCategory(l, K, "Casa", 20_000).ledger; // 100 € → 200 €
    assert.equal(totalCategoryBudget(l, K), 56_000 + 10_000);
    assert.equal(totalCategoryBudget(l, P), 56_000);
    assert.equal(totalCategoryBudget(l, L), 66_000); // eredita da K
    assert.equal(computeMetrics(l, K, TODAY).budgetCents, 66_000);
    assert.equal(computeMetrics(l, P, TODAY).minBalanceCents, minBefore); // il passato non si sposta
  });

  it("un nuovo periodo parte da una copia modificabile e resta indipendente", () => {
    let l = upsertCategory(createDefaultLedger(), K, "Viaggi", 5_000).ledger;
    assert.deepEqual(categoriesFor(l, L), categoriesFor(l, K)); // copia di partenza
    const kBefore = categoriesFor(l, K);
    l = upsertCategory(l, L, "Regali", 3_000).ledger; // modifica nel periodo nuovo
    assert.ok(names(l, L).includes("Regali") && names(l, L).includes("Viaggi"));
    assert.deepEqual(categoriesFor(l, K), kBefore); // K non cambia
    assert.ok(names(l, "2026-12").includes("Regali")); // il successivo eredita da L
    assert.deepEqual(categorySource(l, "2026-12"), { own: false, from: L });
  });

  it("copia alla modifica: la categoria del periodo precedente non viene aggiornata «a cascata» dopo la copia", () => {
    const edited = deleteCategory(createDefaultLedger(), K, "Svago").ledger; // K configurato senza «Svago»
    const l2 = upsertCategory(edited, L, "Viaggi", 100).ledger; // L copia K e aggiunge «Viaggi»
    const l3 = upsertCategory(l2, K, "Regali", 100).ledger; // poi K cambia ancora
    assert.ok(!names(l3, L).includes("Regali")); // L, già copiato, non segue più K
    assert.ok(!names(l3, L).includes("Svago"));
  });

  it("un periodo che riceve movimenti o fondi si «congela»", () => {
    let l = deleteCategory(createDefaultLedger(), P, "Svago").ledger; // P configurato
    assert.ok(!names(l, K).includes("Svago")); // K non configurato: eredita da P (live)
    l = add(l, "2026-10-20", "Casa", 1_000).ledger; // K riceve un movimento → copia di P
    assert.deepEqual(categorySource(l, K), { own: true, from: K });
    l = upsertCategory(l, P, "Regali", 100).ledger; // P cambia dopo
    assert.ok(!names(l, K).includes("Regali")); // K non lo vede
    let f = deleteCategory(createDefaultLedger(), P, "Salute").ledger;
    f = addFund(f, { date: "2026-10-20", description: "", amountCents: 100 }, deps).ledger;
    assert.equal(categorySource(f, K).own, true);
  });

  it("senza dati un periodo successivo segue il periodo configurato precedente (ereditarietà viva)", () => {
    let l = deleteCategory(createDefaultLedger(), P, "Svago").ledger;
    assert.ok(!names(l, L).includes("Svago"));
    l = upsertCategory(l, P, "Svago", 6_000).ledger;
    assert.ok(names(l, L).includes("Svago")); // L non è stato modificato né ha dati: segue
  });

  it("le categorie dei movimenti e dei fondi si validano sull'elenco del loro periodo", () => {
    let l = upsertCategory(createDefaultLedger(), K, "Viaggi", 5_000).ledger; // «Viaggi» esiste da K in poi
    assert.doesNotThrow(() => add(l, "2026-10-20", "Viaggi", 100));
    assert.throws(() => add(l, "2026-09-20", "Viaggi", 100), ValidationError); // non in settembre
    assert.doesNotThrow(() => addFund(l, { date: "2026-10-20", description: "", amountCents: 100, category: "Viaggi" }, deps));
    assert.throws(() => addFund(l, { date: "2026-09-20", description: "", amountCents: 100, category: "Viaggi" }, deps), ValidationError);
    // spostando un movimento di data, la nuova data usa il proprio elenco
    const inSeptember = add(l, "2026-09-20", "Casa", 100);
    const id = inSeptember.value.movement.id;
    const move = (date: string, category: string) =>
      updateMovement(inSeptember.ledger, id, { date, description: "", category, method: "Contanti", amountCents: 100 }, deps);
    assert.doesNotThrow(() => move("2026-10-20", "Viaggi")); // spostato in ottobre: «Viaggi» esiste lì
    assert.throws(() => move("2026-09-21", "Viaggi"), ValidationError); // restando in settembre: non esiste
    assert.doesNotThrow(() => move("2026-10-20", "Casa")); // categoria invariata: sempre accettata
  });

  it("gli avvisi di superamento usano il budget del periodo", () => {
    let l = savePeriodParams(createDefaultLedger(), P, 1_000_000, null, 15).ledger;
    l = upsertCategory(l, K, "Casa", 50_000).ledger; // Casa: 100 € in P, 500 € in K
    assert.equal(add(l, "2026-09-20", "Casa", 20_000).value.categoryAlert?.budgetCents, 10_000); // 200 € > 100 € in P
    assert.equal(add(l, "2026-10-20", "Casa", 20_000).value.categoryAlert, null); // 200 € < 500 € in K
  });

  it("l'ordine delle categorie è per periodo", () => {
    let l = twoPeriods();
    const pOrder = names(l, P);
    l = reorderCategories(l, K, [...names(l, K)].reverse()).ledger;
    assert.deepEqual(names(l, P), pOrder);
    assert.deepEqual(names(l, K), [...pOrder].reverse());
  });

  it("round-trip del file con categorie per periodo, ordine incluso", () => {
    let l = twoPeriods();
    l = upsertCategory(l, K, "Zeta", 100).ledger;
    l = reorderCategories(l, K, ["Zeta", ...names(l, K).filter((n) => n !== "Zeta")]).ledger;
    const text = serializeLedger(l);
    assert.ok(text.includes('"categorie_mensili"'));
    const back = parseBackup(text, newId);
    assert.deepEqual(back, l);
    assert.equal(names(back, K)[0], "Zeta");
  });

  it("un file senza «categorie_mensili» resta valido (solo elenco base)", () => {
    const old = ledgerFromJson({ categorie: { Casa: "100.00" }, metodi: ["Contanti"] }, newId);
    assert.deepEqual(old.periodCategories, {});
    assert.deepEqual(categoriesFor(old, K), [{ name: "Casa", budgetCents: 10_000 }]);
    assert.ok(!serializeLedger(createDefaultLedger()).includes("categorie_mensili"));
  });

  it("nel file i fondi con una categoria assente nel LORO periodo diventano «senza categoria»", () => {
    const ledger = ledgerFromJson(
      {
        categorie: { Casa: "100.00" },
        categorie_mensili: { "2026-10": [{ nome: "Casa", budget: "100.00" }, { nome: "Viaggi", budget: "50.00" }] },
        fondi: [
          { data: "2026-09-20", importo: "1.00", categoria: "Viaggi" }, // settembre: «Viaggi» non esiste
          { data: "2026-10-20", importo: "1.00", categoria: "Viaggi" }, // ottobre: esiste
        ],
      },
      newId,
    );
    assert.deepEqual(ledger.funds.map((f) => f.category), [null, "Viaggi"]);
  });

  it("rifiuta categorie per periodo ostili", () => {
    const row = { nome: "Casa", budget: "1.00" };
    const bad: unknown[] = [
      { categorie_mensili: [] },
      { categorie_mensili: "x" },
      { categorie_mensili: { "../etc": [row] } },
      { categorie_mensili: { "2026-13": [row] } },
      { categorie_mensili: { "1999-01": [row] } },
      { categorie_mensili: { "2026-10": "x" } },
      { categorie_mensili: { "2026-10": [{ ...row, budget: "-1" }] } },
      { categorie_mensili: { "2026-10": [{ ...row, budget: "1e9" }] } },
      { categorie_mensili: { "2026-10": [{ ...row, nome: "" }] } },
      { categorie_mensili: { "2026-10": [{ ...row, nome: 42 }] } },
      { categorie_mensili: { "2026-10": [null] } },
      { categorie_mensili: { "2026-10": Array.from({ length: 201 }, (_, i) => ({ nome: "C" + i, budget: "1.00" })) } },
    ];
    for (const value of bad) assert.throws(() => ledgerFromJson(value, newId), AppError, JSON.stringify(value).slice(0, 80));
    const dup = ledgerFromJson({ categorie_mensili: { "2026-10": [row, { nome: "Casa", budget: "2.00" }] } }, newId);
    assert.deepEqual(categoriesFor(dup, K), [{ name: "Casa", budgetCents: 200 }]); // duplicati: vale l'ultimo
  });

  it("non modifica mai lo stato precedente (immutabilità)", () => {
    const l = twoPeriods();
    const before = serializeLedger(l);
    updateCategory(l, K, "Casa", "X", 1);
    deleteCategory(l, K, "Casa");
    upsertCategory(l, L, "Nuova", 1);
    sortCategories(l, K);
    assert.equal(serializeLedger(l), before);
  });

  it("rifiuta un periodo non valido", () => {
    for (const key of ["2026-13", "../x", "", "1999-12"]) {
      assert.throws(() => upsertCategory(createDefaultLedger(), key, "X", 1), ValidationError, key);
    }
  });
});

describe("fondi con categoria", () => {
  const withFund = (ledger: Ledger, cents: number, category?: string | null, date = "2026-10-20") =>
    addFund(ledger, { date, description: "Rimborso", amountCents: cents, category }, deps);

  it("«Nessuna categoria» (assente, null o vuota) è un normale versamento", () => {
    for (const category of [undefined, null, ""]) {
      const result = withFund(baseLedger(), 5_000, category);
      assert.equal(result.value.fund.category, null);
    }
  });

  it("scala il fondo dalla spesa NETTA della categoria", () => {
    let ledger = baseLedger();
    ledger = add(ledger, "2026-10-16", "Svago", 6_000).ledger;
    const plain = withFund(ledger, 2_500).ledger;
    const tagged = withFund(ledger, 2_500, "Svago").ledger;
    assert.equal(categoryTotals(plain, "2026-10").get("Svago"), 6_000);
    assert.equal(categoryTotals(tagged, "2026-10").get("Svago"), 3_500);
    assert.equal(categoryFunds(tagged, "2026-10").get("Svago"), 2_500);
  });

  describe("effetto sul budget residuo e sui totali del periodo", () => {
    const autoLedger = (): Ledger => savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, null, 15).ledger; // minimo automatico, budget 560 €
    const manualLedger = (): Ledger => savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, 950_000, 15).ledger; // minimo 9.500 €, budget 500 €
    const spend = (l: Ledger) => add(l, "2026-10-16", "Svago", 6_000).ledger;
    const metrics = (l: Ledger) => computeMetrics(l, "2026-10", TODAY);
    const identity = (l: Ledger) => {
      const m = metrics(l);
      assert.equal(m.remainingBudgetCents, m.currentBalanceCents - m.minBalanceCents, "budget residuo = saldo attuale − minimo");
    };

    it("con minimo automatico: un rimborso aumenta il budget residuo e NON alza il minimo", () => {
      const before = metrics(spend(autoLedger()));
      const after = metrics(withFund(spend(autoLedger()), 2_500, "Svago").ledger);
      assert.equal(before.remainingBudgetCents, 50_000);
      assert.equal(after.remainingBudgetCents, 52_500); // +25 €
      assert.equal(after.spentCents, 3_500); // spesa netta: 60 − 25
      assert.equal(after.minBalanceCents, before.minBalanceCents); // il minimo non sale
      assert.equal(after.budgetCents, before.budgetCents);
      assert.equal(after.currentBalanceCents, before.currentBalanceCents + 2_500); // il saldo sale dell'importo
      assert.equal(after.percentTenths, 63); // 35 € su 560 € = 6,25 % → 6,3
      assert.equal(after.fundsCents, 2_500);
      assert.equal(after.categorizedFundsCents, 2_500);
      assert.equal(after.openingBalanceCents, 1_000_000); // i fondi con categoria non entrano nel saldo di partenza
    });

    it("con minimo automatico: un fondo SENZA categoria lascia invariato il budget residuo (sale il minimo)", () => {
      const before = metrics(spend(autoLedger()));
      const after = metrics(withFund(spend(autoLedger()), 2_500).ledger);
      assert.equal(after.remainingBudgetCents, before.remainingBudgetCents);
      assert.equal(after.minBalanceCents, before.minBalanceCents + 2_500);
      assert.equal(after.spentCents, before.spentCents);
      assert.equal(after.categorizedFundsCents, 0);
    });

    it("con minimo manuale: sia i fondi con categoria sia quelli senza aumentano il budget residuo", () => {
      const before = metrics(spend(manualLedger()));
      const tagged = metrics(withFund(spend(manualLedger()), 2_500, "Svago").ledger);
      const plain = metrics(withFund(spend(manualLedger()), 2_500).ledger);
      assert.equal(before.remainingBudgetCents, 44_000);
      assert.equal(tagged.remainingBudgetCents, 46_500);
      assert.equal(plain.remainingBudgetCents, 46_500);
      assert.equal(tagged.budgetCents, 50_000); // con categoria: è la spesa a scendere
      assert.equal(plain.budgetCents, 52_500); // senza categoria: sale il budget spendibile
    });

    it("budget residuo = saldo attuale − minimo, in ogni combinazione", () => {
      for (const make of [autoLedger, manualLedger]) {
        identity(spend(make()));
        identity(withFund(spend(make()), 2_500, "Svago").ledger);
        identity(withFund(spend(make()), 2_500).ledger);
        identity(withFund(withFund(spend(make()), 1_000, "Casa").ledger, 700).ledger);
        identity(withFund(make(), 10_000, "Salute").ledger); // rimborso senza spese
      }
    });

    it("il rimborso si riporta nel periodo successivo come un fondo senza categoria", () => {
      const tagged = withFund(spend(autoLedger()), 2_500, "Svago").ledger;
      const plain = withFund(spend(autoLedger()), 2_500).ledger;
      const next = (l: Ledger) => startBalance(l, "2026-11", spentByKey(l), TODAY);
      assert.equal(next(tagged), 996_500); // 10.000 − (60 − 25)
      assert.equal(next(plain), 996_500); // 10.000 + 25 − 60
    });

    it("rimborso maggiore della spesa: spesa netta negativa, % mai sotto 0, budget residuo oltre il budget", () => {
      const m = metrics(withFund(autoLedger(), 10_000, "Salute").ledger); // nessuna spesa, rimborso 100 €
      assert.equal(m.spentCents, -10_000);
      assert.equal(m.percentTenths, 0);
      assert.equal(m.remainingBudgetCents, 66_000); // 560 € + 100 €
      assert.equal(m.overBudget, false);
    });

    it("«Spese di oggi» resta lorda e i totali dei movimenti non cambiano", () => {
      const ledger = withFund(add(autoLedger(), "2026-10-24", "Svago", 6_000).ledger, 2_500, "Svago", "2026-10-24").ledger;
      const m = metrics(ledger);
      assert.equal(m.todaySpentCents, 6_000);
      assert.equal(m.movementCount, 1);
      assert.equal(m.topMovement?.amountCents, 6_000);
    });

    it("l'avviso di superamento del periodo usa la spesa netta", () => {
      let ledger = autoLedger(); // budget 560 €
      ledger = add(ledger, "2026-10-16", "Alimentari", 58_000).ledger; // 580 €: già oltre
      ledger = withFund(ledger, 5_000, "Alimentari").ledger; // netto 530 €: rientra
      const out = add(ledger, "2026-10-18", "Casa", 4_000); // netto 570 €: supera di 10 €
      assert.equal(out.value.periodOverrunCents, 1_000);
    });
  });

  it("la riepilogo mostra spesa netta e fondi; una categoria con soli fondi compare e può essere negativa", () => {
    let ledger = baseLedger();
    ledger = add(ledger, "2026-10-16", "Casa", 4_000).ledger;
    ledger = withFund(ledger, 1_000, "Casa").ledger;
    ledger = withFund(ledger, 3_000, "Salute").ledger; // nessuna spesa in Salute
    const rows = categoryOverview(ledger, "2026-10");
    const casa = rows.find((r) => r.name === "Casa")!;
    const salute = rows.find((r) => r.name === "Salute")!;
    assert.deepEqual([casa.spentCents, casa.fundsCents], [3_000, 1_000]);
    assert.deepEqual([salute.spentCents, salute.fundsCents], [-3_000, 3_000]);
    const top = pickTopCategories(rows, 5).shown.map((r) => r.name);
    assert.deepEqual(top, ["Casa", "Salute"]);
  });

  it("i fondi valgono solo nel proprio periodo", () => {
    const ledger = withFund(add(baseLedger(), "2026-10-16", "Casa", 4_000).ledger, 1_000, "Casa", "2026-11-20").ledger;
    assert.equal(categoryTotals(ledger, "2026-10").get("Casa"), 4_000);
    assert.equal(categoryTotals(ledger, "2026-11").get("Casa"), -1_000);
  });

  it("gli avvisi di categoria usano la spesa netta", () => {
    let ledger = add(baseLedger(), "2026-10-16", "Casa", 12_000).ledger; // oltre i 100 €
    ledger = withFund(ledger, 5_000, "Casa").ledger; // netto 70 €
    const out = add(ledger, "2026-10-18", "Casa", 4_000); // netto 110 €: ora supera
    assert.equal(out.value.categoryAlert?.spentCents, 11_000);
  });

  it("rifiuta una categoria inesistente", () => {
    assert.throws(() => withFund(baseLedger(), 100, "Inventata"), ValidationError);
  });

  it("si può cambiare o togliere la categoria di un fondo esistente", () => {
    const created = withFund(baseLedger(), 2_000, "Casa");
    const id = created.value.fund.id;
    const moved = updateFund(created.ledger, id, { date: "2026-10-20", description: "Rimborso", amountCents: 2_000, category: "Svago" });
    assert.equal(moved.ledger.funds[0]?.category, "Svago");
    const cleared = updateFund(moved.ledger, id, { date: "2026-10-20", description: "Rimborso", amountCents: 2_000, category: null });
    assert.equal(cleared.ledger.funds[0]?.category, null);
    assert.throws(() => updateFund(created.ledger, id, { date: "2026-10-20", description: "", amountCents: 1, category: "Inventata" }), ValidationError);
  });

  it("rinominando una categoria il fondo la segue; eliminandola torna «senza categoria»", () => {
    const ledger = withFund(baseLedger(), 2_000, "Casa").ledger;
    const renamed = updateCategory(ledger, K, "Casa", "Abitazione", 10_000).ledger;
    assert.equal(renamed.funds[0]?.category, "Abitazione");
    const deleted = deleteCategory(renamed, K, "Abitazione").ledger;
    assert.equal(deleted.funds[0]?.category, null);
    assert.equal(deleted.funds.length, 1);
  });

  it("round-trip del file; i file senza «categoria» restano validi", () => {
    const ledger = withFund(withFund(baseLedger(), 2_000, "Casa").ledger, 500).ledger;
    const text = serializeLedger(ledger);
    assert.ok(text.includes('"categoria": "Casa"'));
    assert.deepEqual(parseBackup(text, newId), ledger);
    const old = ledgerFromJson({ fondi: [{ data: "2026-10-16", importo: "1.00" }] }, newId);
    assert.equal(old.funds[0]?.category, null);
  });

  it("nel file, una categoria inesistente diventa «senza categoria»; un tipo errato è rifiutato", () => {
    const row = { data: "2026-10-16", importo: "1.00" };
    const ledger = ledgerFromJson({ categorie: { Casa: "10.00" }, fondi: [{ ...row, categoria: "Fantasma" }, { ...row, categoria: "Casa" }] }, newId);
    assert.deepEqual(ledger.funds.map((f) => f.category), [null, "Casa"]);
    assert.throws(() => ledgerFromJson({ fondi: [{ ...row, categoria: 42 }] }, newId), ValidationError);
  });
});

describe("riepilogo per categoria", () => {
  it("elenca tutte le categorie nell'ordine dell'utente più quelle senza budget con movimenti", () => {
    let ledger = baseLedger();
    ledger = add(ledger, "2026-10-16", "Casa", 1_000).ledger;
    ledger = add(ledger, "2026-10-17", "Altro", 300).ledger;
    ledger = deleteCategory(ledger, K, "Altro").ledger; // «Altro» resta sui movimenti ma senza budget
    const rows = categoryOverview(ledger, "2026-10");
    assert.deepEqual(rows.slice(0, categoriesFor(ledger, K).length).map((r) => r.name), categoriesFor(ledger, K).map((c) => c.name));
    assert.equal(rows.find((r) => r.name === "Casa")?.spentCents, 1_000);
    assert.equal(rows.find((r) => r.name === "Trasporti")?.spentCents, 0);
    const orphan = rows.at(-1);
    assert.deepEqual([orphan?.name, orphan?.budgetCents, orphan?.spentCents], ["Altro", null, 300]);
  });

  it("la vista sintetica mostra solo le categorie con spesa, dalla più alta, entro il limite", () => {
    let ledger = baseLedger();
    for (const [cat, cents] of [["Casa", 500], ["Svago", 900], ["Salute", 100], ["Trasporti", 700], ["Alimentari", 300], ["Altro", 200]] as const) {
      ledger = add(ledger, "2026-10-16", cat, cents).ledger;
    }
    const rows = categoryOverview(ledger, "2026-10");
    const top = pickTopCategories(rows, 3);
    assert.deepEqual(top.shown.map((r) => r.name), ["Svago", "Trasporti", "Casa"]);
    assert.equal(top.hiddenCount, rows.length - 3);
    assert.equal(pickTopCategories(rows, 20).shown.length, 6); // mai le categorie a zero
  });

  it("senza spese la vista sintetica è vuota ma le categorie restano disponibili", () => {
    const rows = categoryOverview(baseLedger(), "2026-10");
    const top = pickTopCategories(rows, 5);
    assert.equal(top.shown.length, 0);
    assert.equal(top.hiddenCount, rows.length);
  });

  it("non modifica l'elenco ricevuto", () => {
    const rows = categoryOverview(add(baseLedger(), "2026-10-16", "Svago", 100).ledger, "2026-10");
    const names = rows.map((r) => r.name);
    pickTopCategories(rows, 2);
    assert.deepEqual(rows.map((r) => r.name), names);
  });
});

describe("spese di oggi", () => {
  it("somma solo le uscite con la data di oggi", () => {
    let ledger = baseLedger();
    ledger = add(ledger, "2026-10-24", "Casa", 1_000).ledger;
    ledger = add(ledger, "2026-10-24", "Svago", 250).ledger;
    ledger = add(ledger, "2026-10-23", "Casa", 9_999).ledger; // ieri: non conta
    ledger = addFund(ledger, { date: "2026-10-24", description: "", amountCents: 50_000 }, deps).ledger; // i fondi non sono spese
    const m = computeMetrics(ledger, "2026-10", TODAY);
    assert.equal(m.todayInPeriod, true);
    assert.equal(m.todaySpentCents, 1_250);
    assert.equal(m.todayMovementCount, 2);
  });

  it("nessuna spesa oggi: zero", () => {
    const ledger = add(baseLedger(), "2026-10-20", "Casa", 1_000).ledger;
    const m = computeMetrics(ledger, "2026-10", TODAY);
    assert.equal(m.todayInPeriod, true);
    assert.equal(m.todaySpentCents, 0);
    assert.equal(m.todayMovementCount, 0);
  });

  it("se oggi non è nel periodo visualizzato non si applica", () => {
    const ledger = add(baseLedger(), "2026-10-24", "Casa", 1_000).ledger;
    for (const key of ["2026-09", "2026-11"]) {
      const m = computeMetrics(ledger, key, TODAY);
      assert.equal(m.todayInPeriod, false);
      assert.equal(m.todaySpentCents, 0);
    }
  });

  it("il giorno dello stipendio e il giorno prima cadono in periodi diversi", () => {
    const ledger = add(baseLedger(), "2026-10-15", "Casa", 700).ledger;
    assert.equal(computeMetrics(ledger, "2026-10", "2026-10-15").todaySpentCents, 700);
    assert.equal(computeMetrics(ledger, "2026-10", "2026-10-14").todayInPeriod, false);
    assert.equal(computeMetrics(ledger, "2026-09", "2026-10-14").todaySpentCents, 0);
  });
});

describe("saldo minimo automatico", () => {
  const TOTAL = 56_000; // somma dei budget predefiniti: 560,00 €

  it("di default è saldo iniziale − totale budget", () => {
    const ledger = savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, null, 15).ledger;
    assert.equal(totalCategoryBudget(ledger, K), TOTAL);
    const m = computeMetrics(ledger, "2026-10", TODAY);
    assert.equal(m.minBalanceIsAuto, true);
    assert.equal(m.minBalanceCents, 1_000_000 - TOTAL);
    assert.equal(m.budgetCents, TOTAL);
    assert.equal(m.autoMinBalanceCents, m.minBalanceCents);
  });

  it("segue le modifiche ai budget delle categorie", () => {
    let ledger = savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, null, 15).ledger;
    ledger = upsertCategory(ledger, K, "Casa", 20_000).ledger; // +100 €
    const m = computeMetrics(ledger, "2026-10", TODAY);
    assert.equal(m.budgetCents, TOTAL + 10_000);
    assert.equal(m.minBalanceCents, 1_000_000 - TOTAL - 10_000);
  });

  it("il valore manuale vale solo per il proprio periodo e si può ripristinare", () => {
    let ledger = savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, 950_000, 15).ledger;
    let m = computeMetrics(ledger, "2026-10", TODAY);
    assert.equal(m.minBalanceIsAuto, false);
    assert.equal(m.minBalanceCents, 950_000);
    assert.equal(m.autoMinBalanceCents, 1_000_000 - TOTAL);
    assert.equal(computeMetrics(ledger, "2026-11", TODAY).minBalanceIsAuto, true);
    ledger = savePeriodParams(ledger, "2026-10", 1_000_000, null, 15).ledger;
    m = computeMetrics(ledger, "2026-10", TODAY);
    assert.equal(m.minBalanceIsAuto, true);
    assert.equal(ledger.overrides["2026-10"]?.minBalanceCents, undefined);
  });

  it("consente un minimo negativo quando i budget superano il saldo", () => {
    const ledger = savePeriodParams(createDefaultLedger(), "2026-10", 10_000, null, 15).ledger;
    assert.equal(computeMetrics(ledger, "2026-10", TODAY).minBalanceCents, 10_000 - TOTAL);
  });

  it("gli avvisi usano il budget automatico", () => {
    const ledger = savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, null, 15).ledger;
    const out = add(ledger, "2026-10-16", "Alimentari", 60_000); // 600 € su 560 €
    assert.equal(out.value.periodOverrunCents, 4_000);
  });

  it("round-trip: automatico resta automatico, manuale resta manuale", () => {
    const auto = savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, null, 15).ledger;
    assert.equal(parseBackup(serializeLedger(auto), newId).overrides["2026-10"]?.minBalanceCents, undefined);
    const manual = savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, 900_000, 15).ledger;
    assert.equal(parseBackup(serializeLedger(manual), newId).overrides["2026-10"]?.minBalanceCents, 900_000);
  });

  it("rifiuta importi non validi", () => {
    assert.throws(() => savePeriodParams(createDefaultLedger(), "2026-10", 1.5, null, 15), ValidationError);
    assert.throws(() => savePeriodParams(createDefaultLedger(), "2026-10", 0, 1e12, 15), ValidationError);
  });
});

describe("fondi", () => {
  const TOTAL = 56_000;
  const fund = (ledger: Ledger, date: string, cents: number) => addFund(ledger, { date, description: "Versamento", amountCents: cents }, deps);

  it("aumentano saldo attuale e minimo automatico; il budget non cambia", () => {
    const base = savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, null, 15).ledger;
    const ledger = fund(base, "2026-10-20", 30_000).ledger;
    const m = computeMetrics(ledger, "2026-10", TODAY);
    assert.equal(m.startBalanceCents, 1_000_000);
    assert.equal(m.fundsCents, 30_000);
    assert.equal(m.fundCount, 1);
    assert.equal(m.openingBalanceCents, 1_030_000);
    assert.equal(m.currentBalanceCents, 1_030_000);
    assert.equal(m.minBalanceCents, 1_030_000 - TOTAL); // il minimo sale dello stesso importo
    assert.equal(m.budgetCents, TOTAL); // budget invariato
  });

  it("con il minimo manuale aumentano il budget spendibile", () => {
    const base = savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, 950_000, 15).ledger;
    const m = computeMetrics(fund(base, "2026-10-20", 30_000).ledger, "2026-10", TODAY);
    assert.equal(m.minBalanceCents, 950_000);
    assert.equal(m.budgetCents, 80_000); // 10.300 − 9.500
    assert.equal(m.remainingBudgetCents, 80_000);
  });

  it("le spese si sottraggono al saldo comprensivo dei fondi e la previsione ne tiene conto", () => {
    let ledger = savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, 950_000, 15).ledger;
    ledger = fund(ledger, "2026-10-16", 20_000).ledger;
    ledger = add(ledger, "2026-10-20", "Casa", 10_000).ledger;
    const m = computeMetrics(ledger, "2026-10", TODAY); // 10 giorni su 31
    assert.equal(m.currentBalanceCents, 1_010_000);
    assert.equal(m.forecastBalanceCents, 1_010_000 - 1_000 * 21); // media 10 €/giorno × 21
  });

  it("vengono riportati nel periodo successivo", () => {
    let ledger = savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, null, 15).ledger;
    ledger = fund(ledger, "2026-10-20", 30_000).ledger;
    ledger = add(ledger, "2026-10-21", "Casa", 5_000).ledger;
    assert.equal(startBalance(ledger, "2026-11", spentByKey(ledger), TODAY), 1_025_000);
    assert.equal(computeMetrics(ledger, "2026-11", TODAY).fundsCents, 0);
  });

  it("un fondo di un periodo futuro senza altri dati non rompe i calcoli", () => {
    const ledger = fund(createDefaultLedger(), "2027-03-20", 10_000).ledger;
    assert.equal(computeMetrics(ledger, "2027-03", TODAY).fundsCents, 10_000);
    assert.equal(computeMetrics(ledger, "2026-10", TODAY).fundsCents, 0);
  });

  it("gli avvisi di superamento usano il saldo con i fondi", () => {
    let ledger = savePeriodParams(createDefaultLedger(), "2026-10", 1_000_000, 950_000, 15).ledger;
    ledger = fund(ledger, "2026-10-16", 20_000).ledger; // budget 700 €
    const out = add(ledger, "2026-10-17", "Alimentari", 71_000);
    assert.equal(out.value.periodOverrunCents, 1_000);
  });

  it("eliminazione e ordinamento", () => {
    let ledger = fund(createDefaultLedger(), "2026-10-16", 100).ledger;
    ledger = fund(ledger, "2026-10-20", 200).ledger;
    const ids = fundsForKey(ledger, "2026-10").map((f) => f.amountCents);
    assert.deepEqual(ids, [200, 100]); // dal più recente
    const first = ledger.funds[0]!;
    const result = deleteFunds(ledger, [first.id, "inesistente"]);
    assert.equal(result.value, 1);
    assert.equal(result.ledger.funds.length, 1);
  });

  it("rifiuta dati non validi", () => {
    const ledger = createDefaultLedger();
    for (const cents of [0, -5, 1.5, 10_000_000_001]) {
      assert.throws(() => fund(ledger, "2026-10-16", cents), ValidationError, String(cents));
    }
    assert.throws(() => fund(ledger, "2026-02-31", 100), ValidationError);
    assert.throws(() => addFund(ledger, { date: "2026-10-16", description: "x".repeat(121), amountCents: 100 }, deps), ValidationError);
  });

  it("non modifica lo stato precedente", () => {
    const ledger = createDefaultLedger();
    const before = serializeLedger(ledger);
    fund(ledger, "2026-10-16", 100);
    assert.equal(serializeLedger(ledger), before);
  });

  it("round-trip e compatibilità con file senza «fondi»", () => {
    const ledger = fund(createDefaultLedger(), "2026-10-16", 1_234).ledger;
    assert.deepEqual(parseBackup(serializeLedger(ledger), newId), ledger);
    const legacy = ledgerFromJson({ categorie: { Casa: "100.00" }, metodi: ["Contanti"] }, newId);
    assert.deepEqual(legacy.funds, []);
  });

  it("rifiuta fondi ostili nel file", () => {
    const row = { data: "2026-10-16", importo: "1.00" };
    const bad: unknown[] = [
      { fondi: "x" },
      { fondi: [{ ...row, importo: "NaN" }] },
      { fondi: [{ ...row, importo: 0 }] },
      { fondi: [{ ...row, importo: -3 }] },
      { fondi: [{ ...row, data: "9999-01-01" }] },
      { fondi: [{ importo: "1.00" }] },
      { fondi: [null] },
    ];
    for (const value of bad) assert.throws(() => ledgerFromJson(value, newId), AppError, JSON.stringify(value));
    const ok = ledgerFromJson({ fondi: [{ ...row, id: "dup" }, { ...row, id: "dup" }] }, newId);
    assert.equal(new Set(ok.funds.map((f) => f.id)).size, 2);
  });
});

describe("operazioni", () => {
  it("segnala i superamenti solo la prima volta", () => {
    let ledger = baseLedger();
    let out = add(ledger, "2026-10-16", "Casa", 9_000);
    assert.equal(out.value.periodOverrunCents, null);
    assert.equal(out.value.categoryAlert, null);
    ledger = out.ledger;
    out = add(ledger, "2026-10-17", "Casa", 2_000);
    assert.equal(out.value.categoryAlert?.spentCents, 11_000);
    ledger = out.ledger;
    out = add(ledger, "2026-10-18", "Casa", 1_000);
    assert.equal(out.value.categoryAlert, null); // già superata prima
    ledger = out.ledger;
    out = add(ledger, "2026-10-18", "Alimentari", 40_000);
    assert.equal(out.value.periodOverrunCents, 2_000); // 90+20+10+400 = 520 € su 500 €
  });

  it("rifiuta dati non validi", () => {
    const ledger = baseLedger();
    assert.throws(() => add(ledger, "2026-10-16", "Inventata", 100), ValidationError);
    assert.throws(() => add(ledger, "2026-10-16", "Casa", 0), ValidationError);
    assert.throws(() => add(ledger, "2026-10-16", "Casa", 1.5), ValidationError);
    assert.throws(() => add(ledger, "2026-02-31", "Casa", 100), ValidationError);
    assert.throws(
      () => addMovement(ledger, { date: "2026-10-16", description: "", category: "Casa", method: "Assegno", amountCents: 1 }, deps),
      ValidationError,
    );
  });

  it("non modifica mai lo stato precedente (immutabilità)", () => {
    const ledger = baseLedger();
    const before = serializeLedger(ledger);
    add(ledger, "2026-10-16", "Casa", 100);
    upsertCategory(ledger, K, "Nuova", 100);
    assert.equal(serializeLedger(ledger), before);
  });

  it("elimina movimenti", () => {
    const first = add(baseLedger(), "2026-10-16", "Casa", 100);
    const result = deleteMovements(first.ledger, [first.value.movement.id, "inesistente"]);
    assert.equal(result.value, 1);
    assert.equal(result.ledger.movements.length, 0);
  });

  it("gestisce categorie e metodi", () => {
    let ledger = upsertCategory(createDefaultLedger(), K, "  Viaggi ", 12_345).ledger;
    assert.equal(categoriesFor(ledger, K).at(-1)?.name, "Viaggi");
    ledger = upsertCategory(ledger, K, "Viaggi", 500).ledger;
    assert.equal(categoriesFor(ledger, K).filter((c) => c.name === "Viaggi").length, 1);
    assert.equal(categoriesFor(ledger, K).at(-1)?.budgetCents, 500);
    assert.throws(() => upsertCategory(ledger, K, "X", -1), ValidationError);
    assert.throws(() => deleteCategory(ledger, K, "Nessuna"), ValidationError);
    assert.throws(() => reorderCategories(ledger, K, ["Casa"]), ValidationError);
    ledger = sortCategories(ledger, K).ledger;
    assert.deepEqual(categoriesFor(ledger, K).map((c) => c.name), [...categoriesFor(ledger, K).map((c) => c.name)].sort((a, b) => a.localeCompare(b, "it", { sensitivity: "base" })));
    assert.throws(() => addMethod(ledger, "Contanti"), ValidationError);
    assert.ok(addMethod(ledger, "Satispay").ledger.methods.includes("Satispay"));
  });

  it("giorno stipendio valido", () => {
    for (const bad of [0, 29, "x", "", 1.5]) {
      assert.throws(() => savePeriodParams(createDefaultLedger(), "2026-10", 0, 0, bad), ValidationError);
    }
    assert.throws(() => savePeriodParams(createDefaultLedger(), "../x", 0, 0, 15), ValidationError);
  });
});

describe("serializzazione", () => {
  it("round-trip identico", () => {
    let ledger = baseLedger();
    ledger = add(ledger, "2026-10-16", "Casa", 1_234).ledger;
    const restored = parseBackup(serializeLedger(ledger), newId);
    assert.deepEqual(restored, ledger);
  });

  it("legge il file dell'app desktop (importi numerici o stringa)", () => {
    const legacy = {
      giorno_inizio: 15,
      categorie: { Casa: 100, Svago: "20.50" },
      metodi: ["Contanti"],
      mesi: { "2026-10": { saldo_iniziale: 7026.5 } },
      movimenti: [{ id: "abc", data: "2026-10-06", descrizione: "x", categoria: "Casa", metodo: "Contanti", importo: 13.3 }],
    };
    const ledger = ledgerFromJson(legacy, newId);
    assert.equal(ledger.movements[0]?.amountCents, 1_330);
    assert.equal(ledger.overrides["2026-10"]?.startBalanceCents, 702_650);
    assert.equal(ledger.categories[1]?.budgetCents, 2_050);
  });

  it("rigenera id mancanti o duplicati", () => {
    const row = { data: "2026-10-06", categoria: "A", metodo: "B", importo: "1.00" };
    const ledger = ledgerFromJson({ movimenti: [{ ...row, id: "dup" }, { ...row, id: "dup" }, row] }, newId);
    assert.equal(new Set(ledger.movements.map((m) => m.id)).size, 3);
  });

  it("rifiuta valori ostili", () => {
    const row = { data: "2026-10-06", categoria: "A", metodo: "B", importo: "1.00" };
    const bad: unknown[] = [
      [],
      "testo",
      null,
      { movimenti: [{ ...row, importo: "NaN" }] },
      { movimenti: [{ ...row, importo: -1 }] },
      { movimenti: [{ ...row, importo: true }] },
      { movimenti: [{ ...row, data: "9999-10-06" }] },
      { movimenti: [{ ...row, categoria: "" }] },
      { movimenti: "x" },
      { categorie: { A: "1e999" } },
      { categorie: { A: -1 } },
      { mesi: { "../etc": {} } },
      { mesi: { __proto__x: {} } },
      { giorno_inizio: 31 },
    ];
    for (const value of bad) {
      assert.throws(() => ledgerFromJson(value, newId), AppError, JSON.stringify(value));
    }
    assert.throws(() => parseBackup("{non json", newId), ValidationError);
    assert.throws(() => parseBackup(" ".repeat(20_000_001), newId), ValidationError);
  });

  it("ignora __proto__ e non inquina i prototipi", () => {
    const payload = '{"categorie":{"__proto__":"5.00","Casa":"1.00"},"mesi":{},"__proto__":{"polluted":true}}';
    const ledger = parseBackup(payload, newId);
    assert.equal(({} as Record<string, unknown>)["polluted"], undefined);
    assert.equal(ledger.categories.find((c) => c.name === "__proto__")?.budgetCents, 500);
    const exported = serializeLedger(ledger);
    assert.ok(exported.includes('"__proto__": "5.00"'));
    assert.deepEqual(parseBackup(exported, newId).categories, ledger.categories);
  });
});
