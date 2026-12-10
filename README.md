<br />
<p align="center">
  <h2 align="center">scriptDns</h2>
  <p align="center">
    <i>A command-line DNS client written in JavaScript</i>
  </p>
</p>

---

**scriptDns** queries DNS servers from the command line, like `dig`, and prints the answers in a compact, readable table. It speaks plain DNS over UDP and TCP, DNS over TLS and DNS over HTTPS, and it can trace a name from the root servers down.

```console
$ scriptdns MX github.com @9.9.9.9
NAME        TYPE  CLASS  TTL   ADDRESS                                   NAMESERVER
github.com  MX    IN     300s  0 github-com.mail.protection.outlook.com  9.9.9.9:53
```

## Features

- Compact, coloured output, with `--short` for scripts and `--json` for `jq`.
- DNS over **UDP**, **TCP**, **TLS** (RFC 7858) and **HTTPS** (RFC 8484, HTTP/2 with an HTTP/1.1 fallback).
- Arguments in any order, any record type (SRV, CAA, DS, DNSKEY, TLSA, ...), and several domains, types and resolvers in one run.
- `--trace`: follow the delegation chain from the root servers, like `dig +trace`.
- Reverse lookups over any transport, IPv4 and IPv6.
- DNSSEC and EDNS flags (`--do`, `--cd`, `--nsid`, `--ecs`), with Extended DNS Errors shown when a lookup fails.
- Defaults from a config file or environment variables.
- One small dependency ([dns-packet](https://github.com/mafintosh/dns-packet)).

## Installation

Requires Node.js 20 or newer.

```bash
npm install -g scriptdns
```

## Usage

```bash
scriptdns example.com                       # A records, over DoH to Cloudflare
scriptdns example.com AAAA MX TXT           # several types
scriptdns MX github.com @9.9.9.9            # any order; resolver without a scheme uses TCP
scriptdns example.com @udp://1.1.1.1        # plain DNS over UDP
scriptdns example.com @tls://1.1.1.1        # DNS over TLS
scriptdns example.com @https://dns.quad9.net/dns-query
scriptdns example.com @udp://1.1.1.1 @udp://8.8.8.8   # compare two resolvers
scriptdns -x 8.8.8.8                        # reverse lookup
scriptdns example.com --trace               # iterate from the root servers
scriptdns cloudflare.com --do               # include RRSIG records
```

`scriptdns --help` lists every option.

### Resolvers

Give a resolver as `@[scheme://]host[:port][/path]` (or with `-n`). IPv6 addresses go in brackets: `@udp://[2606:4700:4700::1111]`.

| Scheme     | Protocol                                   | Default port |
| ---------- | ------------------------------------------ | ------------ |
| `udp://`   | DNS over UDP, retried over TCP if truncated | 53           |
| `tcp://`   | DNS over TCP (also used with no scheme)    | 53           |
| `tls://`   | DNS over TLS                               | 853          |
| `https://` | DNS over HTTPS, path `/dns-query` by default | 443          |

With no resolver, queries go over DoH to Cloudflare, falling back to Google. `-p/--protocol` picks the protocol for the default resolvers and for resolvers given without a scheme.

### Output

```console
$ scriptdns example.com AAAA --short
2606:4700:10::ac42:93f3
2606:4700:10::6814:179a

$ scriptdns example.com --json
[
  {
    "name": "example.com",
    "type": "A",
    "class": "IN",
    "ttl": 122,
    "address": "172.66.147.243",
    "nameserver": "cloudflare-dns.com/dns-query",
    "section": "answer",
    "query_type": "A"
  },
  ...
]
```

`--time` adds how long each query took. Colour is used on a terminal unless `NO_COLOR` is set; `--color` and `--no-color` force it. Response codes such as NXDOMAIN, the server's NSID and Extended DNS Errors go to stderr, so stdout stays clean for piping.

### Trace

```console
$ scriptdns www.github.com --trace
;; . answered by i.root-servers.net (192.36.148.17) in 312ms
NAME  TYPE  CLASS  TTL      ADDRESS
com   NS    IN     172800s  a.gtld-servers.net
...

;; com answered by l.gtld-servers.net (192.41.162.30) in 127ms
NAME        TYPE  CLASS  TTL      ADDRESS
github.com  NS    IN     172800s  dns1.p08.nsone.net
...

;; github.com answered by dns4.p08.nsone.net (198.51.45.72) in 132ms
NAME            TYPE   CLASS  TTL    ADDRESS
www.github.com  CNAME  IN     3600s  github.com
github.com      A      IN     60s    135.235.149.144
```

## Configuration

Defaults can go in `~/.config/scriptdns/config.json` (`$XDG_CONFIG_HOME` is honoured) or `~/.scriptdns.json`:

```json
{
  "nameserver": ["tls://1.1.1.1"],
  "type": ["A", "AAAA"],
  "timeout": "2s",
  "color": false
}
```

The same settings can be set with environment variables: `SCRIPTDNS_NAMESERVER`, `SCRIPTDNS_PROTOCOL`, `SCRIPTDNS_TYPE`, `SCRIPTDNS_CLASS`, `SCRIPTDNS_TIMEOUT`, `SCRIPTDNS_JSON`, `SCRIPTDNS_SHORT`, `SCRIPTDNS_TIME` and `SCRIPTDNS_COLOR`. Lists are comma-separated. Use `--config=PATH` or `SCRIPTDNS_CONFIG` to load another file.

Precedence, lowest to highest: built-in defaults, config file, environment, command line.

## Exit status

`0` on success (including NXDOMAIN), `1` if a query failed (timeout, connection error), `2` for bad usage.

## Upgrading from 1.x

- With no type, only A records are queried (1.x queried eight types). Name the types you want.
- The table no longer uses `console.table`, and the JSON keys changed to `name`, `type`, `class`, `ttl`, `address`, `nameserver`, `section`, `query_type` and `time_ms`. 1.x never printed valid JSON, so nothing could parse the old keys.
- Default DoH queries use the standard wire format instead of Cloudflare's and Google's JSON APIs. `--wireformat` is still accepted but changes nothing.
- `--reverse` sends PTR queries through the chosen resolver instead of the system resolver.

## Development

```bash
npm install
npm test
```

The tests use local fake DNS servers and need no network.

## License

MIT
