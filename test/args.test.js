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

test("resolver ports are parsed", () => {
  const { parseServer } = require("../src/args");
  assert.deepEqual(parseServer("@udp://1.1.1.1:5353"), { dnsOver: 3, serverName: "1.1.1.1", port: 5353 });
  assert.deepEqual(parseServer("@udp://1.1.1.1"), { dnsOver: 3, serverName: "1.1.1.1", port: 0 });
  assert.deepEqual(parseServer("@tcp://9.9.9.9:80"), { dnsOver: 2, serverName: "9.9.9.9", port: 80 });
  assert.deepEqual(parseServer("@tcp://[2606:4700:4700::1111]:53"), { dnsOver: 2, serverName: "2606:4700:4700::1111", port: 53 });
  assert.deepEqual(parseServer("@udp://[::1]"), { dnsOver: 3, serverName: "::1", port: 0 });
  assert.deepEqual(parseServer("@9.9.9.9"), { dnsOver: 2, serverName: "9.9.9.9", port: 0 });
});

test("DoH resolvers keep their path and default to /dns-query", () => {
  const { parseServer } = require("../src/args");
  assert.deepEqual(parseServer("@https://dns.quad9.net:8443/dns-query"), { dnsOver: 1, serverName: "dns.quad9.net/dns-query", port: 8443 });
  assert.equal(parseServer("@https://cloudflare-dns.com").serverName, "cloudflare-dns.com/dns-query");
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
  assert.equal(parseArgs(["example.com", "--protocol=UDP"]).dnsOver, 3);
  assert.equal(parseArgs(["example.com", "-ptl=tls"]).dnsOver, 0);
  assert.throws(() => parseArgs(["example.com", "--protocol=quic"]), /Invalid protocol/);
});
