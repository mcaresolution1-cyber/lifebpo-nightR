import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ROLE_LABEL } from "@teamhub/core/permissions";
import { describe, expect, it } from "vitest";
import { asLocale, dirOf, missingKeys, translator } from "./core";
import { ur } from "./ur";

const root = fileURLToPath(new URL("../../", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" || name.startsWith(".") ? [] : sources(path);
    return /\.tsx?$/.test(name) && !name.endsWith(".test.ts") ? [path] : [];
  });
}

/** Every literal passed to t(), tRef.current() or msg() in the app. */
function usedKeys(): string[] {
  const keys = new Set<string>();
  const call = /\b(?:t|tRef\.current|msg)\(\s*"((?:[^"\\]|\\.)*)"/g;
  for (const file of ["app", "components", "lib"].flatMap((d) => sources(join(root, d)))) {
    for (const m of readFileSync(file, "utf8").matchAll(call)) keys.add(m[1]!.replace(/\\"/g, '"'));
  }
  return [...keys];
}

describe("translations", () => {
  it("fills placeholders and falls back to English", () => {
    const t = translator("ur");
    expect(t("{n} unread", { n: 3 })).toBe("3 بغیر پڑھے");
    expect(t("A string nobody translated")).toBe("A string nobody translated");
    expect(translator("en")("Welcome, {name}", { name: "Ana" })).toBe("Welcome, Ana");
  });

  it("knows which languages read right to left", () => {
    expect(dirOf("ur")).toBe("rtl");
    expect(dirOf("en")).toBe("ltr");
    expect(asLocale("fr")).toBe("en");
  });

  it("has Urdu for every string the app translates", () => {
    const keys = [...usedKeys(), ...Object.values(ROLE_LABEL)];
    expect(keys.length).toBeGreaterThan(250);
    expect(missingKeys("ur", keys)).toEqual([]);
  });

  it("keeps every placeholder in the Urdu text", () => {
    const broken = Object.entries(ur).filter(([en, text]) => {
      const names = (s: string) =>
        [...s.matchAll(/\{(\w+)\}/g)]
          .map((m) => m[1])
          .sort()
          .join();
      return names(en) !== names(text);
    });
    expect(broken).toEqual([]);
  });
});
