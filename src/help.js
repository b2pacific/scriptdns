"use strict";

const { version } = require("../package.json");

const text = `scriptdns ${version}: a command-line DNS client written in JavaScript

USAGE
  scriptdns [options] [@resolver] [type...] [class] domain...

  Arguments can come in any order. A bare word is a record type if it
  names one, a class if it is IN, CH or HS, and a domain otherwise.

EXAMPLES
  scriptdns example.com                      A records, over DoH
  scriptdns MX github.com @9.9.9.9           MX records from Quad9 over TCP
  scriptdns example.com AAAA TXT --short     just the answers
  scriptdns example.com @udp://1.1.1.1:53    plain DNS over UDP
  scriptdns example.com @tls://1.1.1.1       DNS over TLS
  scriptdns example.com @https://dns.quad9.net/dns-query
  scriptdns -x 8.8.8.8                       reverse lookup
  scriptdns example.com --trace              follow the delegation from the root
  scriptdns example.com --json | jq -r '.[].address'

RESOLVERS
  @[scheme://]host[:port][/path], or -n/--nameserver with the same syntax.
  Give several to query each of them. IPv6 goes in brackets: @udp://[::1].

  udp://    plain DNS over UDP, port 53 (retried over TCP if truncated)
  tcp://    plain DNS over TCP, port 53 (the default without a scheme)
  tls://    DNS over TLS (RFC 7858), port 853
  https://  DNS over HTTPS (RFC 8484), port 443, path /dns-query

  With no resolver, queries go over DoH to Cloudflare, then Google.

QUERY OPTIONS
  -q, --query DOMAIN        a domain that would be read as a type or class
  -t, --type TYPE[,TYPE]    record types (default A); any case
  -c, --class CLASS         IN (default), CH, HS, CS or ANY
  -p, --protocol PROTOCOL   udp, tcp, tls or https, for resolvers without
                            a scheme and for the default resolvers
  -x, -r, --reverse         reverse lookup of IP addresses (PTR)
      --timeout DURATION    per-resolver timeout, e.g. 500ms or 2s (default 5s)
      --trace               resolve iteratively from the root servers

DNS OPTIONS
      --do, --dnssec        set DNSSEC OK, to get RRSIG records
      --cd                  set Checking Disabled
      --ad                  ask for the Authentic Data bit
      --no-rd               clear Recursion Desired
      --nsid                ask the server for its NSID
      --ecs SUBNET          send an EDNS Client Subnet, e.g. 192.0.2.0/24

OUTPUT OPTIONS
  -J, --json                print JSON
  -s, --short               print only the answers, one per line
      --time                show how long each query took
      --color, --no-color   force colour on or off (NO_COLOR is honoured)

OTHER
      --config PATH         read defaults from PATH
  -h, --help                show this help
  -v, --version             show the version

CONFIGURATION
  Defaults for nameserver, protocol, type, class, timeout, json, short,
  time and color can be set in ~/.config/scriptdns/config.json (or
  ~/.scriptdns.json) or with SCRIPTDNS_<SETTING> environment variables.
  The command line overrides the environment, which overrides the file.

EXIT STATUS
  0 on success (including NXDOMAIN), 1 if a query failed, 2 on bad usage.
`;

const help = () => process.stdout.write(text);

module.exports = { help, version };
