import { expect } from "vitest";

/** Match a confirmation line while ignoring the temporary directory and token. */
export function changeCommand(words: string) {
  const escaped = words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return expect.stringMatching(new RegExp(`cavelon ${escaped}[^\\n]*--confirm (?:[0-9a-f]{12}|pv_[^\\s]+)`));
}
