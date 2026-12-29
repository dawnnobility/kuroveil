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
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { installApiMock, type ApiMock } from "../test/api.mock";
import { EntryForm } from "./EntryForm";

const META: EntryMeta = {
  id: "e1",
  kind: "login",
  title: "Bank",
  username: "budi",
  hasNotes: false,
  url: "",
  favorite: false,
  hasTotp: false,
  tags: [],
  historyCount: 0,
  createdAt: Date.now(),
  updatedAt: null,
};

const TITLE_ERROR =
  "Judul wajib diisi (1–120 karakter) tanpa karakter kontrol.";
const USERNAME_ERROR =
  "Nama pengguna maks. 200 karakter tanpa karakter kontrol.";
const PASSWORD_ERROR =
  "Kata sandi wajib diisi (1–512 karakter) tanpa karakter kontrol.";
const NOTES_ERROR =
  "Catatan maks. 10.000 karakter; hanya baris baru dan tab yang boleh sebagai karakter kontrol.";
const URL_ERROR = "URL maks. 2048 karakter tanpa karakter kontrol.";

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

const visibilityDescriptor = Object.getOwnPropertyDescriptor(
  document,
  "visibilityState",
);

function setDocumentVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

function restoreDocumentVisibility() {
  if (visibilityDescriptor) {
    Object.defineProperty(document, "visibilityState", visibilityDescriptor);
  } else {
    delete (
      document as unknown as { visibilityState?: DocumentVisibilityState }
    ).visibilityState;
  }
}

async function dispatchVisibility(state: DocumentVisibilityState) {
  setDocumentVisibility(state);
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetStore();
  usePrefs.setState(defaultPrefs());
  restoreDocumentVisibility();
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
  it("menampilkan formulir, validasi, dan kekuatan sandi dalam bahasa Inggris", async () => {
    usePrefs.setState({ language: "en" });
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Add entry" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toBeInTheDocument();
    expect(screen.getByLabelText("Username")).toBeInTheDocument();

    await user.click(screen.getByTestId("tombol-simpan"));
    expect(document.getElementById("galat-judul")).toHaveTextContent(
      "Title is required (1–120 characters) with no control characters.",
    );
    expect(document.getElementById("galat-password")).toHaveTextContent(
      "Password is required (1–512 characters) with no control characters.",
    );

    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "abc" },
    });
    expect(screen.getByTestId("kekuatan-sandi")).toHaveTextContent(
      "Strength: Weak",
    );
  });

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
        url: "",
        favorite: false,
        totp: { action: "keep" },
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
        url: "",
        favorite: false,
        totp: { action: "keep" },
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
        url: "",
        favorite: false,
        totp: { action: "keep" },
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
        url: "",
        favorite: false,
        totp: { action: "keep" },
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
    expect(screen.getByRole("status", { hidden: true })).toHaveTextContent(
      "Memuat entri…",
    );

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

