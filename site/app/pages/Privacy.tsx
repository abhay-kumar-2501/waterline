import { useEffect, useMemo, useState } from "react";
import { Neighbors } from "../charts/Neighbors.tsx";
import { AT_REST, SHOWN, Statement } from "../charts/Statement.tsx";
import { ROWS } from "../data/statement.ts";
import { capital, count, inWords, list, plural } from "../format.ts";
import { codeFor, KEY, keyFrom, PHRASE, ROUNDS } from "../privacy/code.ts";
import { findPrivate, type Private } from "../privacy/redact.ts";
import { YourFile } from "../privacy/YourFile.tsx";
import { Figure } from "../ui/Figure.tsx";
import { Fitted } from "../ui/Fitted.tsx";
import { Page, Prose, Say, Section, Split } from "../ui/Page.tsx";

const NOTE =
  "Marcus Bell called from (503) 555-0118. He wants to sell 240 shares of Nike for $8,496.00 from account 5520-1187 and move to Portland, near his daughter Elena. Send the forms to marcus.bell@example.com and charge the fee to 4111 1111 1111 1111. Born March 4, 1961.";

export default function Privacy() {
  const [line, setLine] = useState(AT_REST);
  const [phrase, setPhrase] = useState(PHRASE);
  const key = useKey(phrase);
  return (
    <Page
      id="privacy"
      title={line === AT_REST ? "You still don't know this family's name" : "Now you know their name. Waterline still doesn't"}
      lede={
        <p>
          The other pages show what this family earns, owns and plans, and none of it needed a name. The file their brokerage sends has their
          names, their address and a Social Security number in it. Waterline takes those out inside your browser, before it calculates
          anything.
        </p>
      }
    >
      <Section
        title="What it keeps is a short list"
        text={
          <p>
            Waterline does not go looking for names to remove. It knows the few things that may stay: the symbol of each investment (NKE is
            Nike), the number of shares, what they cost, when they were bought and what they are worth now. Everything else goes, even what
            nobody thought of beforehand, such as the note about Maya's college in the last column.
          </p>
        }
      >
        <div className="mt-9">
          <Figure
            title="The file, before and after"
            note={`Above the magenta line is what Waterline keeps. Below it is the file as it was sent. Drag the line up to look underneath. ${capital(inWords(SHOWN))} of the file's ${ROWS.length} rows are shown.`}
          >
            <Statement at={line} onChange={setLine} secret={key} />
          </Figure>
        </div>
      </Section>

      <Section
        title="Try to get something past it"
        text={
          <p>
            An email or a phone note has no columns to pick from. There, Waterline has to spot what is private: numbers written the way phone
            numbers and payment cards are, and names, which tend to follow words such as "Dear" or "his daughter". Change this note or write
            your own.
          </p>
        }
      >
        <Notes />
      </Section>

      <Section
        title="Every account becomes a code"
        text={
          <p>
            Account numbers go too, but Waterline still has to tell accounts apart, because a purchase in one can block a loss in another. So
            it scrambles each number into a code, with the help of a secret phrase. The same number and phrase always give the same code, so
            next month's file still matches this one.
          </p>
        }
      >
        <Codes phrase={phrase} onPhrase={setPhrase} secret={key} />
      </Section>

      <Section
        title="Now with your own file"
        text={
          <>
            <p>
              Most brokerages have a Download or Export button next to your investments. Choose CSV, a plain table that any spreadsheet can
              open, or take a PDF statement. If you have several accounts, bring all their files together, because what one account buys can
              spoil a loss in another.
            </p>
            <p>
              This page reads them on your own computer and has nowhere to send them, which you can test by switching off your Wi-Fi first. For
              an advisor, that means a client's file never leaves the office.
            </p>
          </>
        }
      >
        <YourFile />
      </Section>
    </Page>
  );
}

function Notes() {
  const [text, setText] = useState(NOTE);
  const found = useMemo(() => findPrivate(text), [text]);
  const kinds = [...new Set(found.map((f) => f.is))].map((is) => plural(found.filter((f) => f.is === is).length, is, MANY[is]));
  const parts: { text: string; is?: Private }[] = [];
  let at = 0;
  for (const f of found) {
    parts.push({ text: text.slice(at, f.start) }, { text: text.slice(f.start, f.end), is: f.is });
    at = f.end;
  }
  parts.push({ text: text.slice(at) });
  return (
    <>
      <Split>
        <label className="block">
          <span className="text-heading font-[620] flared">What you write</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            spellCheck={false}
            className="mt-3 block w-full resize-y [field-sizing:content] rounded-[3px] border-2 border-buoy px-4 py-3 text-body-phone sm:text-body"
          />
        </label>
        <div>
          <span className="text-heading font-[620] flared">What is left</span>
          <p className="mt-3 whitespace-pre-wrap break-words border-y border-line py-3.5 text-body-phone sm:text-body">
            {parts.map((p, i) =>
              p.is ? (
                <span key={i} className="whitespace-nowrap bg-ink px-1.5 py-0.5 text-small text-paper">
                  {p.is}
                </span>
              ) : (
                p.text
              ),
            )}
          </p>
          <p aria-live="polite" className="mt-3 text-small text-slate">
            {kinds.length ? `It took out ${list(kinds)}.` : "It found nothing that looks private."}
          </p>
        </div>
      </Split>
      <Prose beside className="!mt-8">
        <p>
          You can win this one. Write an unusual name in small letters, or "the blue house by the harbor", and it goes straight through. That
          is why a file goes by the short list, and why this is only the second line of defense.
        </p>
      </Prose>
    </>
  );
}
const MANY: Partial<Record<Private, string>> = { "email address": "email addresses", "street address": "street addresses", "date of birth": "dates of birth" };

/** The key that belongs to a phrase. It takes a moment to work out, so it waits until the typing stops. */
function useKey(phrase: string): Uint8Array {
  const [key, setKey] = useState<Uint8Array>(KEY);
  useEffect(() => {
    let current = true;
    const later = setTimeout(async () => {
      const next = phrase === PHRASE ? KEY : await keyFrom(phrase);
      if (current) setKey(next);
    }, 200);
    return () => {
      current = false;
      clearTimeout(later);
    };
  }, [phrase]);
  return key;
}

function Codes({ phrase, onPhrase, secret }: { phrase: string; onPhrase: (phrase: string) => void; secret: Uint8Array }) {
  const [account, setAccount] = useState("4417-8823");
  return (
    <>
      <Split>
        <Say>
          With the phrase <Fitted aria-label="Secret phrase" value={phrase} maxLength={36} onChange={(e) => onPhrase(e.target.value)} />, account{" "}
          <Fitted aria-label="Account number" value={account} maxLength={18} onChange={(e) => setAccount(e.target.value)} /> is known here as{" "}
          <span className="whitespace-nowrap">{codeFor(account, secret)}</span>.
        </Say>
        <Figure title="The accounts next door" note="Their numbers are one digit away, and their codes give nothing of that away. Change the number or the phrase, and all three change.">
          <Neighbors account={account} secret={secret} />
        </Figure>
      </Split>
      <Prose beside className="!mt-8">
        <p>
          Without the phrase, nobody who finds a code can work back to the number. A computer could try every eight-digit number within a
          minute, but it would have to start over for every phrase it guesses, and each guess costs it {count(ROUNDS)} rounds of scrambling. The
          scrambling itself is a public standard, <span className="whitespace-nowrap">HMAC-SHA-256</span>. Only the phrase is secret.
        </p>
      </Prose>
    </>
  );
}
