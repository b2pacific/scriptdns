"use strict";

// Runs every requested query over the chosen transport, falling back to
// the next default resolver when one fails, and prints the results.

const dnsPacket = require("dns-packet");
const crypto = require("crypto");
const transports = require("./transports");
const { toRows } = require("./format");
const { print } = require("./output");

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

// Every query carries an EDNS(0) OPT record advertising a 1232-byte UDP
// buffer (the DNS Flag Day 2020 value), which avoids most truncation.
// `edns` sets header bits and options: { rd, ad, cd, dnssec, nsid, ecs }.
const UDP_PAYLOAD_SIZE = 1232;
const AD_BIT = 1 << 5;
const CD_BIT = 1 << 4;

const encodeQuery = (name, type, cls, edns = {}) => {
  let flags = edns.rd === false ? 0 : dnsPacket.RECURSION_DESIRED;
  if (edns.ad) flags |= AD_BIT;
  if (edns.cd) flags |= CD_BIT;
  const options = [];
  if (edns.nsid) options.push({ code: "NSID", data: Buffer.alloc(0) });
  if (edns.ecs) {
    options.push({
      code: "CLIENT_SUBNET",
      family: edns.ecs.family,
      sourcePrefixLength: edns.ecs.prefix,
      ip: edns.ecs.ip,
    });
  }
  return dnsPacket.encode({
    type: "query",
    id: crypto.randomInt(1, 65535),
    flags,
    questions: [{ type, name, class: cls }],
    additionals: [
      {
        type: "OPT",
        name: ".",
        udpPayloadSize: UDP_PAYLOAD_SIZE,
        flags: edns.dnssec ? dnsPacket.DNSSEC_OK : 0,
        options,
      },
    ],
  });
};

// Extended DNS Error codes, RFC 8914 section 4.
const edeNames = [
  "Other", "Unsupported DNSKEY Algorithm", "Unsupported DS Digest Type", "Stale Answer",
  "Forged Answer", "DNSSEC Indeterminate", "DNSSEC Bogus", "Signature Expired",
  "Signature Not Yet Valid", "DNSKEY Missing", "RRSIGs Missing", "No Zone Key Bit Set",
  "NSEC Missing", "Cached Error", "Not Ready", "Blocked", "Censored", "Filtered",
  "Prohibited", "Stale NXDOMAIN Answer", "Not Authoritative", "Not Supported",
  "No Reachable Authority", "Network Error", "Invalid Data",
];

const printable = (buf) => (/^[\x20-\x7e]*$/.test(buf.toString("latin1")) ? buf.toString("latin1") : buf.toString("hex"));

// Notes about a response worth showing next to its records: the server's
// NSID and any Extended DNS Errors.
const responseNotes = (packet) => {
  const opt = (packet.additionals || []).find((rr) => rr.type === "OPT");
  if (!opt) return [];
  const notes = [];
  for (const option of opt.options || []) {
    if (option.code === 3) notes.push(`NSID "${printable(option.data)}"`);
    if (option.code === 15 && option.data.length >= 2) {
      const code = option.data.readUInt16BE(0);
      const text = option.data.subarray(2).toString("utf8");
      notes.push(`EDE ${code} (${edeNames[code] || "Unknown"})${text ? `: ${text}` : ""}`);
    }
  }
  return notes;
};

const queryOne = async (protocol, server, name, type, cls, timeout, edns) => {
  const started = process.hrtime.bigint();
  const query = encodeQuery(name, type, cls, edns);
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
      const { packet, elapsed } = await queryOne(protocol, server, domain, type, opts.networkClass, opts.timeout, opts.edns);
      const notes = responseNotes(packet);
      if (packet.rcode !== "NOERROR") notes.unshift(packet.rcode);
      if (notes.length) console.error(`scriptdns: ${type} ${domain}: ${notes.join(", ")} from ${label}`);
      return toRows(packet, { server: label, elapsed, showTime: opts.time });
    } catch (err) {
      errors.push(`${label}: ${err.message}`);
    }
  }
  console.error(`scriptdns: ${type} query for ${domain} failed\n  ${errors.join("\n  ")}`);
  return null;
};

// opts: { domains, types, protocol, servers: [{host, port, path, protocol}],
//         networkClass, json, time, timeout, edns }
// Every domain is queried for every type. Resolvers given on the command
// line are each queried over their own protocol; the default resolvers,
// over opts.protocol, are a fallback chain.
const lookup = async (opts) => {
  const { domains, types } = opts;
  const withDefaults = (s, protocol) => ({ path: "/dns-query", ...s, port: s.port || defaultPorts[protocol] });
  const chains = opts.servers.length
    ? opts.servers.map((s) => ({ protocol: s.protocol, servers: [withDefaults(s, s.protocol)] }))
    : [{ protocol: opts.protocol, servers: defaultServers[opts.protocol].map((s) => withDefaults(s, opts.protocol)) }];
  const settings = { ...opts, timeout: opts.timeout || DEFAULT_TIMEOUT };

  const jobs = [];
  for (const domain of domains) {
    for (const type of types) {
      for (const chain of chains) jobs.push(resolve(chain.protocol, chain.servers, domain, type, settings));
    }
  }
  const results = await Promise.all(jobs);

  print(results.filter(Boolean).flat(), opts);
  return !results.includes(null);
};

module.exports = { lookup, queryOne, DEFAULT_TIMEOUT, encodeQuery, responseNotes, defaultServers };
