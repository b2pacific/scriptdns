"use strict";

// Prints result rows as a compact, aligned table (colour on a terminal),
// or as JSON.

const { formatTime } = require("./format");

const ansi = (code) => (s) => `\x1b[${code}m${s}\x1b[0m`;
const style = {
  bold: ansi("1"),
  dim: ansi("2"),
  green: ansi("32"),
  yellow: ansi("33"),
  blue: ansi("34"),
  magenta: ansi("35"),
  cyan: ansi("36"),
};

// One colour per family of record types, so a mixed answer is easy to scan.
const typeColour = (type) => {
  if (type === "A" || type === "AAAA") return style.blue;
  if (["CNAME", "DNAME", "PTR", "NS"].includes(type)) return style.magenta;
  if (["MX", "SRV", "NAPTR"].includes(type)) return style.cyan;
  if (["TXT", "SPF", "CAA"].includes(type)) return style.yellow;
  return (s) => s;
};

// Colour is used on a terminal unless NO_COLOR is set (https://no-color.org);
// --color / --no-color override both.
const useColour = (option, stream = process.stdout, env = process.env) => {
  if (option === true || option === false) return option;
  if ("NO_COLOR" in env && env.NO_COLOR !== "") return false;
  if (env.FORCE_COLOR) return true;
  return Boolean(stream.isTTY);
};

const visibleLength = (s) => s.replace(/\x1b\[[0-9;]*m/g, "").length;
const pad = (s, width) => s + " ".repeat(Math.max(0, width - visibleLength(s)));

const renderTable = (rows, { colour, time, nameserver = true }) => {
  const plain = (s) => s;
  const c = colour ? style : { bold: plain, dim: plain, green: plain };
  const header = ["NAME", "TYPE", "CLASS", "TTL", "ADDRESS"];
  if (nameserver) header.push("NAMESERVER");
  if (time) header.push("TIME");

  const body = rows.map((r) => {
    const tint = colour ? typeColour(r.type) : plain;
    // Authority records (an SOA after NXDOMAIN, say) are dimmed so they
    // are not mistaken for answers.
    const fade = r.section === "authority" ? c.dim : plain;
    const cells = [
      c.green(r.name),
      tint(r.type),
      r.class,
      `${r.ttl}s`,
      fade(r.address),
    ];
    if (nameserver) cells.push(c.dim(r.nameserver));
    if (time) cells.push(formatTime(r.time_ms));
    return cells;
  });

  const widths = header.map((h, i) => Math.max(h.length, ...body.map((cells) => visibleLength(cells[i]))));
  const line = (cells) => cells.map((cell, i) => (i === cells.length - 1 ? cell : pad(cell, widths[i]))).join("  ");
  return [line(header.map((h) => c.bold(h))), ...body.map(line)].join("\n");
};

const print = (rows, opts, stream = process.stdout) => {
  if (opts.json) {
    stream.write(JSON.stringify(rows, null, 2) + "\n");
  } else if (opts.short) {
    // Just the answers, one per line, for use in scripts: $(scriptdns -s host)
    const answers = rows.filter((r) => r.section === "answer");
    if (answers.length) stream.write(answers.map((r) => r.address).join("\n") + "\n");
  } else if (rows.length) {
    stream.write(renderTable(rows, { colour: useColour(opts.color, stream), time: opts.time }) + "\n");
  }
};

module.exports = { print, renderTable, useColour };
