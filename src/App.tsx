import { useEffect, useRef } from "react";
import { MotionConfig } from "motion/react";
import { api } from "./lib/api";
import { SESSION_POLL_MS, TOUCH_THROTTLE_MS } from "./lib/constants";
import { useMotionReduced, usePrefs } from "./store/usePrefs";
import { useVault } from "./store/useVault";
import { FirstRunScreen } from "./ui/FirstRunScreen";
import { LaunchSplash } from "./ui/LaunchSplash";
import { LockScreen } from "./ui/LockScreen";
import { Toast } from "./ui/Toast";
import { VaultScreen } from "./ui/VaultScreen";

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
  const lastTouchRef = useRef<number | null>(null);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (!capabilities.nativeLanguage) return;
    void Promise.resolve()
      .then(() => api.setNativeLanguage(language))
      .catch(() => {});
  }, [language, capabilities.nativeLanguage]);

  useEffect(() => {
    const handleVisibility = () => {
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
  }, [capabilities.biometric, refreshBiometricAvailability, applyLifecycle]);

  useEffect(() => {
    if (phase !== "unlocked") return;

    lastTouchRef.current = null;
    void loadIdleLockMs();
    const interval = window.setInterval(() => {
      void checkSession();
    }, SESSION_POLL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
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
  }, [phase, checkSession, touch, loadIdleLockMs]);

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
