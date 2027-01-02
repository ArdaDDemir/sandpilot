import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedHostsFrom, isPublicAddress, parseAllowedHosts } from "./network-policy.js";

test("allowed hosts match exactly or below a wildcard", () => {
  const hosts = parseAllowedHosts("default, Example.com *.example.org");

  for (const host of ["github.com", "example.com", "EXAMPLE.com.", "a.b.example.org"]) {
    assert.equal(hosts?.includes(host), true, host);
  }

  for (const host of [
    "evil-example.com",
    "sub.example.com",
    "example.org",
    "evilexample.org",
    "github.com.evil.net",
    "127.0.0.1",
    ""
  ]) {
    assert.equal(hosts?.includes(host), false, host);
  }
});

test("an empty list means no limit, and a wrong entry is an error", () => {
  assert.equal(parseAllowedHosts(" , "), null);
  assert.equal(allowedHostsFrom([]).includes("github.com"), false);

  for (const value of ["https://example.com", "example.com:443", "*", "*.", "10.0.0.1", "a/b"]) {
    assert.throws(() => parseAllowedHosts(value), /SANDPILOT_WORKSPACE_ALLOWED_HOSTS/, value);
  }
});

test("private, local and embedded addresses are not public", () => {
  for (const address of ["140.82.121.4", "2606:50c0:8000::153"]) {
    assert.equal(isPublicAddress(address), true, address);
  }

  for (const address of [
    "0.0.0.0",
    "10.1.2.3",
    "100.100.100.100",
    "127.0.0.1",
    "169.254.169.254",
    "172.17.0.1",
    "192.168.1.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "64:ff9b::7f00:1",
    "2002:7f00:1::",
    "fd00::1",
    "fe80::1",
    "localhost",
    ""
  ]) {
    assert.equal(isPublicAddress(address), false, address);
  }
});
