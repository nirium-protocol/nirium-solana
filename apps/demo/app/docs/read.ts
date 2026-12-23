import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EXAMPLES, type Example } from "@/lib/docs.ts";

/** The example files the pages show. Read once, at build time: the pages are static. */
export function readExamples(): Record<Example, string> {
  const dir = join(process.cwd(), "../../solana/sdk/examples/docs");
  return Object.fromEntries(EXAMPLES.map((e) => [e, readFileSync(join(dir, `${e}.mjs`), "utf8").replace(/\r\n/g, "\n").trimEnd()])) as Record<Example, string>;
}
