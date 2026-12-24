import { lazy, Suspense } from "react";
import { isTool, usePlace, type Section } from "./router.ts";
import { Home } from "./pages/Home.tsx";
import { Footer } from "./ui/Footer.tsx";
import { Header } from "./ui/Header.tsx";

const PAGES: Record<Section, React.ComponentType> = {
  "tax-losses": lazy(() => import("./pages/TaxLosses.tsx")),
  "idle-cash": lazy(() => import("./pages/IdleCash.tsx")),
  "big-moves": lazy(() => import("./pages/BigMoves.tsx")),
  "inside-the-funds": lazy(() => import("./pages/InsideTheFunds.tsx")),
  privacy: lazy(() => import("./pages/Privacy.tsx")),
};
const Tool = lazy(() => import("./tool/Tool.tsx"));

export function App() {
  const place = usePlace();
  if (isTool(place))
    return (
      <Suspense fallback={null}>
        <Tool place={place} />
        <Footer />
      </Suspense>
    );
  const Current = place === "home" ? Home : PAGES[place];
  return (
    <>
      <Header place={place} />
      <main className="min-h-[80vh] text-pretty">
        <Suspense fallback={null}>
          <Current />
        </Suspense>
      </main>
      <Footer />
    </>
  );
}
