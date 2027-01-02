import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedHostsFrom, canBeAllowed, choiceFrom, withHost } from "./allowed-hosts-model";

test("a list is shown and sent without changes", () => {
  const list = ["default", "example.com", "*.example.org"];

  assert.deepEqual(choiceFrom(list), {
    includesDefaults: true,
    text: "example.com\n*.example.org"
  });
  assert.deepEqual(allowedHostsFrom(choiceFrom(list)), list);
  assert.deepEqual(
    allowedHostsFrom({ includesDefaults: false, text: " example.com, a.test\n\n" }),
    ["example.com", "a.test"]
  );
});

test("a blocked host is added once, and an address is not offered", () => {
  const choice = withHost({ includesDefaults: true, text: "example.com" }, "cdn.test");

  assert.equal(choice.text, "example.com\ncdn.test");
  assert.equal(withHost(choice, "cdn.test"), choice);
  assert.equal(canBeAllowed("cdn.test"), true);
  assert.equal(canBeAllowed("203.0.113.5"), false);
  assert.equal(canBeAllowed("2001:db8::1"), false);
});
