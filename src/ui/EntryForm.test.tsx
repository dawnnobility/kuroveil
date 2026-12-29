import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/api";
import type { EntryMeta } from "../lib/types";
import { useVault } from "../store/useVault";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { EntryForm } from "./EntryForm";

const META: EntryMeta = {
  id: "e1",
  title: "Bank",
  username: "budi",
  hasNotes: false,
};

const TITLE_ERROR =
  "Judul wajib diisi (1–120 karakter) tanpa karakter kontrol.";
const USERNAME_ERROR =
  "Nama pengguna maks. 200 karakter tanpa karakter kontrol.";
const PASSWORD_ERROR =
  "Kata sandi wajib diisi (1–512 karakter) tanpa karakter kontrol.";
const NOTES_ERROR =
  "Catatan maks. 10.000 karakter; hanya baris baru dan tab yang boleh sebagai karakter kontrol.";

function resetStore() {
  useVault.setState({
    phase: "unlocked",
    biometricUnlock: false,
    error: null,
    entries: [],
    query: "",
    entriesLoading: false,
    toast: null,
  });
}

let mocks: ApiMock;

beforeEach(() => {
  resetStore();
  mocks = installApiMock();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetStore();
});

function fillValid() {
  fireEvent.change(screen.getByTestId("input-judul"), {
    target: { value: "  Bank  " },
  });
  fireEvent.change(screen.getByTestId("input-username"), {
    target: { value: " budi " },
  });
  fireEvent.change(screen.getByTestId("input-password"), {
    target: { value: "rahasia" },
  });
}

