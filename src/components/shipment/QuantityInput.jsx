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

  return (
    <input
      {...props}
      type="number"
      min="1"
      value={draft ?? value}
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
