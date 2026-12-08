import { SUMBER_KONSOL, SUMBER_KONSOL_DEV, sumberDiizinkan } from "./console";

test("admin boleh semua sumber", () => {
  for (const s of ["sistem", "layanan:autore-jenkins", "build:tes-web", "app:tes-web"]) {
    expect(SUMBER_KONSOL.test(s)).toBe(true);
    expect(sumberDiizinkan("admin", s)).toBe(true);
  }
});

test("dev dan qa hanya build/app", () => {
  for (const role of ["dev", "qa"] as const) {
    expect(sumberDiizinkan(role, "build:tes-web")).toBe(true);
    expect(sumberDiizinkan(role, "app:tes-web")).toBe(true);
    expect(sumberDiizinkan(role, "sistem")).toBe(false);
    expect(sumberDiizinkan(role, "layanan:autore-jenkins")).toBe(false);
  }
});

test("login di luar whitelist tidak boleh apa pun", () => {
  expect(sumberDiizinkan(null, "build:tes-web")).toBe(false);
  expect(sumberDiizinkan(undefined, "sistem")).toBe(false);
});

test("bentuk tidak sah selalu ditolak", () => {
  expect(sumberDiizinkan("admin", "sh -c id")).toBe(false);
  expect(sumberDiizinkan("dev", "build:../etc")).toBe(false);
  expect(SUMBER_KONSOL_DEV.test("layanan:autore-jenkins")).toBe(false);
});
