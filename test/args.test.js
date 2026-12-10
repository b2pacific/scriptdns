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
