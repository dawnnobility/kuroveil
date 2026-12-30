import {
  cleanup,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { HealthCheckDialog } from "./HealthCheckDialog";

function resetStore() {
  useVault.setState({
    phase: "unlocked",
    biometricUnlock: false,
    error: null,
    retryUntil: null,
    entries: [],
    allEntries: [],
    query: "",
    entriesLoading: false,
    toast: null,
  });
}

let mocks: ApiMock;

beforeEach(() => {
  resetStore();
  usePrefs.setState(defaultPrefs());
  mocks = installApiMock();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetStore();
  usePrefs.setState(defaultPrefs());
});

describe("HealthCheckDialog", () => {
  it("merender empat bagian termasuk Tanpa 2FA, total, keterangan hanya Login, dan membuka entri", async () => {
    const user = userEvent.setup();
    const onOpenEntry = vi.fn();
    mocks.healthReport.mockResolvedValue({
      total: 4,
      weak: [{ id: "w", title: "Lemah" }],
      reused: [{ id: "r", title: "Ulang" }],
      stale: [{ id: "s", title: "Lama" }],
      no2fa: [{ id: "a", title: "Bank" }],
    });
    render(
      <HealthCheckDialog onClose={vi.fn()} onOpenEntry={onOpenEntry} />,
    );

    expect(await screen.findByTestId("ringkasan-periksa")).toHaveTextContent(
      "4 entri diperiksa",
    );
    expect(mocks.healthReport).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("catatan-periksa")).toHaveTextContent(
      "Kata sandi dan 2FA hanya diperiksa untuk entri Login.",
    );

    const weak = screen.getByTestId("temuan-weak");
    expect(weak).toHaveTextContent("Kata sandi lemah");
    expect(weak).toHaveTextContent("Lemah");

    const reused = screen.getByTestId("temuan-reused");
    expect(reused).toHaveTextContent("Kata sandi dipakai ulang");
    expect(reused).toHaveTextContent("Ulang");

    const stale = screen.getByTestId("temuan-stale");
    expect(stale).toHaveTextContent("Kata sandi lama");
    expect(stale).toHaveTextContent("Lama");

    const no2fa = screen.getByTestId("temuan-no2fa");
    expect(no2fa).toHaveTextContent("Tanpa 2FA");
    expect(no2fa).toHaveTextContent(
      "Entri Login yang belum memakai kode 2FA.",
    );
    expect(no2fa).toHaveTextContent("Bank");

    expect(screen.queryByTestId("periksa-aman")).not.toBeInTheDocument();
    expect(screen.queryByTestId("periksa-kosong")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("buka-entri-a"));
    expect(onOpenEntry).toHaveBeenCalledWith("a");
    expect(onOpenEntry).toHaveBeenCalledTimes(1);
  });

  it("laporan kosong tidak error dan menampilkan pesan kosong", async () => {
    const onOpenEntry = vi.fn();
    mocks.healthReport.mockResolvedValue({
      total: 0,
      weak: [],
      reused: [],
      stale: [],
      no2fa: [],
    });
    render(
      <HealthCheckDialog onClose={vi.fn()} onOpenEntry={onOpenEntry} />,
    );

    expect(await screen.findByTestId("ringkasan-periksa")).toHaveTextContent(
      "0 entri diperiksa",
    );
    expect(screen.getByTestId("periksa-kosong")).toHaveTextContent(
      "Belum ada entri untuk diperiksa.",
    );
    expect(screen.queryByTestId("temuan-weak")).not.toBeInTheDocument();
    expect(screen.queryByTestId("temuan-reused")).not.toBeInTheDocument();
    expect(screen.queryByTestId("temuan-stale")).not.toBeInTheDocument();
    expect(screen.queryByTestId("temuan-no2fa")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(onOpenEntry).not.toHaveBeenCalled();
  });

  it("bagian tanpa temuan disembunyikan dan laporan bersih menampilkan pesan rapi", async () => {
    mocks.healthReport.mockResolvedValue({
      total: 2,
      weak: [],
      reused: [],
      stale: [],
      no2fa: [],
    });
    render(<HealthCheckDialog onClose={vi.fn()} />);

    expect(await screen.findByTestId("periksa-aman")).toHaveTextContent(
      "Tidak ada temuan. Brankas rapi.",
    );
    expect(screen.queryByTestId("temuan-no2fa")).not.toBeInTheDocument();
  });

  it("galat LOCKED memanggil handleLocked lalu menutup dialog", async () => {
    const onClose = vi.fn();
    mocks.healthReport.mockRejectedValue(
      new ApiError("LOCKED", "Brankas terkunci."),
    );
    render(<HealthCheckDialog onClose={onClose} />);

    await waitFor(() => expect(useVault.getState().phase).toBe("locked"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
