import { useMemo, useState, type FormEvent } from "react";

import {
  categoryOverview,
  computeMetrics,
  formatEur,
  formatInput,
  formatPercentTenths,
  parseAmount,
  pickTopCategories,
  plural,
  savePeriodParams,
  totalCategoryBudget,
  type CategoryRow,
  type PeriodMetrics,
} from "../core/index.ts";
import { useApp } from "../state/AppContext.tsx";
import { usePersistentFlag } from "../state/uiPrefs.ts";
import { Collapsible } from "./components/Collapsible.tsx";
import { Donut } from "./components/Donut.tsx";
import { Field } from "./components/Field.tsx";
import { Kpi, type Tone } from "./components/Kpi.tsx";

interface ParamsFormProps {
  periodKey: string;
  metrics: PeriodMetrics;
  payDay: number;
  totalBudget: number;
}

/** Solo ciò che l'utente ha modificato e non ha ancora salvato; tutto il resto si legge dallo store. */
interface Draft {
  start?: string;
  min?: string;
  day?: string;
  /** «Ripristina automatico» premuto: il minimo torna automatico anche se salvato come manuale. */
  minAuto?: boolean;
}

/**
 * Parametri del periodo. I valori mostrati sono SEMPRE derivati dallo store (saldo, fondi, budget delle categorie,
 * minimo): quando cambiano — nuovi fondi, modifiche alle categorie, altre schede — il modulo si aggiorna subito,
 * senza stati copiati né ricreazioni. Si conserva soltanto la bozza di ciò che l'utente sta digitando.
 */
function ParamsForm({ periodKey, metrics: m, payDay, totalBudget }: ParamsFormProps) {
  const { commit } = useApp();
  const [draft, setDraft] = useState<Draft>({});

  const startText = draft.start ?? formatInput(m.startBalanceCents);
  const dayText = draft.day ?? String(payDay);
  const minManual = draft.min !== undefined || (draft.minAuto !== true && !m.minBalanceIsAuto);
  const freeFunds = m.openingBalanceCents - m.startBalanceCents; // fondi senza categoria del periodo (sempre aggiornati)
  // minimo automatico = saldo (anche quello che stai digitando) + fondi − totale budget del periodo
  let autoMinText: string;
  try {
    autoMinText = formatInput(parseAmount(startText) + freeFunds - totalBudget);
  } catch {
    autoMinText = formatInput(m.autoMinBalanceCents); // saldo digitato non ancora valido
  }
  const minText = minManual ? (draft.min ?? formatInput(m.minBalanceCents)) : autoMinText;
  const dirty = draft.start !== undefined || draft.min !== undefined || draft.day !== undefined || draft.minAuto === true;

  function restoreAuto(): void {
    setDraft((d) => {
      const next: Draft = { minAuto: true };
      if (d.start !== undefined) next.start = d.start;
      if (d.day !== undefined) next.day = d.day;
      return next;
    });
  }

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    const saved = await commit((l) => ({
      ...savePeriodParams(l, periodKey, parseAmount(startText), minManual ? parseAmount(minText) : null, dayText),
      value: true,
    }));
    if (saved) setDraft({});
  }

  return (
    <form className="params" onSubmit={(event) => void save(event)}>
      <Field label="Saldo a inizio periodo (€)">
        <input inputMode="decimal" value={startText} onChange={(e) => setDraft((d) => ({ ...d, start: e.target.value }))} autoComplete="off" />
      </Field>
      <Field
        label={
          <>
            Saldo minimo desiderato (€)
            <span className={`badge${minManual ? " manual" : ""}`}>{minManual ? "Manuale" : "Auto"}</span>
          </>
        }
      >
        <input inputMode="decimal" value={minText} onChange={(e) => setDraft((d) => ({ ...d, min: e.target.value }))} autoComplete="off" />
      </Field>
      {minManual && (
        <button type="button" className="ghost" onClick={restoreAuto}>
          Ripristina automatico
        </button>
      )}
      <Field label="Giorno stipendio" className="narrow">
        <input inputMode="numeric" value={dayText} onChange={(e) => setDraft((d) => ({ ...d, day: e.target.value }))} autoComplete="off" />
      </Field>
      <button type="submit" className="primary">
        Salva
      </button>
      {dirty && (
        <button type="button" className="ghost" onClick={() => setDraft({})}>
          Annulla modifiche
        </button>
      )}
      <p className="muted params-note">
        {minManual
          ? `Minimo impostato a mano. Automatico: ${formatEur(m.autoMinBalanceCents)} (saldo iniziale${freeFunds !== 0 ? " + fondi" : ""} − totale budget ${formatEur(totalBudget)}).`
          : `Minimo automatico: saldo iniziale${freeFunds !== 0 ? ` + fondi (${formatEur(freeFunds)})` : ""} − totale budget (${formatEur(totalBudget)}). Scrivi un valore per impostarlo a mano.`}
      </p>
    </form>
  );
}

