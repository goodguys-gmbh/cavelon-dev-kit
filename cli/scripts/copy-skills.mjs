// Bundle the plugin's skills into the package, so `cavelon init --agents` can
// write them into a solution: ../plugin/skills/ → dist/skills/. The repository's
// LICENSE goes along (dist/LICENSE): npm packs only files below cli/.
import { copyFileSync, cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.resolve(cli, "..", "plugin", "skills");
const target = path.join(cli, "dist", "skills");
if (!existsSync(source)) throw new Error(`No skills at ${source}.`);
// Marketplace clients install plugin/ directly from Git, without a build.
const references = "cavelon-authoring/references";
const guide = path.join(source, references, "document-processing.md");
const generated = "<!-- Generated from docs/document-processing.md by npm run build in cli/. -->\n" +
  readFileSync(path.resolve(cli, "..", "docs", "document-processing.md"), "utf8")
    .replaceAll(`../plugin/skills/${references}/kb-orders.md`, "kb-orders.md");
if (!existsSync(guide) || readFileSync(guide, "utf8") !== generated) {
  if (process.env.CI) throw new Error(`plugin/skills/${references}/document-processing.md differs from docs/document-processing.md. Run npm run build locally in cli/ and commit the generated guide.`);
  writeFileSync(guide, generated);
}
rmSync(target, { recursive: true, force: true });
cpSync(source, target, { recursive: true });
copyFileSync(path.resolve(cli, "..", "LICENSE"), path.join(cli, "dist", "LICENSE"));
