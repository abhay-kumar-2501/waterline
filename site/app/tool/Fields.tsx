import type { ReactNode } from "react";
import { FILING } from "../choices.ts";
import type { Return } from "../engine/tax.ts";
import { capital, dollars } from "../format.ts";
import { Choice } from "../ui/Choice.tsx";
import { Num } from "../ui/Num.tsx";
import type { Client } from "./client.ts";

/** Names on the left and what can be changed on the right, one line each. */
export const Fields = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mt-9 first:mt-0">
    <h2 className="text-heading font-[620] flared">{title}</h2>
    <dl className="mt-2 border-t border-ink text-small">{children}</dl>
  </section>
);
export const Field = ({ name, children }: { name: ReactNode; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-6 border-b border-line py-2.5">
    <dt>{name}</dt>
    <dd className="shrink-0 text-right tabular-nums">{children}</dd>
  </div>
);

interface MoneyProps {
  name: string;
  value: number;
  onChange: (value: number) => void;
  max: number;
  min?: number;
  step?: number;
}
export const Money = ({ name, value, onChange, max, min = 0, step = 1_000_00 }: MoneyProps) => (
  <Field name={name}>
    <Num label={name} value={value} onChange={onChange} min={min} max={Math.max(max, value)} step={step} bigStep={step * 10} unit={100} format={dollars} />
  </Field>
);

const FILERS = FILING.map((f) => ({ ...f, name: capital(f.name.replace(/^as an? /, "")) }));
export const Filing = ({ year, setYear }: { year: Return; setYear: (part: Partial<Return>) => void }) => (
  <Field name="Files as">
    <Choice label="Filing status" value={year.status} onChange={(status) => setYear({ status })} options={FILERS} />
  </Field>
);

/** A year's income and what was sold in it so far: everything the federal tax needs. */
export function TaxYear({ client, year, setYear, title }: { client: Client; year: Return; setYear: (part: Partial<Return>) => void; title: string }) {
  const low = year.dividends ? year.qualified / year.dividends : client.year.dividends ? client.year.qualified / client.year.dividends : 1;
  return (
    <Fields title={title}>
      <Filing year={year} setYear={setYear} />
      <Money name="Wages and pensions" value={year.wages} onChange={(wages) => setYear({ wages })} max={900_000_00} />
      <Money name="Interest" value={year.interest} onChange={(interest) => setYear({ interest })} max={200_000_00} step={100_00} />
      <Money name="Dividends" value={year.dividends} onChange={(dividends) => setYear({ dividends, qualified: Math.round(dividends * low) })} max={200_000_00} step={100_00} />
      <Money name="Of those, taxed like profit" value={year.qualified} onChange={(q) => setYear({ qualified: Math.min(q, year.dividends) })} max={year.dividends || 100_00} step={100_00} />
      <Money name="Long-term profit taken so far" value={year.long} onChange={(long) => setYear({ long })} min={-400_000_00} max={400_000_00} />
      <Money name="Short-term profit taken so far" value={year.short} onChange={(short) => setYear({ short })} min={-400_000_00} max={400_000_00} />
      <Money name="Long-term losses from earlier years" value={year.carriedLong} onChange={(carriedLong) => setYear({ carriedLong })} max={400_000_00} />
      <Money name="Short-term losses from earlier years" value={year.carriedShort} onChange={(carriedShort) => setYear({ carriedShort })} max={400_000_00} />
    </Fields>
  );
}
