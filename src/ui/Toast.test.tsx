import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TOAST_MS } from "../lib/constants";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { useVault } from "../store/useVault";
import { Toast } from "./Toast";

function resetStore() {
  useVault.setState({
    phase: "unlocked",
    entries: [],
    query: "",
    entriesLoading: false,
    toast: null,
  });
}

beforeEach(() => {
  resetStore();
  usePrefs.setState(defaultPrefs());
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetStore();
  usePrefs.setState(defaultPrefs());
});

describe("Toast", () => {
  it("tidak merender apa pun saat toast kosong", () => {
    render(<Toast />);

    expect(screen.queryByTestId("toast")).not.toBeInTheDocument();
  });

  it("menampilkan pesan toast dengan role status dan aria-live polite", () => {
    render(<Toast />);

    act(() => {
      useVault.getState().showToast("Nama pengguna disalin");
    });

    const toast = screen.getByTestId("toast");
    expect(toast).toHaveAttribute("role", "status");
    expect(toast).toHaveAttribute("aria-live", "polite");
    expect(toast).toHaveTextContent("Nama pengguna disalin");
  });

  it("menampilkan pesan toast dalam bahasa Inggris saat bahasa Inggris dipilih", () => {
    usePrefs.setState({ language: "en" });
    render(<Toast />);

    act(() => {
      useVault.getState().showToast("Nama pengguna disalin");
    });

    expect(screen.getByTestId("toast")).toHaveTextContent("Username copied");
  });

  it("menghilang setelah TOAST_MS", () => {
    vi.useFakeTimers();
    render(<Toast />);

    act(() => {
      useVault.getState().showToast("Pesan");
    });
    expect(screen.getByTestId("toast")).toHaveTextContent("Pesan");

    act(() => {
      vi.advanceTimersByTime(TOAST_MS - 1);
    });
    expect(screen.getByTestId("toast")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByTestId("toast")).not.toBeInTheDocument();
    expect(useVault.getState().toast).toBeNull();
  });

  it("mereset timer saat pesan baru muncul", () => {
    vi.useFakeTimers();
    render(<Toast />);

    act(() => {
      useVault.getState().showToast("Pesan pertama");
    });
    act(() => {
      vi.advanceTimersByTime(TOAST_MS - 500);
    });
    act(() => {
      useVault.getState().showToast("Pesan kedua");
    });
    expect(screen.getByTestId("toast")).toHaveTextContent("Pesan kedua");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId("toast")).toHaveTextContent("Pesan kedua");

    act(() => {
      vi.advanceTimersByTime(TOAST_MS);
    });
    expect(screen.queryByTestId("toast")).not.toBeInTheDocument();
  });
});
