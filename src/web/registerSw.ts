export type RegisterEnv = {
  isWeb: boolean;
  hasServiceWorker: boolean;
  controlled?: boolean;
  onLoad(cb: () => void): void;
  register(url: string, options: RegistrationOptions): Promise<unknown>;
  onControllerChange?(cb: () => void): void;
  reload?(): void;
};

function defaultEnv(): RegisterEnv {
  const punyaServiceWorker =
    typeof navigator !== "undefined" && "serviceWorker" in navigator;
  return {
    isWeb: typeof __KUROVEIL_WEB__ !== "undefined" && __KUROVEIL_WEB__,
    hasServiceWorker: punyaServiceWorker,
    controlled: punyaServiceWorker
      ? navigator.serviceWorker.controller != null
      : false,
    onLoad: (cb) => {
      window.addEventListener("load", cb);
    },
    register: (url, options) => navigator.serviceWorker.register(url, options),
    onControllerChange: (cb) => {
      navigator.serviceWorker.addEventListener("controllerchange", cb);
    },
    reload: () => {
      window.location.reload();
    },
  };
}

export function registerServiceWorker(env: RegisterEnv = defaultEnv()): void {
  if (!env.isWeb || !env.hasServiceWorker) {
    return;
  }
  env.onLoad(() => {
    let terpasang = false;
    let dimuatUlang = false;
    const pasangPemantau = () => {
      // Hanya halaman yang sudah dikontrol versi sebelumnya yang dimuat ulang
      // saat SW baru mengambil alih. Pemasangan pertama tidak memuat ulang.
      if (env.controlled !== true || terpasang) {
        return;
      }
      terpasang = true;
      env.onControllerChange?.(() => {
        if (dimuatUlang) {
          return;
        }
        dimuatUlang = true;
        if (env.reload) {
          env.reload();
        } else {
          window.location.reload();
        }
      });
    };
    try {
      void Promise.resolve(
        env.register("/sw.js", { scope: "/", updateViaCache: "none" }),
      )
        .then(pasangPemantau)
        .catch(() => {});
    } catch {
      // Registrasi service worker bersifat opsional; kegagalan tidak menghentikan aplikasi.
    }
  });
}
