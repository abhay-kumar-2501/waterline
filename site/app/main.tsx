import "virtual:tailwind";
import "@fontsource-variable/commissioner/full.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { restore, save } from "./choices.ts";

function show(saved: unknown) {
  restore(saved);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

const hot = window.claude?.hot;
hot?.snapshot?.(save);
if (hot?.ready) hot.ready(show);
else show(hot?.data);
