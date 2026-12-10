"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { loadConfig } = require("../src/config");
const { parseArgs } = require("../src/args");

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "scriptdns-test-"));
const writeConfig = (home, data) => {
  const dir = path.join(home, ".config", "scriptdns");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "config.json"), typeof data === "string" ? data : JSON.stringify(data));
};

test("no config file and no environment means no defaults", () => {
  assert.deepEqual(loadConfig([], {}, tmpHome()), { source: undefined });
});

test("the config file supplies defaults the command line can override", () => {
  const home = tmpHome();
  writeConfig(home, { nameserver: ["udp://9.9.9.9"], type: ["A", "AAAA"], timeout: "2s", short: true });
  const defaults = loadConfig([], {}, home);

  const o = parseArgs(["example.com"], defaults);
  assert.deepEqual(o.servers, [{ host: "9.9.9.9", port: 0 }]);
  assert.equal(o.protocol, "udp");
  assert.deepEqual(o.types, ["A", "AAAA"]);
  assert.equal(o.timeout, 2000);
  assert.equal(o.short, true);

  const cli = parseArgs(["example.com", "MX", "@tls://1.1.1.1", "--timeout=1s"], defaults);
  assert.deepEqual(cli.servers, [{ host: "1.1.1.1", port: 0 }]);
  assert.equal(cli.protocol, "tls");
  assert.deepEqual(cli.types, ["MX"]);
  assert.equal(cli.timeout, 1000);
});

test("a --protocol flag beats the scheme of a configured nameserver", () => {
  const o = parseArgs(["example.com", "--protocol=tcp"], { nameserver: "udp://9.9.9.9" });
  assert.equal(o.protocol, "tcp");
});

test("environment variables beat the config file", () => {
  const home = tmpHome();
  writeConfig(home, { protocol: "tls", color: true });
  const d = loadConfig([], { SCRIPTDNS_PROTOCOL: "udp", SCRIPTDNS_COLOR: "false", SCRIPTDNS_TYPE: "mx, txt" }, home);
  assert.equal(d.protocol, "udp");
  assert.equal(d.color, false);
  assert.deepEqual(d.type, ["mx", "txt"]);
});

test("--config and SCRIPTDNS_CONFIG pick the file", () => {
  const home = tmpHome();
  const file = path.join(home, "custom.json");
  fs.writeFileSync(file, JSON.stringify({ json: true }));
  assert.equal(loadConfig(["example.com", "--config", file], {}, home).json, true);
  assert.equal(loadConfig([`--config=${file}`], {}, home).json, true);
  assert.equal(loadConfig([], { SCRIPTDNS_CONFIG: file }, home).json, true);
  assert.equal(parseArgs(["example.com", "--config", file]).domains[0], "example.com");
});

test("mistakes in the config are reported with where they came from", () => {
  const home = tmpHome();
  writeConfig(home, "{ nope");
  assert.throws(() => loadConfig([], {}, home), /not valid JSON/);
  writeConfig(home, { colour: true });
  assert.throws(() => loadConfig([], {}, home), /unknown setting "colour"/);
  writeConfig(home, { json: "yes" });
  assert.throws(() => loadConfig([], {}, home), /must be true or false/);
  writeConfig(home, { protocol: "quic" });
  assert.throws(() => parseArgs(["example.com"], loadConfig([], {}, home)), /Invalid protocol: quic \(.*\) \(from .*config\.json\)/);
  assert.throws(() => loadConfig([], { SCRIPTDNS_JSON: "maybe" }, home), /SCRIPTDNS_JSON must be true or false/);
});
