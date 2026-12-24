/** A square of a chart's color in front of what it stands for, in the middle of a sentence. */
export const Swatch = ({ fill, name }: { fill: string; name: string }) => (
  <span className="whitespace-nowrap">
    <span className="ml-0.5 mr-1.5 inline-block size-3 translate-y-[1px]" style={{ background: fill }} aria-hidden />
    {name}
  </span>
);
