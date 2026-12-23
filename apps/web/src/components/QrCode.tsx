// A QR code, drawn as one SVG path: black squares on white, whatever the page's colors are,
// because that is what a phone's camera reads best.

import { useMemo } from 'react';
import { encode } from 'uqr';

/** The blank margin a QR code needs around it, in squares. The standard asks for four. */
const QUIET = 4;

interface QrCodeProps {
  /** What the code says, e.g. a link. */
  text: string;
  /** What it is, for someone who can't see it. */
  label: string;
}

export function QrCode({ text, label }: QrCodeProps) {
  const { size, path } = useMemo(() => {
    const code = encode(text, { ecc: 'M', border: 0 });
    let d = '';
    // `data` is rows of columns: a row is a y, a column is an x.
    code.data.forEach((row, y) => {
      row.forEach((dark, x) => {
        if (dark) d += `M${x} ${y}h1v1h-1z`;
      });
    });
    return { size: code.size, path: d };
  }, [text]);
  const full = size + QUIET * 2;
  return (
    <svg
      className="qr"
      viewBox={`${-QUIET} ${-QUIET} ${full} ${full}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <rect x={-QUIET} y={-QUIET} width={full} height={full} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