describe("EntryForm aksesibilitas modal", () => {
  it("menonaktifkan form dengan inert dan aria-hidden selama VerifySheet terbuka", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mocks.reveal.mockRejectedValueOnce(
      new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
    );
    render(<EntryForm entry={META} onClose={onClose} onSaved={vi.fn()} />);

    expect(await screen.findByTestId("lembar-verifikasi")).toBeInTheDocument();
    const form = screen.getByTestId("formulir-entri");
    const scrim = form.closest("[aria-hidden]");
    expect(scrim).not.toBeNull();
    expect(scrim).toHaveAttribute("inert");
    expect(scrim).toHaveAttribute("aria-hidden", "true");
    expect(form).not.toHaveAttribute("aria-modal");

    const tombolBatalForm = within(form).getByRole("button", {
      name: "Batal",
      hidden: true,
    });
    fireEvent.click(tombolBatalForm);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("lembar-verifikasi")).toBeInTheDocument();

    const sheet = screen.getByTestId("lembar-verifikasi");
    await user.click(within(sheet).getByRole("button", { name: "Batal" }));

    await waitFor(() =>
      expect(
        screen.queryByTestId("lembar-verifikasi"),
      ).not.toBeInTheDocument(),
    );
    expect(form).toHaveAttribute("aria-modal", "true");
    const scrimAfter = form.parentElement?.parentElement;
    expect(scrimAfter).not.toHaveAttribute("inert");
    expect(scrimAfter).not.toHaveAttribute("aria-hidden");

    await user.click(within(form).getByRole("button", { name: "Batal" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("EntryForm saat dokumen tersembunyi", () => {
  it("mode ubah mengosongkan rahasia, memblokir simpan, dan Coba lagi memuat ulang", async () => {
    const user = userEvent.setup();
    const entry = { ...META, hasNotes: true };
    mocks.reveal.mockImplementation((_id, field) =>
      Promise.resolve(field === "password" ? "rahasia" : "catatan lama"),
    );
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan lama"),
    );
    await user.click(screen.getByRole("button", { name: "Tampilkan" }));
    expect(screen.getByTestId("input-password")).toHaveAttribute("type", "text");

    await dispatchVisibility("hidden");

    expect(screen.getByTestId("input-password")).toHaveValue("");
    expect(screen.getByTestId("input-notes")).toHaveValue("");
    expect(screen.getByTestId("input-password")).toHaveAttribute("type", "password");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Aplikasi tersembunyi. Muat ulang kata sandi dan catatan entri.",
    );
    expect(screen.getByTestId("tombol-simpan")).toBeDisabled();

    await dispatchVisibility("visible");
    mocks.reveal.mockImplementation((_id, field) =>
      Promise.resolve(field === "password" ? "rahasia baru" : "catatan baru"),
    );
    await user.click(screen.getByRole("button", { name: "Coba lagi" }));

    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia baru"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan baru"),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("tombol-simpan")).toBeEnabled();
  });

  it("mode tambah mengosongkan kata sandi dan catatan lalu form bisa dipakai lagi", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "Bank" },
    });
    fireEvent.change(screen.getByTestId("input-username"), {
      target: { value: "budi" },
    });
    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "rahasia" },
    });
    fireEvent.change(screen.getByTestId("input-notes"), {
      target: { value: "catatan" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Tampilkan" }));

    await dispatchVisibility("hidden");

    expect(screen.getByTestId("input-password")).toHaveValue("");
    expect(screen.getByTestId("input-notes")).toHaveValue("");
    expect(screen.getByTestId("input-password")).toHaveAttribute("type", "password");
    expect(screen.getByTestId("input-judul")).toHaveValue("Bank");
    expect(screen.getByTestId("input-username")).toHaveValue("budi");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await dispatchVisibility("visible");
    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "baru" },
    });
    fireEvent.change(screen.getByTestId("input-notes"), {
      target: { value: "catatan baru" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: null,
        title: "Bank",
        username: "budi",
        password: "baru",
        notes: "catatan baru",
        url: "",
        favorite: false,
        totp: { action: "keep" },
      }),
    );
  });

  it("mengabaikan hasil reveal yang selesai setelah dokumen tersembunyi", async () => {
    let resolveReveal!: (value: string) => void;
    mocks.reveal.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveReveal = resolve;
        }),
    );
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);
    await waitFor(() =>
      expect(mocks.reveal).toHaveBeenCalledWith("e1", "password"),
    );

    await dispatchVisibility("hidden");
    await act(async () => {
      resolveReveal("rahasia");
      await Promise.resolve();
    });

    expect(screen.getByTestId("input-password")).toHaveValue("");
    expect(screen.queryByText("rahasia")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Aplikasi tersembunyi. Muat ulang kata sandi dan catatan entri.",
    );
  });

  it("menutup VerifySheet dan membatalkan aksi tertunda saat dokumen tersembunyi", async () => {
    mocks.reveal.mockRejectedValue(
      new ApiError("VERIFICATION_REQUIRED", "Verifikasi diperlukan."),
    );
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId("lembar-verifikasi")).toBeInTheDocument();
    expect(mocks.reveal).toHaveBeenCalledTimes(1);

    await dispatchVisibility("hidden");

    expect(screen.queryByTestId("lembar-verifikasi")).not.toBeInTheDocument();
    expect(mocks.reveal).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Aplikasi tersembunyi. Muat ulang kata sandi dan catatan entri.",
    );
    expect(screen.queryByText(/Verifikasi dibatalkan/)).not.toBeInTheDocument();
  });
});

