/**
 * Operazioni sui dati: funzioni PURE che restituiscono un nuovo Ledger (mai modifiche in place).
 * La persistenza e il rollback in caso di errore sono gestiti da chi le chiama (AppProvider).
 */
import { DEFAULTS, LIMITS } from "./config.ts";
import { ValidationError } from "./errors.ts";
import { categoriesFor, categoryTotals, minBalance, openingBalance, spentByKey } from "./metrics.ts";
import type {
  AddFundInput,
  AddFundOutcome,
  AddMovementInput,
  AddOutcome,
  CategoryAlert,
  Change,
  Deps,
  Fund,
  CategoryBudget,
  Ledger,
  Movement,
} from "./models.ts";
import { keyForDate } from "./periods.ts";
import { cleanText, parseIsoDate, parsePayDay, validatePeriodKey } from "./validation.ts";

export function createDefaultLedger(): Ledger {
  return {
    payDay: DEFAULTS.payDay,
    categories: DEFAULTS.categories.map((c) => ({ ...c })),
    periodCategories: {},
    methods: [...DEFAULTS.methods],
    overrides: {},
    movements: [],
    funds: [],
  };
}

const done = (ledger: Ledger): Change<void> => ({ ledger, value: undefined });

function sameMembers(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, i) => value === right[i]);
}

export const byName = (a: string, b: string): number => a.localeCompare(b, "it", { sensitivity: "base" });

// ------------------------------------------------- categorie per periodo
/**
 * «Copia alla modifica»: se il periodo non ha ancora una propria configurazione, ne crea una come COPIA di quella
 * che ereditava (periodo precedente o elenco base). Da quel momento il periodo è indipendente: le modifiche
 * fatte altrove non lo cambiano più. Non tocca mai gli altri periodi.
 */
function ensurePeriod(ledger: Ledger, key: string): Ledger {
  if (ledger.periodCategories[key] !== undefined) return ledger;
  if (Object.keys(ledger.periodCategories).length >= LIMITS.maxConfiguredPeriods) {
    throw new ValidationError("Raggiunto il numero massimo di periodi configurati.");
  }
  const copy = categoriesFor(ledger, key).map((c) => ({ ...c }));
  return { ...ledger, periodCategories: { ...ledger.periodCategories, [key]: copy } };
}

/** Applica una modifica all'elenco categorie di UN solo periodo (materializzandolo se serve). */
function editCategories(ledger: Ledger, periodKey: string, edit: (list: readonly CategoryBudget[]) => readonly CategoryBudget[]): Ledger {
  const key = validatePeriodKey(periodKey);
  const base = ensurePeriod(ledger, key);
  return { ...base, periodCategories: { ...base.periodCategories, [key]: edit(base.periodCategories[key] ?? []) } };
}

const inPeriod = (ledger: Ledger, key: string, date: string): boolean => keyForDate(date, ledger.payDay) === key;

// ------------------------------------------------------------------ movimenti
interface Alerts {
  periodOverrunCents: number | null;
  categoryAlert: CategoryAlert | null;
}

function periodState(ledger: Ledger, key: string, today: string): { spent: number; budget: number } {
  const spent = spentByKey(ledger);
  return {
    spent: spent.get(key) ?? 0,
    budget: openingBalance(ledger, key, spent, today) - minBalance(ledger, key, spent, today),
  };
}

/** Avvisi «superato proprio con questa modifica»: confronta lo stato prima e dopo. */
function alertsFor(before: Ledger, after: Ledger, movement: Movement, key: string, today: string): Alerts {
  const b = periodState(before, key, today);
  const a = periodState(after, key, today);
  const category = categoriesFor(after, key).find((c) => c.name === movement.category);
  let categoryAlert: CategoryAlert | null = null;
  if (category) {
    const beforeSpent = categoryTotals(before, key).get(category.name) ?? 0;
    const afterSpent = categoryTotals(after, key).get(category.name) ?? 0;
    if (beforeSpent <= category.budgetCents && category.budgetCents < afterSpent) {
      categoryAlert = { category: category.name, spentCents: afterSpent, budgetCents: category.budgetCents };
    }
  }
  return {
    periodOverrunCents: b.spent <= b.budget && a.spent > a.budget ? a.spent - a.budget : null,
    categoryAlert,
  };
}

