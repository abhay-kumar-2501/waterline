/**
 * Keeps the page still while a finger drags part of a drawing. Browsers ignore the touch-action style on the parts
 * of an SVG, so the touch itself has to be claimed. Used as a ref.
 */
export function holdTouch(part: SVGElement | null) {
  const claim = (e: Event) => e.preventDefault();
  part?.addEventListener("touchstart", claim, { passive: false });
  return () => part?.removeEventListener("touchstart", claim);
}
