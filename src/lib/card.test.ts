import { describe, expect, it } from "vitest";
import { groupCardNumber } from "./card";

describe("groupCardNumber", () => {
  it("mengelompokkan 16 digit per 4 dengan spasi", () => {
    expect(groupCardNumber("4111111111111111")).toBe("4111 1111 1111 1111");
  });

  it("mengelompokkan 15 digit dengan sisa di akhir", () => {
    expect(groupCardNumber("411111111111111")).toBe("4111 1111 1111 111");
  });

  it("mengelompokkan 19 digit dengan sisa di akhir", () => {
    expect(groupCardNumber("4111111111111111111")).toBe(
      "4111 1111 1111 1111 111",
    );
  });

  it("tidak mengubah karakter non-digit dan spasi yang sudah ada", () => {
    expect(groupCardNumber("4111 1111 1111 1111")).toBe(
      "4111 1111 1111 1111",
    );
    expect(groupCardNumber("4111-1111-1111-1111")).toBe(
      "4111-1111-1111-1111",
    );
    expect(groupCardNumber("4111/1111")).toBe("4111/1111");
  });

  it("mengembalikan string kosong dan string pendek apa adanya", () => {
    expect(groupCardNumber("")).toBe("");
    expect(groupCardNumber("123")).toBe("123");
    expect(groupCardNumber("4111")).toBe("4111");
  });
});
