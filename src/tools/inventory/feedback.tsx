import { useRef, useState } from "react";
import { InventoryError } from "./api";

export function useAction(onUnauthorized: () => void) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (caught) {
      if (caught instanceof InventoryError && caught.status === 401) onUnauthorized();
      else setError(caught instanceof Error ? caught.message : "Something went wrong.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { error, notice, setNotice, busy, run };
}

export function Banners({ error, notice }: { error: string; notice: string }) {
  if (error) return <div className="inv-banner error" role="alert">{error}</div>;
  if (notice) return <div className="inv-banner ok" role="status">{notice}</div>;
  return null;
}
