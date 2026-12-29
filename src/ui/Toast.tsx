import { useEffect } from "react";
import { CircleCheck } from "lucide-react";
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
      className="kv-toast-in fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto flex w-fit max-w-[92%] items-center gap-2.5 rounded-[4px] border border-kv-steel border-l-2 border-l-kv-amber bg-kv-graphite px-4 py-2.5 text-sm text-kv-aluminium shadow-[0_18px_38px_-18px_rgb(0_0_0/0.9)]"
    >
      <CircleCheck
        aria-hidden="true"
        strokeWidth={1.75}
        className="size-4 shrink-0 text-kv-amber"
      />
      <span>{toast.message}</span>
    </div>
  );
}
