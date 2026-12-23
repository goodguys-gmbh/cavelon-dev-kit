import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

type DependencyGroups = Partial<Record<
  "dependencies" | "devDependencies" | "optionalDependencies" | "peerDependencies",
  Record<string, string>
>>;

it("keeps the lockfile's root dependency groups in sync with package.json", () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as DependencyGroups;
  const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8")) as {
    packages: Record<string, DependencyGroups>;
  };

  for (const group of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const) {
    expect(lock.packages[""]?.[group], group).toEqual(manifest[group]);
  }
});
