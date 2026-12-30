export type RegisterEnv = {
  isWeb: boolean;
  hasServiceWorker: boolean;
  onLoad(cb: () => void): void;
  register(url: string, options: RegistrationOptions): Promise<unknown>;
};

function defaultEnv(): RegisterEnv {
  return {
    isWeb: typeof __KUROVEIL_WEB__ !== "undefined" && __KUROVEIL_WEB__,
    hasServiceWorker:
      typeof navigator !== "undefined" && "serviceWorker" in navigator,
    onLoad: (cb) => {
      window.addEventListener("load", cb);
    },
    register: (url, options) => navigator.serviceWorker.register(url, options),
  };
}

export function registerServiceWorker(env: RegisterEnv = defaultEnv()): void {
  if (!env.isWeb || !env.hasServiceWorker) {
    return;
  }
  env.onLoad(() => {
    try {
      void Promise.resolve(
        env.register("/sw.js", { scope: "/" }),
      ).catch(() => {});
    } catch {
      // Registrasi service worker bersifat opsional; kegagalan tidak menghentikan aplikasi.
    }
  });
}