function checkMovementAmount(amountCents: number): void {
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new ValidationError("L'importo deve essere maggiore di zero.");
  if (amountCents > LIMITS.maxAmountCents) throw new ValidationError("Importo troppo grande.");
}

export function addMovement(ledger: Ledger, input: AddMovementInput, deps: Deps): Change<AddOutcome> {
  const date = parseIsoDate(input.date);
  const description = cleanText(input.description, "Descrizione", LIMITS.maxDescriptionLength, true);
  const key = keyForDate(date, ledger.payDay);
  // la categoria deve esistere NEL PERIODO del movimento (ogni periodo ha il proprio elenco)
  const category = categoriesFor(ledger, key).find((c) => c.name === input.category);
  if (!category) throw new ValidationError("Seleziona una categoria esistente.");
  if (!ledger.methods.includes(input.method)) throw new ValidationError("Seleziona un metodo di pagamento esistente.");
  checkMovementAmount(input.amountCents);
  if (ledger.movements.length >= LIMITS.maxMovements) {
    throw new ValidationError("Raggiunto il numero massimo di movimenti.");
  }

  const movement: Movement = {
    id: deps.newId(),
    date,
    description,
    category: category.name,
    method: input.method,
    amountCents: input.amountCents,
  };
  // il periodo che riceve movimenti diventa «configurato»: lo storico non cambia più se si modificano altri periodi
  const next: Ledger = { ...ensurePeriod(ledger, key), movements: [...ledger.movements, movement] };
  return { ledger: next, value: { movement, periodKey: key, ...alertsFor(ledger, next, movement, key, deps.today) } };
}

/**
 * Corregge un movimento esistente (stesso id). Categoria e metodo devono esistere, oppure restare quelli
 * già registrati sul movimento (utile se nel frattempo sono stati eliminati).
 */
export function updateMovement(ledger: Ledger, id: string, input: AddMovementInput, deps: Deps): Change<AddOutcome> {
  const existing = ledger.movements.find((m) => m.id === id);
  if (!existing) throw new ValidationError("Movimento non trovato.");
  const date = parseIsoDate(input.date);
  const description = cleanText(input.description, "Descrizione", LIMITS.maxDescriptionLength, true);
  const key = keyForDate(date, ledger.payDay);
  if (input.category !== existing.category && !categoriesFor(ledger, key).some((c) => c.name === input.category)) {
    throw new ValidationError("Seleziona una categoria esistente.");
  }
  if (input.method !== existing.method && !ledger.methods.includes(input.method)) {
    throw new ValidationError("Seleziona un metodo di pagamento esistente.");
  }
  checkMovementAmount(input.amountCents);

  const movement: Movement = { id, date, description, category: input.category, method: input.method, amountCents: input.amountCents };
  const next: Ledger = { ...ensurePeriod(ledger, key), movements: ledger.movements.map((m) => (m.id === id ? movement : m)) };
  return { ledger: next, value: { movement, periodKey: key, ...alertsFor(ledger, next, movement, key, deps.today) } };
}

export function deleteMovements(ledger: Ledger, ids: Iterable<string>): Change<number> {
  const wanted = new Set(ids);
  const kept = ledger.movements.filter((m) => !wanted.has(m.id));
  return { ledger: { ...ledger, movements: kept }, value: ledger.movements.length - kept.length };
}

// ---------------------------------------------------------------------- fondi
/** Categoria del fondo: assente/null/«» = nessuna; altrimenti deve esistere nel periodo del fondo (o restare quella già registrata). */
function resolveFundCategory(ledger: Ledger, key: string, value: string | null | undefined, current: string | null): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (value === current || categoriesFor(ledger, key).some((c) => c.name === value)) return value;
  throw new ValidationError("Seleziona una categoria esistente, oppure «Nessuna categoria».");
}

