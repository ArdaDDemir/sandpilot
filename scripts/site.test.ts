import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";

const repository = "https://github.com/ArdaDDemir/sandpilot";
const pagesUrl = "https://ardaddemir.github.io/sandpilot/";
const page = readFileSync("site/index.html", "utf8");
const readme = readFileSync("README.md", "utf8");
const addresses = [...page.matchAll(/(?:href|content)="([^"]+)"/g)].map(
  ([, address = ""]) => address
);

const headingIds = (markdown: string) =>
  [...markdown.matchAll(/^#+ (.+)$/gm)].map(([, heading = ""]) =>
    heading
      .toLowerCase()
      .replace(/[^\p{L}\p{N} _-]/gu, "")
      .replaceAll(" ", "-")
  );

test("the site only loads its own files, and they exist", () => {
  const sources = [
    ...[...page.matchAll(/<(?:script|img|source|video|link)\b[^>]*?(?:src|poster|href)="([^"]+)"/gs)].map(
      ([, address = ""]) => address
    ),
    ...[...readFileSync("site/style.css", "utf8").matchAll(/url\("([^"]+)"\)/g)].map(
      ([, address = ""]) => address
    ),
    ...addresses.filter((address) => address.startsWith(pagesUrl))
  ];

  assert.ok(sources.length > 8);

  for (const source of sources) {
    const path = source.replace(pagesUrl, "");
    assert.doesNotMatch(path, /^(?:https?:)?\/\//, `${source} is on another host`);
    assert.ok(existsSync(`site/${path}`), `site/${path} does not exist`);
  }
});

test("links on the site lead to sections, and to files of the repository", () => {
  for (const address of addresses) {
    if (/^#[a-z]+$/.test(address)) {
      assert.ok(page.includes(`id="${address.slice(1)}"`), `${address} does not exist`);
    }

    const [, path, hash] =
      address.match(new RegExp(`^${repository}/(?:blob|tree)/main/([^#]+)#?(.*)$`)) ?? [];

    if (path) {
      assert.ok(existsSync(path), `${path} does not exist`);
      assert.ok(!hash || headingIds(readFileSync(path, "utf8")).includes(hash), address);
    }
  }
});

test("the commands on the site are the ones in the README", () => {
  const blocks = [...page.matchAll(/<pre[^>]*><code>(.*?)<\/code><\/pre>/gs)];
  assert.equal(blocks.length, 2);

  for (const [, commands = ""] of blocks) {
    assert.ok(readme.includes(commands), commands);
  }
});

test("the demo stays small enough for the repository", () => {
  assert.ok(statSync("site/demo.mp4").size < 6_000_000);
  assert.ok(statSync("docs/assets/demo/demo.webp").size < 3_600_000);
});
