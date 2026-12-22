/**
 * QuantityInput — a carton count that can be cleared and retyped.
 *
 * Bound straight to the stored quantity, the box snapped back the moment it was
 * emptied, so replacing a 2 with a 5 produced 25. What is typed is held here until it
 * is a usable number; leaving the box empty or at 0 restores the stored quantity.
 */
import { useState } from 'react';

const QuantityInput = ({ value, onCommit, ...props }) => {
  const [draft, setDraft] = useState(null);
  const shown = draft ?? value;
  const digits = String(shown).length;

  return (
    <input
      {...props}
      type="number"
      min="1"
      value={shown}
      // The usual width holds four digits; grow for more rather than hide the last ones.
      style={digits > 4 ? { width: `calc(${Math.min(digits, 9)}ch + 0.75rem)` } : undefined}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = parseInt(e.target.value, 10);
        if (n >= 1) onCommit(n);
      }}
      onBlur={() => setDraft(null)}
    />
  );
};

export default QuantityInput;