export function addFund(ledger: Ledger, input: AddFundInput, deps: Deps): Change<AddFundOutcome> {
  const date = parseIsoDate(input.date);
  const key = keyForDate(date, ledger.payDay);
  const category = resolveFundCategory(ledger, key, input.category, null);
  const description = cleanText(input.description, "Descrizione", LIMITS.maxDescriptionLength, true);
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    throw new ValidationError("L'importo deve essere maggiore di zero.");
  }
  if (input.amountCents > LIMITS.maxAmountCents) throw new ValidationError("Importo troppo grande.");
  if (ledger.funds.length >= LIMITS.maxFunds) throw new ValidationError("Raggiunto il numero massimo di fondi.");
  const fund: Fund = { id: deps.newId(), date, description, amountCents: input.amountCents, category };
  return {
    ledger: { ...ensurePeriod(ledger, key), funds: [...ledger.funds, fund] },
    value: { fund, periodKey: key },
  };
}

export function updateFund(ledger: Ledger, id: string, input: AddFundInput): Change<AddFundOutcome> {
  const existing = ledger.funds.find((f) => f.id === id);
  if (!existing) throw new ValidationError("Fondo non trovato.");
  const date = parseIsoDate(input.date);
  const key = keyForDate(date, ledger.payDay);
  const category = resolveFundCategory(ledger, key, input.category, existing.category);
  const description = cleanText(input.description, "Descrizione", LIMITS.maxDescriptionLength, true);
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    throw new ValidationError("L'importo deve essere maggiore di zero.");
  }
  if (input.amountCents > LIMITS.maxAmountCents) throw new ValidationError("Importo troppo grande.");
  const fund: Fund = { id, date, description, amountCents: input.amountCents, category };
  return {
    ledger: { ...ensurePeriod(ledger, key), funds: ledger.funds.map((f) => (f.id === id ? fund : f)) },
    value: { fund, periodKey: key },
  };
}

export function deleteFunds(ledger: Ledger, ids: Iterable<string>): Change<number> {
  const wanted = new Set(ids);
  const kept = ledger.funds.filter((f) => !wanted.has(f.id));
  return { ledger: { ...ledger, funds: kept }, value: ledger.funds.length - kept.length };
}

// --------------------------------------------------------- parametri periodo
function checkCents(value: number): number {
  if (!Number.isInteger(value) || Math.abs(value) > LIMITS.maxAmountCents) throw new ValidationError("Importo non valido.");
  return value;
}

/** `minBalanceCents = null` significa «automatico» (saldo iniziale − totale budget). */
export function savePeriodParams(
  ledger: Ledger,
  key: string,
  startBalanceCents: number,
  minBalanceCents: number | null,
  payDay: unknown,
): Change<void> {
  validatePeriodKey(key);
  const day = parsePayDay(payDay);
  const params = {
    startBalanceCents: checkCents(startBalanceCents),
    minBalanceCents: minBalanceCents === null ? undefined : checkCents(minBalanceCents),
  };
  return done({ ...ledger, payDay: day, overrides: { ...ledger.overrides, [key]: params } });
}

// ------------------------------------------------------------------ categorie
// Ogni operazione riguarda UN SOLO periodo (chiave «AAAA-MM»): gli altri periodi, con i loro movimenti e budget, non cambiano.

export function upsertCategory(ledger: Ledger, periodKey: string, name: string, budgetCents: number): Change<void> {
  const clean = cleanText(name, "Categoria", LIMITS.maxNameLength);
  if (!Number.isInteger(budgetCents) || budgetCents < 0) throw new ValidationError("Il budget non può essere negativo.");
  if (budgetCents > LIMITS.maxAmountCents) throw new ValidationError("Importo troppo grande.");
  const key = validatePeriodKey(periodKey);
  const current = categoriesFor(ledger, key);
  const exists = current.some((c) => c.name === clean);
  if (!exists && current.length >= LIMITS.maxCategories) {
    throw new ValidationError("Raggiunto il numero massimo di categorie.");
  }
  const entry = { name: clean, budgetCents };
  return done(editCategories(ledger, key, (list) => (exists ? list.map((c) => (c.name === clean ? entry : c)) : [...list, entry])));
}

