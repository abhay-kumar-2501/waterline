declare module "virtual:tailwind";
declare module "@fontsource-variable/*";

interface Window {
  /** Where the site is published, a new version reloads the page for everyone who has it open. This carries their choices over. */
  claude?: {
    hot?: {
      data?: unknown;
      snapshot?: (save: () => unknown) => void;
      ready?: (show: (saved: unknown) => void) => void;
    };
  };
}
