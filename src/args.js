"use strict";

// Turns the command-line arguments into a plain options object, so the
// parsing rules can be tested without touching the network.

const net = require("net");
const url = require("url");

const allTypes = ["AAAA", "A", "MX", "NS", "CNAME", "TXT", "SOA", "DNAME"];

// Every record type dns-packet can encode in a question. Meta types that
// need a different protocol flow (OPT, TSIG, TKEY, AXFR, IXFR) are left out.
const queryTypes = [
  "A", "AAAA", "AFSDB", "ANY", "APL", "CAA", "CDNSKEY", "CDS", "CERT",
  "CNAME", "DHCID", "DLV", "DNAME", "DNSKEY", "DS", "HINFO", "HIP",
  "IPSECKEY", "KEY", "KX", "LOC", "MX", "NAPTR", "NS", "NSEC", "NSEC3",
  "NSEC3PARAM", "NULL", "PTR", "RP", "RRSIG", "SIG", "SOA", "SPF", "SRV",
  "SSHFP", "TA", "TLSA", "TXT",
];

// Accepted protocol names and the transport each one selects.
// https_wireformat is kept as an alias: every DoH query is wire format now.
const serverType = {
  tls: "tls",
  https: "https",
  tcp: "tcp",
  udp: "udp",
  https_wireformat: "https",
};

const classes = ["IN", "CH", "HS", "CS", "ANY"];

class ArgError extends Error {}

// Returns the domain in ASCII (punycode) form, or null if it is not a
// valid DNS name. Any TLD length, single labels (localhost), a trailing
// dot, underscores (_dmarc.example.com) and IDNs are all accepted.
const normalizeDomain = (name) => {
  if (name === ".") return name;
  const ascii = url.domainToASCII(name.replace(/\.$/, ""));
  if (!ascii || ascii.length > 253) return null;
  const label = /^(?!-)[a-z0-9_-]{1,63}(?<!-)$/i;
  return ascii.split(".").every((l) => label.test(l)) ? ascii : null;
};

// Parses a resolver given as @[scheme://]host[:port][/path]. IPv6
// addresses go in brackets: @udp://[2606:4700:4700::1111]:53.
// Returns { protocol, server: { host, port, path } }. protocol is null when
// no scheme is given; port is 0 when not given so the transport's default
// applies; path is only set for DoH.
// Builds the PTR name for an IP: 8.8.4.4 -> 4.4.8.8.in-addr.arpa, and the
// 32 reversed nibbles under ip6.arpa for IPv6.
const ptrName = (ip) => {
  if (net.isIPv4(ip)) return `${ip.split(".").reverse().join(".")}.in-addr.arpa`;
  let addr = ip.replace(/%.*$/, "");
  const v4 = addr.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const [a, b, c, d] = v4[1].split(".").map(Number);
    addr = addr.replace(v4[1], `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`);
  }
  const [head, tail = ""] = addr.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = addr.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  const nibbles = groups.map((g) => g.padStart(4, "0")).join("");
  return `${nibbles.split("").reverse().join(".")}.ip6.arpa`;
};

const parseServer = (arg) => {
  let spec = arg.slice(1);
  let scheme = null;
  const sep = spec.indexOf("://");
  if (sep !== -1) {
    scheme = spec.slice(0, sep).toLowerCase();
    spec = spec.slice(sep + 3);
  }
  if (scheme !== null && !(scheme in serverType)) throw new ArgError(`Unknown resolver scheme: ${scheme}`);

  const m = spec.match(/^(\[[^\]]+\]|[^:/[\]]+)(?::([^/]*))?(\/.*)?$/);
  if (!m) throw new ArgError(`Invalid resolver address: ${arg}`);
  const [, rawHost, rawPort, path] = m;

  let port = 0;
  if (rawPort !== undefined) {
    port = /^\d+$/.test(rawPort) ? Number(rawPort) : NaN;
    if (!(port >= 1 && port <= 65535)) throw new ArgError(`Invalid resolver port in ${arg}`);
  }

  const server = { host: rawHost.replace(/^\[|\]$/g, ""), port };
  const protocol = scheme && serverType[scheme];
  if (protocol === "https") server.path = path && path !== "/" ? path : "/dns-query";
  return { protocol, server };
};

const parseArgs = (argv) => {
  const hostName = argv[0];

  if (!hostName || hostName === "help") return { help: true };

  // A reverse lookup is a PTR query for the address's in-addr.arpa or
  // ip6.arpa name, sent like any other query.
  const reverse = argv.includes("-r") || argv.includes("--reverse");
  let domain;
  if (reverse) {
    if (!net.isIP(hostName)) throw new ArgError(`${hostName} is not an IP address`);
    domain = ptrName(hostName);
  } else {
    domain = normalizeDomain(hostName);
    if (!domain) throw new ArgError(`Invalid domain name: ${hostName}`);
  }

  const queries = {
    "--time": 0,
    "--json": 0,
  };
  let types = [];
  // The last explicit protocol wins, whether it came from a resolver's
  // scheme or from --protocol. A resolver without a scheme means TCP.
  let protocol = null,
    server = null,
    network_class = "IN";

  for (let i = 1; i < argv.length; ++i) {
    const arg = argv[i];
    if (queryTypes.includes(arg.toUpperCase())) {
      const type = arg.toUpperCase();
      if (!types.includes(type)) types.push(type);
    } else if (arg[0] === "@") {
      const parsed = parseServer(arg);
      server = parsed.server;
      if (parsed.protocol) protocol = parsed.protocol;
    } else if (arg === "-r" || arg === "--reverse") {
      // handled above
    } else if (arg in queries) {
      queries[arg] = 1;
    } else if (/^(-ptl|--protocol)=/.test(arg)) {
      const name = arg.slice(arg.indexOf("=") + 1).toLowerCase();
      if (!(name in serverType)) {
        throw new ArgError(`Invalid protocol: ${name} (use ${Object.keys(serverType).join(", ")})`);
      }
      protocol = serverType[name];
    } else if (/^(-c|--class)=/.test(arg)) {
      network_class = arg.slice(arg.indexOf("=") + 1).toUpperCase();
      if (!classes.includes(network_class)) {
        throw new ArgError(`Invalid class: ${network_class} (use ${classes.join(", ")})`);
      }
    } else if (arg === "--wireformat") {
      protocol = "https";
    } else {
      throw new ArgError(`Unknown parameter: ${arg}`);
    }
  }

  if (reverse) types = ["PTR"];
  else if (types.length == 0) types = allTypes;

  return {
    domain,
    types,
    protocol: protocol || (server ? "tcp" : "https"),
    server,
    networkClass: network_class,
    queries,
  };
};

module.exports = { parseArgs, ArgError, allTypes, queryTypes, normalizeDomain, parseServer, ptrName };