/** Modifica nome e/o budget di una categoria del periodo; il nuovo nome viene riportato sui movimenti e fondi DI QUEL PERIODO. */
export function updateCategory(ledger: Ledger, periodKey: string, oldName: string, newName: string, budgetCents: number): Change<void> {
  const key = validatePeriodKey(periodKey);
  if (!categoriesFor(ledger, key).some((c) => c.name === oldName)) throw new ValidationError("Categoria inesistente.");
  const name = cleanText(newName, "Categoria", LIMITS.maxNameLength);
  if (name !== oldName && categoriesFor(ledger, key).some((c) => c.name === name)) {
    throw new ValidationError("Esiste già una categoria con questo nome.");
  }
  if (!Number.isInteger(budgetCents) || budgetCents < 0) throw new ValidationError("Il budget non può essere negativo.");
  if (budgetCents > LIMITS.maxAmountCents) throw new ValidationError("Importo troppo grande.");
  const next = editCategories(ledger, key, (list) => list.map((c) => (c.name === oldName ? { name, budgetCents } : c)));
  if (name === oldName) return done(next);
  return done({
    ...next,
    movements: next.movements.map((m) => (m.category === oldName && inPeriod(next, key, m.date) ? { ...m, category: name } : m)),
    funds: next.funds.map((f) => (f.category === oldName && inPeriod(next, key, f.date) ? { ...f, category: name } : f)),
  });
}

/**
 * Elimina una categoria dal periodo. I movimenti del periodo conservano il nome (storico, «senza budget»);
 * i fondi del periodo assegnati alla categoria tornano «senza categoria». Gli altri periodi non cambiano.
 */
export function deleteCategory(ledger: Ledger, periodKey: string, name: string): Change<void> {
  const key = validatePeriodKey(periodKey);
  if (!categoriesFor(ledger, key).some((c) => c.name === name)) throw new ValidationError("Categoria inesistente.");
  const next = editCategories(ledger, key, (list) => list.filter((c) => c.name !== name));
  return done({
    ...next,
    funds: next.funds.map((f) => (f.category === name && inPeriod(next, key, f.date) ? { ...f, category: null } : f)),
  });
}

export function reorderCategories(ledger: Ledger, periodKey: string, order: readonly string[]): Change<void> {
  const key = validatePeriodKey(periodKey);
  const current = categoriesFor(ledger, key);
  if (!sameMembers(order, current.map((c) => c.name))) {
    throw new ValidationError("Ordine delle categorie non valido.");
  }
  return done(editCategories(ledger, key, (list) => order.map((name) => list.find((c) => c.name === name)!)));
}

export function sortCategories(ledger: Ledger, periodKey: string): Change<void> {
  const key = validatePeriodKey(periodKey);
  return reorderCategories(ledger, key, categoriesFor(ledger, key).map((c) => c.name).sort(byName));
}

// --------------------------------------------------------------------- metodi
export function addMethod(ledger: Ledger, name: string): Change<void> {
  const clean = cleanText(name, "Metodo", LIMITS.maxNameLength);
  if (ledger.methods.includes(clean)) throw new ValidationError("Metodo già presente.");
  if (ledger.methods.length >= LIMITS.maxMethods) throw new ValidationError("Raggiunto il numero massimo di metodi.");
  return done({ ...ledger, methods: [...ledger.methods, clean] });
}

/** Rinomina un metodo di pagamento; il nuovo nome viene riportato anche sui movimenti già registrati. */
export function updateMethod(ledger: Ledger, oldName: string, newName: string): Change<void> {
  if (!ledger.methods.includes(oldName)) throw new ValidationError("Metodo inesistente.");
  const name = cleanText(newName, "Metodo", LIMITS.maxNameLength);
  if (name !== oldName && ledger.methods.includes(name)) throw new ValidationError("Metodo già presente.");
  return done({
    ...ledger,
    methods: ledger.methods.map((m) => (m === oldName ? name : m)),
    movements: name === oldName ? ledger.movements : ledger.movements.map((m) => (m.method === oldName ? { ...m, method: name } : m)),
  });
}

export function deleteMethod(ledger: Ledger, name: string): Change<void> {
  if (!ledger.methods.includes(name)) throw new ValidationError("Metodo inesistente.");
  return done({ ...ledger, methods: ledger.methods.filter((m) => m !== name) });
}

export function reorderMethods(ledger: Ledger, order: readonly string[]): Change<void> {
  if (!sameMembers(order, ledger.methods)) throw new ValidationError("Ordine dei metodi non valido.");
  return done({ ...ledger, methods: [...order] });
}

export function sortMethods(ledger: Ledger): Change<void> {
  return reorderMethods(ledger, [...ledger.methods].sort(byName));
}
