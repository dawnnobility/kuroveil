import { useEffect } from "react";
import { TOAST_MS } from "../lib/constants";
import { useVault } from "../store/useVault";

export function Toast() {
  const toast = useVault((state) => state.toast);
  const clearToast = useVault((state) => state.clearToast);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => clearToast(toast.id), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast, clearToast]);

  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="toast"
      className="fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto w-fit max-w-[92%] border border-kv-steel bg-kv-graphite px-4 py-2 text-sm text-kv-aluminium"
    >
      {toast.message}
    </div>
  );
}
