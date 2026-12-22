import { flushSync } from "react-dom";
import { useLayoutEffect, useRef, useState } from "react";

export type ProductLabel = {
  barcode: string;
  part_number: string;
  product_name: string;
  description: string;
  pieces: number;
};

type Props = {
  lookup: (barcode: string) => Promise<ProductLabel>;
  apply: (label: ProductLabel) => void;
  disabled: boolean;
  onPending: (pending: boolean) => void;
};

export function ProductScanner(props: Props) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);
  const current = useRef(props);
  const mounted = useRef(true);
  useLayoutEffect(() => { current.current = props; });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  return <>
    <form className="inv-scan" onSubmit={event => {
      event.preventDefault();
      const input = event.currentTarget.elements.namedItem("productBarcode") as HTMLInputElement;
      const barcode = input.value.trim();
      if (!barcode || props.disabled) return;
      input.value = "";
      input.focus();
      pending.current++;
      props.onPending(true);
      queue.current = queue.current.then(async () => {
        if (!mounted.current) return;
        try {
          const label = await props.lookup(barcode);
          if (!mounted.current) return;
          flushSync(() => current.current.apply(label));
          setMessage(`${label.product_name} · ${label.description} · ${label.part_number} · +${label.pieces} pcs`);
        } catch (cause) {
          if (mounted.current) setError(`${barcode}: ${cause instanceof Error ? cause.message : "Check this barcode."}`);
        } finally {
          if (--pending.current === 0 && mounted.current) props.onPending(false);
        }
      });
    }}>
      <label>Product barcode<input autoFocus name="productBarcode" autoComplete="off" placeholder="Scan bundle or single tire" disabled={props.disabled} required /></label>
      <button className="inv-secondary" disabled={props.disabled} type="submit">Add scan</button>
    </form>
    {message && <p className="inv-muted" role="status">{message}</p>}
    {error && <div role="alert" className="inv-banner error">{error} <button className="inv-link" type="button" onClick={() => setError("")}>Dismiss</button></div>}
  </>;
}
