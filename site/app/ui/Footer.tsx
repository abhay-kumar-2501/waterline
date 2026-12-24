import { frame } from "./Page.tsx";
import { Mark } from "./Header.tsx";

export const Footer = () => (
  <footer className="bg-abyss text-paper">
    <div className={`${frame} flex flex-col gap-x-16 gap-y-5 py-12 text-small md:flex-row md:items-start`}>
      <span className="flex items-center gap-2.5 text-heading font-[680] flared">
        <Mark /> Waterline
      </span>
      <p className="max-w-measure text-shoal">
        The example portfolio and the sample clients are made up. Prices and fund holdings come from filings with the US Securities and Exchange Commission, up to September 30,
        2026, and taxes follow the federal rules for 2026. This is not advice about your own taxes.
      </p>
    </div>
  </footer>
);
