"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseArgs, ArgError } = require("../src/args");

test("domain with record types", () => {
  const o = parseArgs(["google.com", "A", "MX"]);
  assert.equal(o.domain, "google.com");
  assert.deepEqual(o.types, ["A", "MX"]);
});

test("resolver given with a scheme", () => {
  const o = parseArgs(["github.com", "@tcp://9.9.9.9", "NS"]);
  assert.equal(o.serverName, "9.9.9.9");
  assert.equal(o.dnsOver, 2);
});

test("reverse lookup of an IP", () => {
  assert.deepEqual(parseArgs(["8.8.8.8", "-r"]), { reverse: true, domain: "8.8.8.8" });
});

test("unknown parameters are rejected", () => {
  assert.throws(() => parseArgs(["google.com", "--nope"]), ArgError);
});

test("accepts any valid domain name", () => {
  const { normalizeDomain } = require("../src/args");
  for (const name of ["foo.technology", "localhost", "example.com.", "_dmarc.gmail.com", "a.b.c.d.io", "."]) {
    assert.ok(normalizeDomain(name), name);
  }
  assert.equal(normalizeDomain("bücher.de"), "xn--bcher-kva.de");
});

test("rejects invalid domain names", () => {
  const { normalizeDomain } = require("../src/args");
  for (const name of ["", "-bad.com", "bad-.com", "a..b", "x".repeat(64) + ".com", "has space.com"]) {
    assert.equal(normalizeDomain(name), null, name);
  }
  assert.throws(() => parseArgs(["has space.com"]), /Invalid domain name/);
});

test("reverse needs an IP address", () => {
  assert.throws(() => parseArgs(["google.com", "-r"]), /not an IP address/);
});
