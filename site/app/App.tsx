import { lazy, Suspense } from "react";
import { usePlace, type Section } from "./router.ts";
import { Home } from "./pages/Home.tsx";
import { Footer } from "./ui/Footer.tsx";
import { Header } from "./ui/Header.tsx";

const PAGES: Record<Section, React.ComponentType> = {
  "tax-losses": lazy(() => import("./pages/TaxLosses.tsx")),
  "idle-cash": lazy(() => import("./pages/IdleCash.tsx")),
  "big-moves": lazy(() => import("./pages/BigMoves.tsx")),
  "inside-the-funds": lazy(() => import("./pages/InsideTheFunds.tsx")),
  privacy: lazy(() => import("./pages/Privacy.tsx")),
  "every-family": lazy(() => import("./pages/EveryFamily.tsx")),
};

export function App() {
  const place = usePlace();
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
