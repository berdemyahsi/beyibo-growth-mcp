import { openapi } from "../worker/openapi.mjs";
export { openapi };
if (typeof process !== "undefined" && process.argv?.[1] &&
    (await import("node:url")).pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { writeFile } = await import("node:fs/promises");
  await writeFile(new URL("../docs/openapi.json", import.meta.url), JSON.stringify(openapi(), null, 2)+"\n");
  console.log("Generated docs/openapi.json");
}
