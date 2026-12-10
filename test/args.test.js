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
  assert.deepEqual(o.server, { host: "9.9.9.9", port: 0 });
  assert.equal(o.protocol, "tcp");
});

test("reverse lookup is a PTR query that keeps the other options", () => {
  const o = parseArgs(["8.8.4.4", "-r", "@udp://9.9.9.9", "--json"]);
  assert.equal(o.domain, "4.4.8.8.in-addr.arpa");
  assert.deepEqual(o.types, ["PTR"]);
  assert.equal(o.protocol, "udp");
  assert.equal(o.queries["--json"], 1);
});

test("PTR names for IPv6", () => {
  const { ptrName } = require("../src/args");
  assert.equal(
    ptrName("2001:db8::567:89ab"),
    "b.a.9.8.7.6.5.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa"
  );
  assert.equal(ptrName("::ffff:192.0.2.1"), "1.0.2.0.0.0.0.c.f.f.f.f.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.ip6.arpa");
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

test("resolver ports are parsed", () => {
  const { parseServer } = require("../src/args");
  assert.deepEqual(parseServer("@udp://1.1.1.1:5353"), { protocol: "udp", server: { host: "1.1.1.1", port: 5353 } });
  assert.deepEqual(parseServer("@udp://1.1.1.1"), { protocol: "udp", server: { host: "1.1.1.1", port: 0 } });
  assert.deepEqual(parseServer("@tcp://9.9.9.9:80"), { protocol: "tcp", server: { host: "9.9.9.9", port: 80 } });
  assert.deepEqual(parseServer("@tcp://[2606:4700:4700::1111]:53"), { protocol: "tcp", server: { host: "2606:4700:4700::1111", port: 53 } });
  assert.deepEqual(parseServer("@udp://[::1]"), { protocol: "udp", server: { host: "::1", port: 0 } });
  assert.deepEqual(parseServer("@9.9.9.9"), { protocol: null, server: { host: "9.9.9.9", port: 0 } });
});

test("DoH resolvers keep their path and default to /dns-query", () => {
  const { parseServer } = require("../src/args");
  assert.deepEqual(parseServer("@https://dns.quad9.net:8443/dns-query").server, { host: "dns.quad9.net", port: 8443, path: "/dns-query" });
  assert.equal(parseServer("@https://cloudflare-dns.com").server.path, "/dns-query");
});

test("bad resolvers are rejected", () => {
  const { parseServer } = require("../src/args");
  assert.throws(() => parseServer("@quic://1.1.1.1"), /Unknown resolver scheme/);
  assert.throws(() => parseServer("@udp://1.1.1.1:abc"), /port/);
  assert.throws(() => parseServer("@udp://1.1.1.1:70000"), ArgError);
});

test("record types are case-insensitive, de-duplicated and not limited to eight", () => {
  assert.deepEqual(parseArgs(["example.com", "mx", "Txt", "MX"]).types, ["MX", "TXT"]);
  assert.deepEqual(parseArgs(["_sip._tcp.example.com", "SRV", "caa", "ptr", "ds"]).types, ["SRV", "CAA", "PTR", "DS"]);
});

test("--class and -c set the class, case-insensitively", () => {
  assert.equal(parseArgs(["example.com", "--class=IN"]).networkClass, "IN");
  assert.equal(parseArgs(["example.com", "-c=ch"]).networkClass, "CH");
  assert.throws(() => parseArgs(["example.com", "--class=XX"]), /Invalid class/);
});

test("--protocol and -ptl pick the transport", () => {
  assert.equal(parseArgs(["example.com", "--protocol=UDP"]).protocol, "udp");
  assert.equal(parseArgs(["example.com", "-ptl=tls"]).protocol, "tls");
  assert.equal(parseArgs(["example.com", "@9.9.9.9", "--protocol=udp"]).protocol, "udp");
  assert.equal(parseArgs(["example.com"]).protocol, "https");
  assert.throws(() => parseArgs(["example.com", "--protocol=quic"]), /Invalid protocol/);
});
