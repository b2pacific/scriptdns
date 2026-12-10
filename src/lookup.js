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

// opts: { domain, types, protocol, server: {host, port, path} | null,
//         networkClass, queries }
const lookup = async (opts) => {
  const { domain, types, protocol, networkClass, queries } = opts;
  const timeout = opts.timeout || DEFAULT_TIMEOUT;
  const servers = (opts.server ? [opts.server] : defaultServers[protocol]).map((s) => ({
    path: "/dns-query",
    ...s,
    port: s.port || defaultPorts[protocol],
  }));

  let failed = false;
  const results = await Promise.all(
    types.map(async (type) => {
      const errors = [];
      for (const server of servers) {
        try {
          const { packet, elapsed } = await queryOne(protocol, server, domain, type, networkClass, timeout);
          if (packet.rcode !== "NOERROR") {
            console.error(`scriptdns: ${type} ${domain}: ${packet.rcode} from ${serverLabel(protocol, server)}`);
          }
          return toRows(packet, { server: serverLabel(protocol, server), elapsed, showTime: queries["--time"] });
        } catch (err) {
          errors.push(`${serverLabel(protocol, server)}: ${err.message}`);
        }
      }
      failed = true;
      console.error(`scriptdns: ${type} query for ${domain} failed\n  ${errors.join("\n  ")}`);
      return [];
    })
  );

  const rows = results.flat();
  if (rows.length) {
    if (queries["--json"]) console.log(JSON.stringify(rows, null, 2));
    else console.table(rows.map((r) => ("time" in r ? { ...r, time: formatTime(r.time) } : r)));
  }
  return !failed;
};

module.exports = { lookup, queryOne, encodeQuery, defaultServers };