describe("EntryForm fokus dan percobaan ulang", () => {
  it("memfokuskan tombol Coba lagi password saat reveal password gagal", async () => {
    mocks.reveal.mockRejectedValue(
      new ApiError("STORAGE_FAILED", "Gagal membaca entri."),
    );
    render(<EntryForm entry={META} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca entri.",
    );
    expect(screen.getByRole("button", { name: "Coba lagi" })).toHaveFocus();
  });

  it("memfokuskan tombol Coba lagi catatan saat reveal catatan gagal", async () => {
    const entry = { ...META, hasNotes: true };
    mocks.reveal
      .mockResolvedValueOnce("rahasia")
      .mockRejectedValueOnce(
        new ApiError("STORAGE_FAILED", "Gagal membaca catatan."),
      );
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca catatan.",
    );
    expect(screen.getByRole("button", { name: "Coba lagi" })).toHaveFocus();
  });

  it("klik ganda Coba lagi catatan saat reveal berjalan hanya memanggil API sekali", async () => {
    const entry = { ...META, hasNotes: true };
    let notesCalls = 0;
    let resolveNotes!: (value: string) => void;
    mocks.reveal.mockImplementation((_id, field) => {
      if (field === "password") return Promise.resolve("rahasia");
      notesCalls += 1;
      if (notesCalls === 1) {
        return Promise.reject(
          new ApiError("STORAGE_FAILED", "Gagal membaca catatan."),
        );
      }
      return new Promise<string>((resolve) => {
        resolveNotes = resolve;
      });
    });
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca catatan.",
    );
    expect(mocks.reveal).toHaveBeenCalledTimes(2);
    const tombol = screen.getByRole("button", { name: "Coba lagi" });

    fireEvent.click(tombol);
    fireEvent.click(tombol);

    expect(mocks.reveal).toHaveBeenCalledTimes(3);
    await act(async () => {
      resolveNotes("catatan asli");
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan asli"),
    );
    expect(mocks.reveal).toHaveBeenCalledTimes(3);
  });

  it("hasil percobaan catatan lama yang selesai belakangan tidak menimpa hasil baru", async () => {
    const user = userEvent.setup();
    const entry = { ...META, hasNotes: true };
    let notesCalls = 0;
    let resolveOldNotes!: (value: string) => void;
    let resolveNewNotes!: (value: string) => void;
    mocks.reveal.mockImplementation((_id, field) => {
      if (field === "password") return Promise.resolve("rahasia");
      notesCalls += 1;
      if (notesCalls === 1) {
        return Promise.reject(
          new ApiError("STORAGE_FAILED", "Gagal membaca catatan."),
        );
      }
      if (notesCalls === 2) {
        return new Promise<string>((resolve) => {
          resolveOldNotes = resolve;
        });
      }
      return new Promise<string>((resolve) => {
        resolveNewNotes = resolve;
      });
    });
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Gagal membaca catatan.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Coba lagi" }));
    expect(mocks.reveal).toHaveBeenCalledTimes(3);

    await dispatchVisibility("hidden");
    await dispatchVisibility("visible");
    await user.click(screen.getByRole("button", { name: "Coba lagi" }));
    await waitFor(() => expect(mocks.reveal).toHaveBeenCalledTimes(5));

    await act(async () => {
      resolveNewNotes("catatan baru");
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(screen.getByTestId("input-notes")).toHaveValue("catatan baru"),
    );

    await act(async () => {
      resolveOldNotes("catatan lama");
      await Promise.resolve();
    });
    expect(screen.getByTestId("input-notes")).toHaveValue("catatan baru");
  });

  it("mempertahankan U+FEFF di judul dan nama pengguna saat menyimpan", async () => {
    const user = userEvent.setup();
    mocks.saveEntry.mockResolvedValue(META);
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-judul"), {
      target: { value: "  \uFEFFBank\uFEFF  " },
    });
    fireEvent.change(screen.getByTestId("input-username"), {
      target: { value: " \uFEFFbudi\uFEFF " },
    });
    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "rahasia" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: null,
        title: "\uFEFFBank\uFEFF",
        username: "\uFEFFbudi\uFEFF",
        password: "rahasia",
        notes: "",
        url: "",
        favorite: false,
        totp: { action: "keep" },
      }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("EntryForm URL, favorit, dan kekuatan sandi", () => {
  it("menyimpan URL yang di-trim dan status favorit", async () => {
    const user = userEvent.setup();
    mocks.saveEntry.mockResolvedValue(META);
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    fillValid();
    fireEvent.change(screen.getByTestId("input-url"), {
      target: { value: "  https://bank.contoh.id/masuk  " },
    });
    await user.click(screen.getByTestId("input-favorit"));
    expect(screen.getByTestId("input-favorit")).toBeChecked();
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: null,
        title: "Bank",
        username: "budi",
        password: "rahasia",
        notes: "",
        url: "https://bank.contoh.id/masuk",
        favorite: true,
        totp: { action: "keep" },
      }),
    );
  });

  it("URL berkarakter kontrol menampilkan galat URL, aria-invalid, dan fokus ke URL", async () => {
    const user = userEvent.setup();
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    fillValid();
    fireEvent.change(screen.getByTestId("input-url"), {
      target: { value: "https://contoh.id/\u0007" },
    });
    await user.click(screen.getByTestId("tombol-simpan"));

    const url = screen.getByTestId("input-url");
    expect(url).toHaveFocus();
    expect(url).toHaveAttribute("aria-invalid", "true");
    expect(url).toHaveAccessibleDescription(URL_ERROR);
    expect(screen.getByRole("alert")).toHaveTextContent(URL_ERROR);
    expect(mocks.saveEntry).not.toHaveBeenCalled();

    fireEvent.change(url, { target: { value: "https://contoh.id" } });
    expect(url).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("meter kekuatan sandi mengikuti isi sandi dan diumumkan lewat aria-live", () => {
    render(<EntryForm entry={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.queryByTestId("kekuatan-sandi")).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "rahasia" },
    });
    expect(screen.getByTestId("kekuatan-sandi")).toHaveAttribute(
      "data-score",
      "1",
    );
    expect(screen.getByTestId("kekuatan-sandi")).toHaveTextContent(
      "Kekuatan: Lemah",
    );
    expect(screen.getByText("Lemah").closest("[aria-live]")).toHaveAttribute(
      "aria-live",
      "polite",
    );

    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "Rahasia1234!" },
    });
    expect(screen.getByTestId("kekuatan-sandi")).toHaveAttribute(
      "data-score",
      "3",
    );
    expect(screen.getByTestId("kekuatan-sandi")).toHaveTextContent(
      "Kekuatan: Kuat",
    );

    fireEvent.change(screen.getByTestId("input-password"), {
      target: { value: "" },
    });
    expect(screen.queryByTestId("kekuatan-sandi")).not.toBeInTheDocument();
  });

  it("mode ubah memuat URL dan favorit dari entri lalu menyimpan perubahannya", async () => {
    const user = userEvent.setup();
    const entry: EntryMeta = {
      ...META,
      url: "https://bank.contoh.id",
      favorite: true,
    };
    mocks.reveal.mockImplementation(async (_entryId, field) =>
      field === "password" ? "rahasia" : "",
    );
    mocks.saveEntry.mockResolvedValue(entry);
    render(<EntryForm entry={entry} onClose={vi.fn()} onSaved={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByTestId("input-password")).toHaveValue("rahasia"),
    );
    expect(screen.getByTestId("input-url")).toHaveValue(
      "https://bank.contoh.id",
    );
    expect(screen.getByTestId("input-favorit")).toBeChecked();

    fireEvent.change(screen.getByTestId("input-url"), {
      target: { value: "https://bank.contoh.id/baru" },
    });
    await user.click(screen.getByTestId("input-favorit"));
    await user.click(screen.getByTestId("tombol-simpan"));

    await waitFor(() =>
      expect(mocks.saveEntry).toHaveBeenCalledWith({
        id: "e1",
        title: "Bank",
        username: "budi",
        password: "rahasia",
        notes: "",
        url: "https://bank.contoh.id/baru",
        favorite: false,
        totp: { action: "keep" },
      }),
    );
  });
});
