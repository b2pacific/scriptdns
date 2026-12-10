"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { renderTable, useColour, print } = require("../src/output");

const rows = [
  { name: "example.com", type: "A", class: "IN", ttl: 60, address: "192.0.2.1", nameserver: "1.1.1.1:53", section: "answer", query_type: "A", time_ms: 12.3 },
  { name: "example.com", type: "MX", class: "IN", ttl: 300, address: "10 mx.example.com", nameserver: "1.1.1.1:53", section: "answer", query_type: "MX", time_ms: 8 },
];

test("table is aligned, with no index column or quotes", () => {
  assert.equal(
    renderTable(rows, { colour: false, time: false }),
    [
      "NAME         TYPE  CLASS  TTL   ADDRESS            NAMESERVER",
      "example.com  A     IN     60s   192.0.2.1          1.1.1.1:53",
      "example.com  MX    IN     300s  10 mx.example.com  1.1.1.1:53",
    ].join("\n")
  );
});

test("--time adds a TIME column", () => {
  const lines = renderTable(rows, { colour: false, time: true }).split("\n");
  assert.match(lines[0], /NAMESERVER  TIME$/);
  assert.match(lines[1], /12ms$/);
  assert.match(lines[2], /8\.0ms$/);
});

test("colour follows the terminal, NO_COLOR and the flags", () => {
  assert.equal(useColour(undefined, { isTTY: true }, {}), true);
  assert.equal(useColour(undefined, { isTTY: false }, {}), false);
  assert.equal(useColour(undefined, { isTTY: true }, { NO_COLOR: "1" }), false);
  assert.equal(useColour(true, { isTTY: false }, { NO_COLOR: "1" }), true);
  assert.equal(useColour(false, { isTTY: true }, {}), false);
});

test("colour codes do not break the alignment", () => {
  const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
  assert.equal(strip(renderTable(rows, { colour: true, time: false })), renderTable(rows, { colour: false, time: false }));
});

test("--json prints [] when there is no answer", () => {
  let out = "";
  print([], { json: true }, { write: (s) => (out += s) });
  assert.equal(out, "[]\n");
});

test("--short prints only answer data, one per line", () => {
  let out = "";
  const authority = { ...rows[0], type: "SOA", address: "ns. host. 1 2 3 4 5", section: "authority" };
  print([...rows, authority], { short: true }, { write: (s) => (out += s) });
  assert.equal(out, "192.0.2.1\n10 mx.example.com\n");
});