/** Quanto resta del budget: il dato principale della home, con barra di avanzamento e budget giornaliero. */
function Hero({ m }: { m: PeriodMetrics }) {
  const tone: Tone = m.overBudget ? "bad" : m.percentTenths >= 800 ? "warn" : "ok";
  const width = Math.min(100, m.percentTenths / 10);
  return (
    <div className="card hero">
      <div className="kpi-title">Budget residuo</div>
      <div className={`hero-value${m.remainingBudgetCents < 0 ? " tone-bad" : ""}`}>{formatEur(m.remainingBudgetCents)}</div>
      <div className="hero-sub">
        su {formatEur(m.budgetCents)} · {formatPercentTenths(m.percentTenths)} utilizzato
      </div>
      <div
        className={`progress tone-${tone}`}
        role="progressbar"
        aria-label="Budget utilizzato"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(width)}
      >
        <div style={{ width: `${width}%` }} />
      </div>
      <div className={`hero-foot${m.dailyBudgetLeftCents !== null && m.dailyBudgetLeftCents < 0 ? " tone-bad" : ""}`}>
        {m.dailyBudgetLeftCents === null
          ? "Periodo concluso"
          : `${formatEur(m.dailyBudgetLeftCents)} al giorno per ${plural(m.daysRemaining, "giorno", "giorni")}`}
      </div>
    </div>
  );
}

/** Spese per categoria: di default solo le principali (dove si è speso), le altre su richiesta. */
function CategoryPanel({ rows }: { rows: readonly CategoryRow[] }) {
  const [showAll, setShowAll] = useState(false);
  const { shown } = pickTopCategories(rows, 5);
  const visible = showAll ? rows : shown;
  return (
    <div className="card dash-categories">
      <h2 className="section-title">{showAll ? "Tutte le categorie" : "Dove stai spendendo"}</h2>
      {visible.length === 0 ? (
        <p className="muted">Nessuna spesa registrata in questo periodo.</p>
      ) : (
        <ul className="cat-rows">
          {visible.map(({ name, budgetCents: budget, spentCents: spent, fundsCents }) => {
            const over = budget !== null && spent > budget;
            const warn = budget !== null && !over && spent * 5 >= budget * 4;
            const tone: Tone = budget === null ? "neutral" : over ? "bad" : warn ? "warn" : "ok";
            const width = budget === null ? 0 : budget > 0 ? Math.max(0, Math.min(100, (spent / budget) * 100)) : spent > 0 ? 100 : 0;
            return (
              <li key={name}>
                <div className="cat-head">
                  <strong>{name}</strong>
                  <span className={`tone-${tone}`}>
                    {budget === null ? `${formatEur(spent)} (senza budget)` : `${formatEur(spent)} / ${formatEur(budget)}`}
                  </span>
                </div>
                <div className={`progress thin tone-${tone}`}>
                  <div style={{ width: `${width}%` }} />
                </div>
                {fundsCents > 0 && <div className="cat-note muted">al netto di {formatEur(fundsCents)} di fondi</div>}
              </li>
            );
          })}
        </ul>
      )}
      {(rows.length > shown.length || showAll) && rows.length > 0 && (
        <button type="button" className="ghost show-all" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Mostra solo le principali" : `Mostra tutte le categorie (${rows.length})`}
        </button>
      )}
    </div>
  );
}

