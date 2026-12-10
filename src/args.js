"use strict";

// Turns the command-line arguments into a plain options object, so the
// parsing rules can be tested without touching the network.

const net = require("net");
const url = require("url");

const allTypes = ["AAAA", "A", "MX", "NS", "CNAME", "TXT", "SOA", "DNAME"];

const serverType = {
  tls: 0,
  https: 1,
  tcp: 2,
  udp: 3,
  https_wireformat: 4,
};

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

const parseArgs = (argv) => {
  const hostName = argv[0];

  if (!hostName || hostName === "help") return { help: true };

  if (argv[1] === "--reverse" || argv[1] === "-r") {
    if (!net.isIP(hostName)) throw new ArgError(`${hostName} is not an IP address`);
    return { reverse: true, domain: hostName };
  }

  const domain = normalizeDomain(hostName || "");
  if (!domain) throw new ArgError(`Invalid domain name: ${hostName}`);

  const queries = {
    "--time": 0,
    "--json": 0,
    "--google": 0,
    "--cloudFlare": 0,
  };
  let types = [];
  let serverName = "",
    dnsOver = 1,
    network_class = "IN",
    port = 0;

  for (let i = 1; i < argv.length; ++i) {
    const arg = argv[i];
    if (allTypes.includes(arg)) {
      types.push(arg);
    } else if (arg[0] === "@") {
      dnsOver = serverType[arg.substr(1, arg.indexOf(":") - 1)];
      serverName = arg.substr(arg.indexOf("/") + 2);
      if (serverName.indexOf(":") != -1) {
        port = parseInt(serverName.substr(serverName.indexOf(":")));
        serverName = serverName.substr(0, serverName.indexOf(":"));
      }
      if (dnsOver == undefined) dnsOver = 2;
    } else if (arg in queries) {
      queries[arg] = 1;
    } else if (arg.indexOf("-ptl=") != -1) {
      if (!(arg.substr(5) in serverType)) throw new ArgError("Invalid Protocol Type");
      dnsOver = serverType[arg.substr(5)];
    } else if (arg.indexOf("--protocol=") != -1) {
      if (!(arg.substr(11) in serverType)) throw new ArgError("Invalid Protocol Type");
      dnsOver = serverType[arg.substr(11)];
    } else if (arg.indexOf("--class=") != -1) {
      network_class = arg.substr(7);
    } else if (arg.indexOf("-c=") != -1) {
      console.log(arg.substr(3));
      network_class = arg.substr(3);
    } else if (arg === "--wireformat") {
      dnsOver = 4;
    } else {
      throw new ArgError(`Unknow parameter ${arg}`);
    }
  }

  if (types.length == 0) types = allTypes;

  return {
    domain,
    types,
    serverName,
    port,
    dnsOver,
    networkClass: network_class,
    queries,
  };
};

module.exports = { parseArgs, ArgError, allTypes, normalizeDomain };
