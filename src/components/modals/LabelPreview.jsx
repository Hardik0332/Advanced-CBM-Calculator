/** One carton label on screen, from the same shapes the PDF is drawn with. */
import { useMemo } from 'react';
import { layoutLabel } from '../../utils/labels/labelLayout';
import { wrapLine } from '../../utils/export/pdf/unicodeText';

const PT = 0.3528;
const FAMILY = 'Arial, Helvetica, sans-serif';

let ctx = null;
const screenTools = () => {
  ctx ??= document.createElement('canvas').getContext('2d');
  const width = (text, pt, bold) => {
    ctx.font = `${bold ? 'bold ' : ''}100px ${FAMILY}`;
    return (ctx.measureText(text).width / 100) * pt * PT;
  };
  return { width, wrap: (text, max, pt, bold) => wrapLine(text, max, (s) => width(s, pt, bold)) };
};

const LabelPreview = ({ size, data }) => {
  const { shapes, barcodeFits } = useMemo(() => layoutLabel(size, data, screenTools()), [size, data]);
  return (
    <>
    <svg
      viewBox={`0 0 ${size.w} ${size.h}`}
      role="img"
      aria-label={`Label for carton ${data.number} of ${data.of}, ${data.product}`}
      className="block max-w-full max-h-[52vh] mx-auto bg-white text-black rounded shadow-panel"
      style={{ aspectRatio: `${size.w} / ${size.h}` }}
    >
      {shapes.map((s, i) => {
        if (s.type === 'rect') return <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} />;
        if (s.type === 'text') {
          return (
            <text
              key={i} x={s.x} y={s.y} fontSize={s.size * PT} fontWeight={s.bold ? 700 : 400} fontFamily={FAMILY}
              textAnchor={{ left: 'start', center: 'middle', right: 'end' }[s.align]}
            >
              {s.text}
            </text>
          );
        }
        const points = s.points.map((p) => p.join(',')).join(' ');
        return s.width
          ? <polyline key={i} points={points} fill="none" stroke="currentColor" strokeWidth={s.width} />
          : <polygon key={i} points={points} />;
      })}
    </svg>
    {!barcodeFits && (
      <p role="alert" className="mt-3 text-center text-xs text-amber-700 dark:text-amber-400">
        “{data.code}” is too long for a barcode this size, so it is left out. Use larger labels or a shorter code.
      </p>
    )}
    </>
  );
};

export default LabelPreview;
