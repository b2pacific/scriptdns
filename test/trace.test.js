"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dnsPacket = require("dns-packet");
const { nextStep, within } = require("../src/trace");

const response = (fields) => dnsPacket.decode(dnsPacket.encode({ type: "response", questions: [{ type: "A", name: "www.example.com" }], ...fields }));

test("a referral lists the child zone's servers with their glue", () => {
  const step = nextStep(response({
    authorities: [
      { type: "NS", name: "com", ttl: 172800, data: "a.gtld-servers.net" },
      { type: "NS", name: "com", ttl: 172800, data: "b.gtld-servers.net" },
    ],
    additionals: [{ type: "A", name: "a.gtld-servers.net", ttl: 172800, data: "192.5.6.30" }],
  }));
  assert.deepEqual(step, {
    kind: "referral",
    zone: "com",
    servers: [
      { name: "a.gtld-servers.net", ips: ["192.5.6.30"] },
      { name: "b.gtld-servers.net", ips: [] },
    ],
  });
});

test("answers, NXDOMAIN and NODATA end the trace", () => {
  assert.equal(nextStep(response({ answers: [{ type: "A", name: "www.example.com", ttl: 60, data: "192.0.2.1" }] })).kind, "answer");
  assert.equal(nextStep(response({ rcode: "NXDOMAIN" })).kind, "final");
  assert.equal(nextStep(response({ authorities: [{ type: "SOA", name: "example.com", ttl: 60, data: { mname: "ns", rname: "host", serial: 1, refresh: 1, retry: 1, expire: 1, minimum: 1 } }] })).kind, "final");
});

test("zone containment", () => {
  assert.ok(within("www.example.com", "."));
  assert.ok(within("www.example.com", "com"));
  assert.ok(within("www.example.com", "example.com."));
  assert.ok(!within("www.example.com", "ample.com"));
  assert.ok(!within("example.org", "com"));
});