export function Dashboard({ periodKey }: { periodKey: string }) {
  const { ledger, today } = useApp();
  const m = useMemo(() => computeMetrics(ledger, periodKey, today), [ledger, periodKey, today]);
  const overview = useMemo(() => categoryOverview(ledger, periodKey), [ledger, periodKey]);
  const [detailsOpen, setDetailsOpen] = usePersistentFlag("dash.details", false);
  const [chartOpen, setChartOpen] = usePersistentFlag("dash.chart", false);
  const [paramsOpen, setParamsOpen] = usePersistentFlag("dash.params", false);

  const isNew = Object.keys(ledger.overrides).length === 0 && ledger.movements.length === 0 && ledger.funds.length === 0;
  const forecastOk = m.forecastBalanceCents >= m.minBalanceCents;
  const top = m.topMovement;
  const chartItems = overview
    .filter((row) => row.spentCents > 0)
    .sort((a, b) => b.spentCents - a.spentCents)
    .map((row) => ({ label: row.name, value: row.spentCents }));

  function openParams(): void {
    setParamsOpen(true);
    window.setTimeout(() => document.getElementById("section-params")?.scrollIntoView({ block: "start" }), 50);
  }

  return (
    <section aria-label="Dashboard" className="dashboard">
      {m.overBudget ? (
        <div className="banner banner-bad" role="alert">
          ⚠ Budget superato di {formatEur(-m.remainingBudgetCents)}
        </div>
      ) : m.percentTenths >= 800 ? (
        <div className="banner banner-warn">● Attenzione: hai usato il {Math.round(m.percentTenths / 10)}% del budget</div>
      ) : (
        <div className="banner banner-ok">✓ Sei nel budget</div>
      )}
      {m.minBalanceCents < 0 && (
        <div className="banner banner-warn">Attenzione: i budget delle categorie superano il saldo disponibile (il minimo risulta negativo).</div>
      )}
      {isNew && (
        <div className="banner banner-info">
          <span>Per iniziare imposta il saldo a inizio periodo.</span>
          <button type="button" className="primary small" onClick={openParams}>
            Imposta saldo
          </button>
        </div>
      )}

      <div className="dash-grid">
        <div className="dash-main">
          <Hero m={m} />
          <div className="quick-kpis">
            <Kpi
              title="Spese di oggi"
              value={m.todayInPeriod ? formatEur(m.todaySpentCents) : "—"}
              sub={
                !m.todayInPeriod
                  ? "oggi non è in questo periodo"
                  : m.todayMovementCount === 0
                    ? "nessuna spesa oggi"
                    : plural(m.todayMovementCount, "movimento", "movimenti")
              }
            />
            <Kpi title="Saldo attuale" value={formatEur(m.currentBalanceCents)} sub={m.fundsCents > 0 ? "dopo spese e fondi" : "dopo le spese registrate"} />
            <Kpi
              title="Previsto a fine periodo"
              value={formatEur(m.forecastBalanceCents)}
              sub={forecastOk ? "in linea col minimo" : "sotto il minimo!"}
              tone={forecastOk ? "neutral" : "bad"}
            />
          </div>
        </div>
        <CategoryPanel rows={overview} />
      </div>

      <Collapsible id="details" title="Dettagli del periodo" open={detailsOpen} onToggle={setDetailsOpen}>
        <div className="kpis">
          <Kpi title="Saldo minimo desiderato" value={formatEur(m.minBalanceCents)} sub={m.minBalanceIsAuto ? "automatico" : "impostato a mano"} />
          <Kpi title="Budget spendibile" value={formatEur(m.budgetCents)} sub={m.openingBalanceCents !== m.startBalanceCents ? "saldo + fondi − minimo" : "saldo iniziale − minimo"} />
          <Kpi
            title="Fondi aggiunti"
            value={m.fundsCents > 0 ? `+${formatEur(m.fundsCents)}` : formatEur(0)}
            sub={m.categorizedFundsCents > 0 ? `${plural(m.fundCount, "versamento", "versamenti")} · ${formatEur(m.categorizedFundsCents)} su categorie` : plural(m.fundCount, "versamento", "versamenti")}
            tone={m.fundsCents > 0 ? "ok" : "neutral"}
          />
          <Kpi
            title="Spese del periodo"
            value={formatEur(m.spentCents)}
            sub={
              m.categorizedFundsCents > 0
                ? `${plural(m.movementCount, "movimento", "movimenti")} · al netto di ${formatEur(m.categorizedFundsCents)} di fondi`
                : plural(m.movementCount, "movimento", "movimenti")
            }
          />
          <Kpi title="Spesa media giornaliera" value={formatEur(m.dailyAverageCents)} sub="sui giorni trascorsi" />
          <Kpi
            title="Spesa più alta"
            value={top ? formatEur(top.amountCents) : "—"}
            sub={top ? (top.description || top.category).slice(0, 28) : "nessuna spesa"}
          />
        </div>
      </Collapsible>

      <Collapsible id="chart" title="Distribuzione delle spese" open={chartOpen} onToggle={setChartOpen}>
        <Donut items={chartItems} />
        {overview.some((row) => row.fundsCents > 0) && <p className="muted donut-note">Spese al netto dei fondi assegnati alle categorie.</p>}
      </Collapsible>

      <Collapsible
        id="params"
        title="Parametri del periodo"
        summary={`Saldo ${formatEur(m.startBalanceCents)} · Minimo ${formatEur(m.minBalanceCents)}${m.minBalanceIsAuto ? " (auto)" : ""}`}
        open={paramsOpen}
        onToggle={setParamsOpen}
      >
        <ParamsForm
          key={periodKey}
          periodKey={periodKey}
          metrics={m}
          payDay={ledger.payDay}
          totalBudget={totalCategoryBudget(ledger, periodKey)}
        />
      </Collapsible>
    </section>
  );
}
