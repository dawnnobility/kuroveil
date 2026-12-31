import { useCallback, useEffect, useRef, useState } from "react";
import { MotionConfig } from "motion/react";
import { api, isWebPlatform } from "./lib/api";
import { CLIPBOARD_CLEAR_FAILED_EVENT } from "./lib/appClipboard";
import { SESSION_POLL_MS, TOUCH_THROTTLE_MS } from "./lib/constants";
import { getMessages } from "./lib/i18n";
import {
  createVaultTabLock,
  type TabLockHandle,
  type TabLockState,
} from "./lib/tabLock";
import { useMotionReduced, usePrefs } from "./store/usePrefs";
import { useVault } from "./store/useVault";
import { FirstRunScreen } from "./ui/FirstRunScreen";
import { LaunchSplash } from "./ui/LaunchSplash";
import { LockScreen } from "./ui/LockScreen";
import { TabBlockedScreen } from "./ui/TabBlockedScreen";
import { Toast } from "./ui/Toast";
import { VaultScreen } from "./ui/VaultScreen";

function browserLocks(): LockManager | null {
  if (typeof navigator === "undefined") return null;
  return navigator.locks ?? null;
}

export default function App() {
  const phase = useVault((state) => state.phase);
  const capabilities = useVault((state) => state.capabilities);
  const bootstrap = useVault((state) => state.bootstrap);
  const checkSession = useVault((state) => state.checkSession);
  const touch = useVault((state) => state.touch);
  const loadIdleLockMs = useVault((state) => state.loadIdleLockMs);
  const applyLifecycle = useVault((state) => state.applyLifecycle);
  const refreshBiometricAvailability = useVault(
    (state) => state.refreshBiometricAvailability,
  );
  const reducedMotion = useMotionReduced();
  const language = usePrefs((state) => state.language);
  const t = getMessages(language);
  const isWeb = isWebPlatform();
  const [tabState, setTabState] = useState<TabLockState>(() =>
    isWeb ? "checking" : "active",
  );
  const [takeoverBusy, setTakeoverBusy] = useState(false);
  const [takeoverTimedOut, setTakeoverTimedOut] = useState(false);
  const tabLockRef = useRef<TabLockHandle | null>(null);
  const lastTouchRef = useRef<number | null>(null);
  const tabActive = !isWeb || tabState === "active";

  useEffect(() => {
    if (!isWeb) return;
    let disposed = false;
    const handle = createVaultTabLock({
      locks: browserLocks(),
      onState: (state) => {
        if (disposed) return;
        setTabState(state);
        if (state === "active") {
          setTakeoverBusy(false);
          setTakeoverTimedOut(false);
        }
      },
      onTakeoverRequest: async () => {
        try {
          await useVault.getState().lock();
        } catch {
          // Penguncian tab lama upaya terbaik; kunci tab tetap dilepas.
        }
      },
      onTakeoverTimeout: () => {
        if (disposed) return;
        setTakeoverBusy(false);
        setTakeoverTimedOut(true);
      },
    });
    tabLockRef.current = handle;
    return () => {
      disposed = true;
      handle.release();
      if (tabLockRef.current === handle) {
        tabLockRef.current = null;
      }
    };
  }, [isWeb]);

  useEffect(() => {
    if (!tabActive) return;
    void bootstrap();
  }, [bootstrap, tabActive]);

  useEffect(() => {
    const handleClipboardClearFailed = () => {
      useVault.getState().showToast(t.toasts.clipboardClearFailed);
    };
    window.addEventListener(
      CLIPBOARD_CLEAR_FAILED_EVENT,
      handleClipboardClearFailed,
    );
    return () =>
      window.removeEventListener(
        CLIPBOARD_CLEAR_FAILED_EVENT,
        handleClipboardClearFailed,
      );
  }, [t]);

  useEffect(() => {
    if (!capabilities.nativeLanguage) return;
    void Promise.resolve()
      .then(() => api.setNativeLanguage(language))
      .catch(() => {});
  }, [language, capabilities.nativeLanguage]);

  useEffect(() => {
    const handleVisibility = () => {
      if (!tabActive) return;
      if (document.visibilityState === "hidden") {
        void Promise.resolve()
          .then(() => api.lifecycle(true))
          .catch(() => {});
        return;
      }
      if (document.visibilityState === "visible") {
        if (capabilities.biometric) {
          void refreshBiometricAvailability();
        }
        void Promise.resolve()
          .then(() => api.lifecycle(false))
          .then((status) => applyLifecycle(status))
          .catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [
    tabActive,
    capabilities.biometric,
    refreshBiometricAvailability,
    applyLifecycle,
  ]);

  useEffect(() => {
    if (!tabActive || phase !== "unlocked") return;

    lastTouchRef.current = null;
    void loadIdleLockMs();
    const interval = window.setInterval(() => {
      void checkSession();
    }, SESSION_POLL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === "visible" && !isWeb) {
        void checkSession();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    const handleActivity = () => {
      if (useVault.getState().phase !== "unlocked") return;
      const now = Date.now();
      const last = lastTouchRef.current;
      if (last !== null && now - last < TOUCH_THROTTLE_MS) return;
      lastTouchRef.current = now;
      void touch();
    };
    window.addEventListener("pointerdown", handleActivity);
    window.addEventListener("keydown", handleActivity);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pointerdown", handleActivity);
      window.removeEventListener("keydown", handleActivity);
    };
  }, [phase, tabActive, checkSession, touch, loadIdleLockMs, isWeb]);

  const handleTakeover = useCallback(() => {
    const handle = tabLockRef.current;
    if (!handle || takeoverBusy) return;
    setTakeoverTimedOut(false);
    setTakeoverBusy(true);
    handle.takeover();
  }, [takeoverBusy]);

  if (isWeb && tabState === "checking") {
    return (
      <MotionConfig reducedMotion={reducedMotion ? "always" : "never"}>
        <LaunchSplash ready={false} reducedMotion={reducedMotion} />
      </MotionConfig>
    );
  }

  if (
    isWeb &&
    (tabState === "blocked" ||
      tabState === "unsupported" ||
      tabState === "superseded")
  ) {
    return (
      <MotionConfig reducedMotion={reducedMotion ? "always" : "never"}>
        <main className="relative z-10 mx-auto flex min-h-dvh w-full max-w-[1280px] flex-col px-4 sm:px-6 lg:px-10">
          <TabBlockedScreen
            state={tabState}
            busy={takeoverBusy}
            error={takeoverTimedOut ? t.tabBlocked.timeout : null}
            onTakeover={handleTakeover}
            onReload={() => window.location.reload()}
          />
        </main>
        <Toast />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion={reducedMotion ? "always" : "never"}>
      <main className="relative z-10 mx-auto flex min-h-dvh w-full max-w-[1280px] flex-col px-4 sm:px-6 lg:px-10">
        {phase === "firstRun" && <FirstRunScreen />}
        {phase === "locked" && <LockScreen />}
        {phase === "unlocked" && <VaultScreen />}
      </main>
      <LaunchSplash ready={phase !== "loading"} reducedMotion={reducedMotion} />
      <Toast />
    </MotionConfig>
  );
}
