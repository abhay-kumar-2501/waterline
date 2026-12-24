import { codeFor } from "../privacy/code.ts";

/** The same account number with its last digit one higher or lower. */
function beside(account: string, by: number): string {
  const last = account.search(/\d\D*$/);
  if (last < 0) return `${account}${by > 0 ? 2 : 1}`;
  return `${account.slice(0, last)}${(Number(account[last]) + by + 10) % 10}${account.slice(last + 1)}`;
}

/** Three account numbers in a row with their codes. The numbers are alike, and the codes are not. */
export function Neighbors({ account, secret }: { account: string; secret: Uint8Array }) {
  return (
    <dl>
      {[beside(account, -1), account, beside(account, 1)].map((number, i) => (
        <div key={i} className={`grid items-baseline gap-x-8 border-t border-line py-3 last:border-b sm:grid-cols-[150px_1fr] ${i === 1 ? "text-ink" : "text-slate"}`}>
          <dt className="truncate text-small tabular-nums sm:text-body">{number}</dt>
          <dd className="text-[23px] font-[620] leading-tight tracking-[0.02em] tabular-nums flared sm:text-title">{codeFor(number, secret)}</dd>
        </div>
      ))}
    </dl>
  );
}
