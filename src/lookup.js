"use strict";

// Runs every requested query over the chosen transport, falling back to
// the next default resolver when one fails, and prints the results.

const dnsPacket = require("dns-packet");
const crypto = require("crypto");
const transports = require("./transports");
const { toRows, formatTime } = require("./format");

const DEFAULT_TIMEOUT = 5000;

const defaultPorts = { udp: 53, tcp: 53, tls: 853, https: 443 };

// Used when no resolver is given; tried in order until one answers.
const defaultServers = {
  udp: [{ host: "1.1.1.1" }, { host: "8.8.8.8" }],
  tcp: [{ host: "1.1.1.1" }, { host: "8.8.8.8" }],
  tls: [{ host: "1.1.1.1" }, { host: "8.8.8.8" }],
  https: [
    { host: "cloudflare-dns.com", path: "/dns-query" },
    { host: "dns.google", path: "/dns-query" },
  ],
};

const send = { udp: transports.udp, tcp: transports.tcp, tls: transports.dot, https: transports.doh };

const serverLabel = (protocol, server) =>
  protocol === "https"
    ? `${server.host}${server.port === 443 ? "" : `:${server.port}`}${server.path}`
    : `${server.host.includes(":") ? `[${server.host}]` : server.host}:${server.port}`;

const encodeQuery = (name, type, cls) =>
  dnsPacket.encode({
    type: "query",
    id: crypto.randomInt(1, 65535),
    flags: dnsPacket.RECURSION_DESIRED,
    questions: [{ type, name, class: cls }],
  });

const queryOne = async (protocol, server, name, type, cls, timeout) => {
  const started = process.hrtime.bigint();
  const query = encodeQuery(name, type, cls);
  let packet = dnsPacket.decode(await send[protocol](query, { ...server, timeout }));
  // A truncated UDP answer is incomplete: ask the same server over TCP
  // (RFC 7766 section 5).
  if (protocol === "udp" && packet.flags & dnsPacket.TRUNCATED_RESPONSE) {
    packet = dnsPacket.decode(await send.tcp(query, { ...server, timeout }));
  }
  const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
  return { packet, elapsed };
};

// Tries each resolver in `chain` in turn until one answers.
const resolve = async (protocol, chain, domain, type, opts) => {
  const errors = [];
  for (const server of chain) {
    const label = serverLabel(protocol, server);
    try {
      const { packet, elapsed } = await queryOne(protocol, server, domain, type, opts.networkClass, opts.timeout);
      if (packet.rcode !== "NOERROR") {
        console.error(`scriptdns: ${type} ${domain}: ${packet.rcode} from ${label}`);
      }
      return toRows(packet, { server: label, elapsed, showTime: opts.time });
    } catch (err) {
      errors.push(`${label}: ${err.message}`);
    }
  }
  console.error(`scriptdns: ${type} query for ${domain} failed\n  ${errors.join("\n  ")}`);
  return null;
};

// opts: { domains, types, protocol, servers: [{host, port, path}],
//         networkClass, json, time, timeout }
// Every domain is queried for every type. Resolvers given on the command
// line are each queried; the default resolvers are a fallback chain.
const lookup = async (opts) => {
  const { domains, types, protocol } = opts;
  const withDefaults = (s) => ({ path: "/dns-query", ...s, port: s.port || defaultPorts[protocol] });
  const chains = opts.servers.length
    ? opts.servers.map((s) => [withDefaults(s)])
    : [defaultServers[protocol].map(withDefaults)];
  const settings = { ...opts, timeout: opts.timeout || DEFAULT_TIMEOUT };

  const jobs = [];
  for (const domain of domains) {
    for (const type of types) {
      for (const chain of chains) jobs.push(resolve(protocol, chain, domain, type, settings));
    }
  }
  const results = await Promise.all(jobs);

  const rows = results.filter(Boolean).flat();
  if (rows.length) {
    if (opts.json) console.log(JSON.stringify(rows, null, 2));
    else console.table(rows.map((r) => ("time_ms" in r ? { ...r, time_ms: formatTime(r.time_ms) } : r)));
  }
  return !results.includes(null);
};

module.exports = { lookup, queryOne, encodeQuery, defaultServers };
