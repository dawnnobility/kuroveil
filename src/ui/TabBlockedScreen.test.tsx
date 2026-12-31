import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMessages } from "../lib/i18n";
import { defaultPrefs, usePrefs } from "../store/usePrefs";
import { TabBlockedScreen } from "./TabBlockedScreen";

const id = getMessages("id");
const en = getMessages("en");

beforeEach(() => {
  usePrefs.setState(defaultPrefs());
});

afterEach(() => {
  cleanup();
  usePrefs.setState(defaultPrefs());
});

describe("TabBlockedScreen", () => {
  it("menampilkan judul, isi, dan tombol ambil alih saat blocked", async () => {
    const user = userEvent.setup();
    const onTakeover = vi.fn();
    render(
      <TabBlockedScreen
        state="blocked"
        busy={false}
        error={null}
        onTakeover={onTakeover}
      />,
    );

    expect(screen.getByTestId("layar-tab-terblokir")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: id.tabBlocked.title }),
    ).toBeInTheDocument();
    expect(screen.getByText(id.tabBlocked.body)).toBeInTheDocument();
    const button = screen.getByRole("button", { name: id.tabBlocked.takeover });
    expect(button).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await user.click(button);
    expect(onTakeover).toHaveBeenCalledTimes(1);
  });

  it("menonaktifkan tombol ambil alih saat sibuk", async () => {
    const user = userEvent.setup();
    const onTakeover = vi.fn();
    render(
      <TabBlockedScreen
        state="blocked"
        busy
        error={null}
        onTakeover={onTakeover}
      />,
    );

    const button = screen.getByRole("button", { name: id.tabBlocked.takeover });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(onTakeover).not.toHaveBeenCalled();
  });

  it("menampilkan pesan galat dengan role alert", () => {
    render(
      <TabBlockedScreen
        state="blocked"
        busy={false}
        error={id.tabBlocked.timeout}
        onTakeover={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(id.tabBlocked.timeout);
    expect(
      screen.getByRole("button", { name: id.tabBlocked.takeover }),
    ).toBeEnabled();
  });

  it("menyembunyikan tombol ambil alih dan menampilkan pesan tidak didukung saat unsupported", () => {
    render(
      <TabBlockedScreen
        state="unsupported"
        busy={false}
        error={null}
        onTakeover={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: id.tabBlocked.unsupported }),
    ).toBeInTheDocument();
    expect(screen.getByText(id.tabBlocked.unsupportedBody)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: id.tabBlocked.takeover }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("menampilkan layar diambil alih dengan tombol muat ulang tanpa ambil alih", async () => {
    const user = userEvent.setup();
    const onTakeover = vi.fn();
    const onReload = vi.fn();
    render(
      <TabBlockedScreen
        state="superseded"
        busy={false}
        error={id.tabBlocked.timeout}
        onTakeover={onTakeover}
        onReload={onReload}
      />,
    );

    expect(screen.getByTestId("layar-tab-terblokir")).toHaveAttribute(
      "data-state",
      "superseded",
    );
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: id.tabBlocked.supersededTitle,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(id.tabBlocked.supersededBody)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: id.tabBlocked.takeover }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const button = screen.getByRole("button", { name: id.tabBlocked.reload });
    expect(button).toHaveAttribute("data-testid", "tombol-muat-ulang");

    await user.click(button);
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(onTakeover).not.toHaveBeenCalled();
  });

  it("mengikuti bahasa Inggris untuk layar diambil alih", () => {
    usePrefs.getState().setLanguage("en");
    render(
      <TabBlockedScreen
        state="superseded"
        busy={false}
        error={null}
        onTakeover={vi.fn()}
        onReload={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: en.tabBlocked.supersededTitle,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: en.tabBlocked.reload }),
    ).toBeInTheDocument();
  });

  it("mengikuti bahasa Inggris saat preferensi bahasa berubah", () => {
    usePrefs.getState().setLanguage("en");
    render(
      <TabBlockedScreen
        state="blocked"
        busy={false}
        error={null}
        onTakeover={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: en.tabBlocked.title }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: en.tabBlocked.takeover }),
    ).toBeInTheDocument();
  });
});
