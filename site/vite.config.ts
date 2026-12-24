import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { page } from "./app/page.ts";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Tailwind's entry point, made from the TypeScript config so that the project needs no style sheets. */
function styles(): Plugin {
  const id = at("./app/tailwind.generated.css");
  return {
    name: "waterline:styles",
    enforce: "pre",
    resolveId: (source) => (source === "virtual:tailwind" ? id : undefined),
    load: (source) =>
      source === id ? `@import "tailwindcss" source("${at("./app")}");\n@config "${at("./tailwind.config.ts")}";` : undefined,
  };
}

/** Writes index.html from app/page.ts, so that the project needs no HTML files. */
function html(): Plugin {
  return {
    name: "waterline:html",
    config: (_, { command }) => (command === "build" ? { build: { rollupOptions: { input: at("./app/main.tsx") } } } : {}),
    configureServer(server) {
      return () =>
        server.middlewares.use(async (request, response, next) => {
          if (!request.headers.accept?.includes("text/html")) return next();
          const body = page({ scripts: ["/app/main.tsx"], styles: [] });
          response.setHeader("Content-Type", "text/html").end(await server.transformIndexHtml(request.url ?? "/", body));
        });
    },
    // After every other step, because the style sheet is only added to the bundle at the very end.
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const entry = Object.values(bundle).find((f) => f.type === "chunk" && f.isEntry);
        const css = Object.keys(bundle).filter((name) => name.endsWith(".css"));
        if (!entry || !css.length) return this.error("The page needs a script and a style sheet, and one of them is missing.");
        this.emitFile({ type: "asset", fileName: "index.html", source: page({ scripts: [`./${entry.fileName}`], styles: css.map((c) => `./${c}`) }) });
      },
    },
  };
}

const LICENSES = "licenses.txt";

/** Some hosts do not know that .mjs files are scripts, and browsers refuse to run the PDF reader's worker from them. */
const assetFileNames = ({ names }: { names: readonly string[] }) => `assets/[name]-[hash]${names.some((n) => n.endsWith(".mjs")) ? ".js" : "[extname]"}`;

/** Vite lists the license of every library in the pages, but not of the solver, which runs in a worker of its own. */
function solverLicense(): Plugin {
  return {
    name: "waterline:solver-license",
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const list = bundle[LICENSES];
        if (list?.type !== "asset") return this.error("The list of licenses is missing.");
        const { version, license } = JSON.parse(readFileSync(at("./node_modules/highs/package.json"), "utf8"));
        list.source += `\n## highs - ${version} (${license})\n\n${readFileSync(at("./node_modules/highs/LICENSE"), "utf8").trim()}\n`;
      },
    },
  };
}

export default defineConfig({
  base: "./",
  appType: "custom",
  plugins: [styles(), html(), tailwind(), react(), solverLicense()],
  build: { target: "es2022", cssCodeSplit: false, chunkSizeWarningLimit: 1200, license: { fileName: LICENSES }, rollupOptions: { output: { assetFileNames } } },
  worker: { format: "es" },
});
