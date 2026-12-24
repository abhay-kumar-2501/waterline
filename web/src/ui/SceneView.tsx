import { useEffect, useRef, useState, type RefObject } from "react";
import type { Book } from "../api";
import { money, plural, tag } from "../format";
import { LEGEND, COLORS } from "../scene/palette";
import type { Show } from "../scene/layout";
import { WaterlineScene, type Hover } from "../scene/WaterlineScene";
import type { Listener } from "./App";

interface Props {
  book: Book | null;
  selected: string | null;
  onSelect(id: string): void;
  priceListener: RefObject<Listener>;
}

export function SceneView({ book, selected, onSelect, priceListener }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<WaterlineScene | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [fps, setFps] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [show, setShow] = useState<Show>("losses");
  const latest = useRef({ book, onSelect });
  latest.current = { book, onSelect };

  useEffect(() => {
    try {
      const s = new WaterlineScene(host.current!, {
        onHover: setHover,
        onPick: (i) => latest.current.onSelect(latest.current.book!.households[i].id),
        onFrames: setFps,
      });
      scene.current = s;
      priceListener.current = (p) => s.setPrices(p);
      return () => {
        priceListener.current = () => undefined;
        s.dispose();
        scene.current = null;
      };
    } catch {
      setFailed(true);
    }
  }, [priceListener]);

  useEffect(() => {
    if (book) scene.current?.setBook(book);
  }, [book]);
  useEffect(() => scene.current?.select(selected), [selected, book]);
  useEffect(() => scene.current?.show(show), [show]);

  const lots = book?.lots.id.length ?? 0;
  return (
    <section className="stage" aria-label="Tax lots above and below cost">
      <div className="stage-head">
        <div>
          <h2>{selected ? `${tag(selected)}: every lot by security` : show === "losses" ? "Lots at a loss, by household" : "Every tax lot, by household"}</h2>
          <p>
            {selected || show === "all" ? "Bars above the water are gains; below are losses." : "Each bar is a lot, hanging as deep as its loss."}
            {" "}Length is dollars on a square-root scale. Newest lots are in front.
          </p>
        </div>
        {!selected && (
          <div className="segmented" role="group" aria-label="Lots to draw">
            {([["losses", "Losses"], ["all", "All lots"]] as const).map(([k, t]) => (
              <button key={k} aria-pressed={show === k} onClick={() => setShow(k)}>{t}</button>
            ))}
          </div>
        )}
      </div>
      <div
        className="canvas" ref={host} role="img"
        aria-label={`${plural(lots, "tax lot")} drawn as bars. The same figures are in the table beside this view.`}
      />
      {failed && <p className="empty">This browser has WebGL turned off, so the 3D view is hidden. The list still works.</p>}
      {!failed && book && !lots && <p className="empty">Import a custodian file to see lots here.</p>}
      {hover && book && <Tip hover={hover} book={book} width={host.current?.clientWidth ?? 0} />}
      <footer>
        <ul className="legend">
          {LEGEND.filter(([k]) => selected || show === "all" || k !== "gain").map(([state, text]) => (
            <li key={state}><i style={{ background: COLORS[state] }} />{text}</li>
          ))}
        </ul>
        <span className="frames">{fps ? `${fps} fps, ` : ""}{plural(lots, "lot")}</span>
        <button className="link" onClick={() => scene.current?.resetView()}>Reset view</button>
      </footer>
    </section>
  );
}

const STATE_TEXT = {
  gain: "", loss: "Ready to harvest", locked: "Wash-sale locked", idle: "Not actionable now",
};

function Tip({ hover: h, book, width }: { hover: Hover; book: Book; width: number }) {
  const left = h.x > width - 230;
  return (
    <div className="tip" style={{ left: h.x + (left ? -14 : 14), top: h.y, transform: `translate(${left ? "-100%" : "0"}, -50%)` }}>
      <strong>{h.gain < 0 ? "Loss" : "Gain"} {money(Math.abs(h.gain))}</strong>
      <span>{h.symbol}, {num0(book.lots.qty[h.lot])} shares</span>
      <span>{h.age === null ? "No purchase date" : held(h.age)}</span>
      {STATE_TEXT[h.state] && <span>{STATE_TEXT[h.state]}</span>}
      <span>{tag(book.households[h.household].id)}</span>
    </div>
  );
}
const num0 = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
const held = (d: number) => (d < 61 ? `Held ${plural(d, "day")}` : d < 730 ? `Held ${Math.floor(d / 30.44)} months` : `Held ${(d / 365.25).toFixed(1)} years`);
