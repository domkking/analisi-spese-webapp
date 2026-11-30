import { useState, type FormEvent } from "react";

import {
  addMethod,
  categoriesFor,
  categorySource,
  deleteCategory,
  deleteMethod,
  formatEur,
  formatInput,
  formatPeriodLabel,
  parseAmount,
  periodBounds,
  reorderCategories,
  reorderMethods,
  sortCategories,
  sortMethods,
  totalCategoryBudget,
  updateCategory,
  updateMethod,
  upsertCategory,
} from "../core/index.ts";
import { useApp } from "../state/AppContext.tsx";
import { useConfirm } from "./components/Confirm.tsx";
import { Field } from "./components/Field.tsx";
import { SortableList } from "./components/SortableList.tsx";

/** Etichetta leggibile di un periodo («15 ott – 14 nov 2026»). */
function periodLabel(key: string, payDay: number): string {
  const { start, end } = periodBounds(key, payDay);
  return formatPeriodLabel(start, end);
}

/** Categorie e budget del periodo selezionato: ogni periodo ha il proprio elenco, le modifiche non toccano i periodi precedenti. */
export function Categories({ periodKey }: { periodKey: string }) {
  const { ledger, commit } = useApp();
  const confirm = useConfirm();
  const categories = categoriesFor(ledger, periodKey);
  const source = categorySource(ledger, periodKey);
  const [name, setName] = useState("");
  const [budget, setBudget] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [method, setMethod] = useState("");
  const [selectedMethod, setSelectedMethod] = useState<string | null>(null);

  // se l'elemento in modifica non esiste più (es. eliminato da un'altra scheda) si torna a «nuovo»
  const editingCategory = selected !== null && categories.some((c) => c.name === selected) ? selected : null;
  const editingMethod = selectedMethod !== null && ledger.methods.includes(selectedMethod) ? selectedMethod : null;

  function resetCategoryForm(): void {
    setSelected(null);
    setName("");
    setBudget("");
  }

  function resetMethodForm(): void {
    setSelectedMethod(null);
    setMethod("");
  }

  async function saveCategory(event: FormEvent): Promise<void> {
    event.preventDefault();
    const saved = await commit((l) => {
      const cents = parseAmount(budget);
      const change =
        editingCategory !== null ? updateCategory(l, periodKey, editingCategory, name, cents) : upsertCategory(l, periodKey, name, cents);
      return { ...change, value: true };
    });
    if (saved) resetCategoryForm();
  }

  function pickCategory(id: string): void {
    if (editingCategory === id) {
      resetCategoryForm();
      return;
    }
    const found = categories.find((c) => c.name === id);
    if (!found) return;
    setSelected(id);
    setName(found.name);
    setBudget(formatInput(found.budgetCents));
  }

  async function removeCategory(id: string): Promise<void> {
    const ok = await confirm({
      title: `Eliminare la categoria «${id}»?`,
      message: `La categoria viene tolta solo da questo periodo (${periodLabel(periodKey, ledger.payDay)}): i periodi precedenti non cambiano. I movimenti già registrati in questo periodo restano, ma senza budget.`,
      confirmLabel: "Elimina",
      tone: "danger",
    });
    if (!ok) return;
    await commit((l) => deleteCategory(l, periodKey, id));
    if (selected === id) resetCategoryForm();
  }

  async function saveMethod(event: FormEvent): Promise<void> {
    event.preventDefault();
    const saved = await commit((l) => ({
      ...(editingMethod !== null ? updateMethod(l, editingMethod, method) : addMethod(l, method)),
      value: true,
    }));
    if (saved) resetMethodForm();
  }

  function pickMethod(id: string): void {
    if (editingMethod === id) {
      resetMethodForm();
      return;
    }
    setSelectedMethod(id);
    setMethod(id);
  }

  async function removeMethod(id: string): Promise<void> {
    const ok = await confirm({
      title: `Eliminare il metodo «${id}»?`,
      message: "I movimenti già registrati con questo metodo restano.",
      confirmLabel: "Elimina",
      tone: "danger",
    });
    if (!ok) return;
    await commit((l) => deleteMethod(l, id));
    if (selectedMethod === id) resetMethodForm();
  }

  return (
    <section aria-label="Categorie e budget" className="two-col">
      <div className="card">
        <div className="panel-head">
          <div>
            <h2 className="section-title">Categorie e budget</h2>
            <p className="muted">
              {periodLabel(periodKey, ledger.payDay)} · clicca una riga per modificarla · trascina o usa ▲▼ per riordinare
            </p>
          </div>
          <button type="button" className="ghost" onClick={() => void commit((l) => sortCategories(l, periodKey))}>
            Ordina A–Z
          </button>
        </div>
        <SortableList
          label="Categorie"
          emptyText="Nessuna categoria: aggiungine una qui sotto."
          items={categories.map((c) => ({ id: c.name, primary: c.name, secondary: formatEur(c.budgetCents) }))}
          selectedId={editingCategory}
          onReorder={(order) => void commit((l) => reorderCategories(l, periodKey, order))}
          onSelect={pickCategory}
          onDelete={(id) => void removeCategory(id)}
        />
        <div className="summary">
          <span>TOTALE BUDGET</span>
          <strong>{formatEur(totalCategoryBudget(ledger, periodKey))}</strong>
        </div>
        <p className="muted period-source" data-testid="category-source">
          {source.own
            ? "Configurazione di questo periodo: le modifiche non cambiano i periodi precedenti."
            : source.from === null
              ? "Elenco iniziale: le modifiche valgono da questo periodo in poi, i periodi precedenti non cambiano."
              : `Copiate dal periodo ${periodLabel(source.from, ledger.payDay)}: le modifichi qui senza toccare quel periodo.`}
        </p>
        <form className={`inline-form${editingCategory !== null ? " editing-card" : ""}`} onSubmit={(event) => void saveCategory(event)}>
          <h3 className="form-title">{editingCategory !== null ? `Modifica «${editingCategory}»` : "Nuova categoria"}</h3>
          <Field label="Nome categoria" className="grow">
            <input maxLength={40} required placeholder="Es. Alimentazione" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </Field>
          <Field label="Budget (€)" className="narrow">
            <input inputMode="decimal" required placeholder="0,00" value={budget} onChange={(e) => setBudget(e.target.value)} autoComplete="off" />
          </Field>
          <div className="form-actions">
            <button type="submit" className="primary">
              {editingCategory !== null ? "Salva modifiche" : "Salva"}
            </button>
            {editingCategory !== null && (
              <button type="button" className="ghost cancel-edit" onClick={resetCategoryForm}>
                Annulla
              </button>
            )}
          </div>
        </form>
      </div>

      <div className="card">
        <div className="panel-head">
          <div>
            <h2 className="section-title">Metodi di pagamento</h2>
            <p className="muted">Clicca una riga per rinominarla · trascina o usa ▲▼ per riordinare</p>
          </div>
          <button type="button" className="ghost" onClick={() => void commit(sortMethods)}>
            Ordina A–Z
          </button>
        </div>
        <SortableList
          label="Metodi di pagamento"
          emptyText="Nessun metodo: aggiungine uno qui sotto."
          items={ledger.methods.map((m) => ({ id: m, primary: m }))}
          selectedId={editingMethod}
          onReorder={(order) => void commit((l) => reorderMethods(l, order))}
          onSelect={pickMethod}
          onDelete={(id) => void removeMethod(id)}
        />
        <div className="summary">
          <span>METODI ATTIVI</span>
          <strong>{ledger.methods.length}</strong>
        </div>
        <form className={`inline-form${editingMethod !== null ? " editing-card" : ""}`} onSubmit={(event) => void saveMethod(event)}>
          <h3 className="form-title">{editingMethod !== null ? `Rinomina «${editingMethod}»` : "Nuovo metodo"}</h3>
          <Field label="Nome del metodo" className="grow">
            <input maxLength={40} required placeholder="Es. Satispay" value={method} onChange={(e) => setMethod(e.target.value)} autoComplete="off" />
          </Field>
          <div className="form-actions">
            <button type="submit" className="primary">
              {editingMethod !== null ? "Salva modifiche" : "Aggiungi"}
            </button>
            {editingMethod !== null && (
              <button type="button" className="ghost cancel-edit" onClick={resetMethodForm}>
                Annulla
              </button>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}