describe("EntryForm mode tambah", () => {
  it("siap langsung, memfokuskan Judul, dan tidak memotong panjang dengan maxLength", () => {
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Judul")).toHaveFocus();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    for (const id of [
      "input-judul",
      "input-username",
      "input-password",
      "input-notes",
    ]) {
      expect(screen.getByTestId(id)).not.toHaveAttribute("maxlength");
    }
    expect(mocks.reveal).not.toHaveBeenCalled();
  });

  it("simpan tanpa judul menampilkan galat judul, aria-invalid, aria-describedby, fokus ke Judul, dan tidak memanggil saveEntry", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    await user.click(screen.getByTestId("tombol-simpan"));

    const judul = screen.getByTestId("input-judul");
    const galat = document.getElementById("galat-judul");
    expect(galat).toHaveAttribute("role", "alert");
    expect(galat).toHaveTextContent(TITLE_ERROR);
    expect(judul).toHaveAttribute("aria-invalid", "true");
    expect(judul).toHaveAttribute("aria-describedby", "galat-judul");
    expect(judul).toHaveFocus();
    expect(mocks.saveEntry).not.toHaveBeenCalled();
  });

  it("menampilkan semua galat field dan memfokuskan field pertama yang salah", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-username"), {
      target: { value: "u".repeat(201) },
    });
    fireEvent.change(screen.getByTestId("input-notes"), {
      target: { value: "catatan\u0007" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    expect(screen.getByTestId("input-judul")).toHaveAttribute(
      "aria-describedby",
      "galat-judul",
    );
    expect(document.getElementById("galat-username")).toHaveTextContent(
      USERNAME_ERROR,
    );
    expect(document.getElementById("galat-password")).toHaveTextContent(
      PASSWORD_ERROR,
    );
    expect(document.getElementById("galat-notes")).toHaveTextContent(
      NOTES_ERROR,
    );
    expect(screen.getByTestId("input-username")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("input-password")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("input-notes")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("input-username")).toHaveAttribute(
      "aria-describedby",
      "galat-username",
    );
    expect(screen.getByTestId("input-password")).toHaveAttribute(
      "aria-describedby",
      "galat-password",
    );
    expect(screen.getByTestId("input-notes")).toHaveAttribute(
      "aria-describedby",
      "galat-notes",
    );
    expect(screen.getByTestId("input-judul")).toHaveFocus();
    expect(mocks.saveEntry).not.toHaveBeenCalled();
  });

  it("memfokuskan field pertama yang salah selain judul", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Bank" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    expect(screen.getByTestId("input-password")).toHaveFocus();
    expect(screen.queryByRole("alert")).toHaveTextContent(PASSWORD_ERROR);
  });

  it("menyimpan input valid dengan judul dan nama pengguna di-trim lalu memanggil onSaved", async () => {
    const user = userEvent.setup();
    mocks.saveEntry.mockResolvedValue(META);
    const onSaved = vi.fn();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={onSaved} />);

    fillValid();
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: null,
        title: "Bank",
        username: "budi",
        password: "rahasia",
        notes: "",
      }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(META));
  });

  it("tombol Generator membuka panel dan Pakai mengisi input kata sandi", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    const tombol = screen.getByRole("button", { name: "Generator" });
    expect(tombol).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("hasil-generator")).not.toBeInTheDocument();

    await user.click(tombol);
    expect(tombol).toHaveAttribute("aria-expanded", "true");
    await waitFor(() =>
      expect(screen.getByTestId("hasil-generator")).toHaveTextContent(
        "Aa1!Aa1!Aa1!Aa1!Aa1!",
      ),
    );

    await user.click(screen.getByRole("button", { name: "Pakai" }));
    expect(screen.getByTestId("input-password")).toHaveValue(
      "Aa1!Aa1!Aa1!Aa1!Aa1!",
    );
  });

  it("Tampilkan dan Sembunyikan mengganti tipe input kata sandi", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    const input = screen.getByTestId("input-password");
    expect(input).toHaveAttribute("type", "password");

    await user.click(screen.getByRole("button", { name: "Tampilkan" }));
    expect(input).toHaveAttribute("type", "text");

    await user.click(screen.getByRole("button", { name: "Sembunyikan" }));
    expect(input).toHaveAttribute("type", "password");
  });

  it("API saveEntry menolak dengan galat lain menampilkan alert", async () => {
    const user = userEvent.setup();
    mocks.saveEntry.mockRejectedValue(
      new ApiError("STORAGE_FAILED", "Gagal menyimpan ke berkas."),
    );
    const onSaved = vi.fn();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={onSaved} />);

    fillValid();
    await user.click(screen.getByTestId("tombol-simpan"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal menyimpan ke berkas.",
    );
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("VERIFICATION_REQUIRED saat simpan menampilkan VerifySheet lalu mengulang simpan", async () => {
    const user = userEvent.setup();
    mocks.saveEntry
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce(META);
    const onSaved = vi.fn();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={onSaved} />);

    fillValid();
    await user.click(screen.getByTestId("tombol-simpan"));

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(mocks.saveEntry).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() => expect(mocks.verifyBiometric).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.saveEntry).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(META));
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
  });

  it("Batal memanggil onClose dan Escape menutup saat tidak sibuk", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { rerender } = render(
      <EntryForm entry={null} onClose={onClose} onSaved={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "Batal" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<EntryForm entry={null} onClose={onClose} onSaved={vi.fn()} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("Escape tidak menutup form saat VerifySheet terbuka", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.saveEntry.mockRejectedValue(
      new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
    );
    render(<EntryForm entry={null} onClose={onClose} onSaved={vi.fn()} />);

    fillValid();
    await user.click(screen.getByTestId("tombol-simpan"));
    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();

    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument(),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it("tidak memanggil onSaved bila komponen dilepas saat saveEntry masih berjalan", async () => {
    const user = userEvent.setup();
    let selesai!: (meta: EntryMeta) => void;
    mocks.saveEntry.mockImplementation(
      () =>
        new Promise<EntryMeta>((resolve) => {
          selesai = resolve;
        }),
    );
    const onSaved = vi.fn();
    const { unmount } = render(
      <EntryForm entry={null} onClose={vi.fn()} onSaved={onSaved} />,
    );

    fillValid();
    await user.click(screen.getByTestId("tombol-simpan"));
    await waitFor(() => expect(mocks.saveEntry).toHaveBeenCalledTimes(1));

    unmount();
    await act(async () => {
      selesai(META);
      await Promise.resolve();
    });
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("mengembalikan fokus ke pemicu saat unmount", () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Tambah entri";
    document.body.appendChild(trigger);
    trigger.focus();

    const { unmount } = render(
      <EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    expect(screen.getByTestId("input-judul")).toHaveFocus();

    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
  it("Escape tidak menutup form saat menyimpan", async () => {
    const user = userEvent.setup();
    let selesai!: (meta: EntryMeta) => void;
    mocks.saveEntry.mockImplementation(
      () =>
        new Promise<EntryMeta>((resolve) => {
          selesai = resolve;
        }),
    );
    const onClose = vi.fn();
    render(<EntryForm entry={null} onClose={onClose} onSaved={vi.fn()} />);

    fillValid();
    await user.click(screen.getByTestId("tombol-simpan"));
    await waitFor(() => expect(mocks.saveEntry).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      selesai(META);
      await Promise.resolve();
    });
  });
});

describe("EntryForm mode ubah", () => {
  it("memuat kata sandi lewat reveal, status tampil selama memuat, lalu fokus ke Simpan entri", async () => {
    const user = userEvent.setup();
    let selesai!: (value: string) => void;
    mocks.reveal.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          selesai = resolve;
        }),
    );
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(screen.getByRole("status")).toHaveTextContent("Memuat entri…");
    expect(mocks.reveal).toHaveBeenCalledWith("e1", "password");

    await act(async () => {
      selesai("rahasia");
    });

    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("input-judul")).toHaveValue("Bank");
    expect(screen.getByTestId("input-username")).toHaveValue("budi");
    expect(screen.getByTestId("input-password")).toHaveValue("rahasia");
    expect(screen.getByTestId("input-notes")).toHaveValue("");
    expect(mocks.reveal).toHaveBeenCalledTimes(1);
    expect(mocks.reveal).not.toHaveBeenCalledWith("e1", "notes");
    expect(screen.getByTestId("tombol-simpan")).toHaveFocus();

    await user.click(screen.getByTestId("tombol-simpan"));
    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: "e1",
        title: "Bank",
        username: "budi",
        password: "rahasia",
        notes: "",
      }),
    );
  });

  it("memuat catatan hanya bila hasNotes dan mengirim id entri saat simpan", async () => {
    const user = userEvent.setup();
    const entry = { ...META, hasNotes: true };
    mocks.reveal.mockImplementation((_id, field) =>
      Promise.resolve(field === "password" ? "rahasia" : "catatan lama"),
    );
    mocks.saveEntry.mockResolvedValue({ ...entry, title: "Bank Baru" });
    const onSaved = vi.fn();
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={onSaved} />);

    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan lama"),
    );
    expect(mocks.reveal).toHaveBeenNthCalledWith(1, "e1", "password");
    expect(mocks.reveal).toHaveBeenNthCalledWith(2, "e1", "notes");
    expect(screen.getByTestId("input-password")).toHaveValue("rahasia");

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Bank Baru" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: "e1",
        title: "Bank Baru",
        username: "budi",
        password: "rahasia",
        notes: "catatan lama",
      }),
    );
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith({ ...entry, title: "Bank Baru" }),
    );
  });

  it("VERIFICATION_REQUIRED saat reveal menampilkan VerifySheet lalu mengulang reveal", async () => {
    const user = userEvent.setup();
    mocks.reveal
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce("rahasia");
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() =>
      expect(mocks.verifyBiometric).toHaveBeenCalledWith("e1"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia"),
    );
    expect(mocks.reveal).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("VERIFICATION_REQUIRED saat reveal catatan mengulang reveal catatan saja", async () => {
    const user = userEvent.setup();
    const entry = { ...META, hasNotes: true };
    mocks.reveal.mockImplementation((_id, field) => {
      if (field === "password") return Promise.resolve("rahasia");
      return mocks.reveal.mock.calls.length >= 3
        ? Promise.resolve("catatan")
        : Promise.reject(
            new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
          );
    });
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    await user.click(screen.getByTestId("tombol-gunakan-sidik-jari"));

    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan"),
    );
    expect(mocks.reveal).toHaveBeenNthCalledWith(1, "e1", "password");
    expect(mocks.reveal).toHaveBeenNthCalledWith(2, "e1", "notes");
    expect(mocks.reveal).toHaveBeenNthCalledWith(3, "e1", "notes");
  });

  it("galat reveal non-verifikasi tampil sebagai alert dan status berhenti", async () => {
    mocks.reveal.mockRejectedValue(
      new ApiError("STORAGE_FAILED", "Gagal membaca entri."),
    );
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca entri.",
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("VERIFICATION_REQUIRED saat saveEntry mengulang dengan id entri", async () => {
    const user = userEvent.setup();
    mocks.reveal.mockResolvedValue("rahasia");
    mocks.saveEntry
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce(META);
    const onSaved = vi.fn();
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={onSaved} />);

    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia"),
    );
    await user.click(screen.getByTestId("tombol-simpan"));
    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();

    const sheet = screen.getByTestId("lembar-verifikasi");
    await user.click(
      within(sheet).getByTestId("tombol-gunakan-sidik-jari"),
    );

    await waitFor(() => expect(mocks.saveEntry).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(META));
    expect(mocks.verifyBiometric).toHaveBeenCalledWith("e1");
  });

  it("gagal reveal catatan menampilkan alert dan memblokir simpan sampai Coba lagi berhasil", async () => {
    const user = userEvent.setup();
    const entry = { ...META, hasNotes: true };
    mocks.reveal
      .mockResolvedValueOnce("rahasia")
      .mockRejectedValueOnce(
        new ApiError("STORAGE_FAILED", "Gagal membaca catatan."),
      )
      .mockResolvedValueOnce("catatan asli");
    const onSaved = vi.fn();
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={onSaved} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca catatan.",
    );
    expect(screen.getByTestId("input-password")).toHaveValue("rahasia");
    const simpan = screen.getByTestId("tombol-simpan");
    expect(simpan).toBeDisabled();
    fireEvent.submit(screen.getByTestId("formulir-entri").querySelector("form")!);
    expect(mocks.saveEntry).not.toHaveBeenCalled();
    expect(mocks.reveal).toHaveBeenNthCalledWith(1, "e1", "password");
    expect(mocks.reveal).toHaveBeenNthCalledWith(2, "e1", "notes");

    await user.click(screen.getByRole("button", { name: "Coba lagi" }));

    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan asli"),
    );
    expect(mocks.reveal).toHaveBeenNthCalledWith(3, "e1", "notes");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("tombol-simpan")).toBeEnabled();

    await user.click(screen.getByTestId("tombol-simpan"));
    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: "e1",
        title: "Bank",
        username: "budi",
        password: "rahasia",
        notes: "catatan asli",
      }),
    );
  });

  it("gagal reveal password saat muat awal menampilkan alert dan Coba lagi memuat ulang", async () => {
    const user = userEvent.setup();
    mocks.reveal
      .mockRejectedValueOnce(
        new ApiError("STORAGE_FAILED", "Gagal membaca entri."),
      )
      .mockResolvedValueOnce("rahasia");
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca entri.",
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByTestId("tombol-simpan")).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Coba lagi" }));

    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia"),
    );
    expect(screen.getByTestId("tombol-simpan")).toBeEnabled();
  });

  it("Batal VerifySheet saat reveal password menghentikan status, menampilkan alert, dan Coba lagi memuat ulang", async () => {
    const user = userEvent.setup();
    mocks.reveal
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce("rahasia");
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    const sheet = await screen.findByTestId("lembar-verifikasi");
    expect(screen.getByRole("status")).toHaveTextContent("Memuat entri…");

    await user.click(within(sheet).getByRole("button", { name: "Batal" }));

    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument(),
    );
    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Verifikasi dibatalkan. Kata sandi entri belum dimuat.",
    );
    expect(screen.getByTestId("tombol-simpan")).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Coba lagi" }));

    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia"),
    );
    expect(mocks.reveal).toHaveBeenLastCalledWith("e1", "password");
    expect(screen.getByTestId("tombol-simpan")).toBeEnabled();
  });

  it("Batal VerifySheet saat reveal catatan menampilkan alert dan Coba lagi memuat catatan", async () => {
    const user = userEvent.setup();
    const entry = { ...META, hasNotes: true };
    mocks.reveal
      .mockResolvedValueOnce("rahasia")
      .mockRejectedValueOnce(
        new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
      )
      .mockResolvedValueOnce("catatan asli");
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    const sheet = await screen.findByTestId("lembar-verifikasi");
    await user.click(within(sheet).getByRole("button", { name: "Batal" }));

    await waitFor(() =>
      expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Verifikasi dibatalkan. Catatan entri belum dimuat.",
    );
    expect(screen.getByTestId("tombol-simpan")).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Coba lagi" }));

    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan asli"),
    );
    expect(screen.getByTestId("tombol-simpan")).toBeEnabled();
  });
});
