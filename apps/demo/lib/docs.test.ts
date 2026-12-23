import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import * as library from "nirium-solana";
import { DOCS, EXAMPLES, type Block, type Docs } from "./docs.ts";

const dir = new URL("../../../solana/sdk/examples/docs/", import.meta.url);
const read = (e: string) => readFileSync(new URL(`${e}.mjs`, dir), "utf8");
const shape = (d: Docs) => d.sections.map((s) => [s.id, s.blocks.map((b: Block) => ("file" in b ? b.file : "cmd" in b ? b.cmd : "js" in b ? b.js : "table" in b ? b.table.rows.length : "list" in b ? b.list.length : Object.keys(b)[0]))]);

test("docs: Spanish and English have the same sections, code and rows", () => {
  assert.deepEqual(shape(DOCS.es), shape(DOCS.en));
});

test("docs: every example file is on the page, and the page has no missing one", () => {
  assert.deepEqual(readdirSync(dir).sort(), EXAMPLES.map((e) => `${e}.mjs`).sort());
  const shown = DOCS.en.sections.flatMap((s) => s.blocks.flatMap((b) => ("file" in b ? [b.file] : [])));
  assert.deepEqual([...shown].sort(), [...EXAMPLES].sort());
});

test("docs: everything the code imports from nirium-solana exists", () => {
  const snippets = DOCS.en.sections.flatMap((s) => s.blocks.flatMap((b) => ("js" in b ? [b.js] : [])));
  for (const src of [...EXAMPLES.map(read), ...snippets]) {
    for (const [, names] of src.matchAll(/import \{([^}]+)\} from "nirium-solana[^"]*"/g)) {
      for (const n of names.split(",").map((x) => x.trim())) assert.ok(n in library, `${n} is not exported`);
    }
  }
});

test("docs: links to files of this repo point to files that exist", () => {
  const root = new URL("../../../", import.meta.url);
  for (const [, path] of JSON.stringify(DOCS).matchAll(/nirium-solana\/(?:blob\/|tree\/)?main\/([^)\s"\\]+)/g)) assert.ok(existsSync(new URL(path, root)), path);
});
