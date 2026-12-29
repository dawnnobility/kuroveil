import { describe, expect, it } from "vitest";
import { backupFileName } from "./backup";

describe("backupFileName", () => {
  it("menyertakan tanggal dan waktu lokal", () => {
    expect(backupFileName(new Date(2026, 11, 29, 9, 5, 7))).toBe(
      "kuroveil-cadangan-20261229-090507.json",
    );
  });
});
