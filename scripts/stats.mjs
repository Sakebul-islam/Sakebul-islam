// Builds the GitHub stats cards for the profile README as static SVGs.
// Runs in a GitHub Action with the workflow's GITHUB_TOKEN, so the README
// never depends on a third-party image server.
//
//   GITHUB_TOKEN=... node scripts/stats.mjs            -> live data
//   node scripts/stats.mjs --data data.json            -> numbers collected from public pages

import { readFile, writeFile, mkdir } from "node:fs/promises";

const LOGIN = process.env.GH_LOGIN || "Sakebul-islam";
const OUT = "images/stats";

const C = {
  bg: "#0A0A0B",
  line: "#1E1E22",
  title: "#D4FF3F",
  accent: "#A99BFF",
  text: "#F4F3EE",
  muted: "#8B8B91",
};
const FONT = "'Segoe UI', Ubuntu, 'Helvetica Neue', Arial, sans-serif";

const QUERY = `
query ($login: String!) {
  user(login: $login) {
    createdAt
    followers { totalCount }
    pullRequests { totalCount }
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC,
                 orderBy: { field: PUSHED_AT, direction: DESC }) {
      totalCount
      nodes {
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
  }
}`;

async function load() {
  const i = process.argv.indexOf("--mock");
  if (i > -1) return JSON.parse(await readFile(process.argv[i + 1], "utf8"));
  // --data: numbers collected from public profile pages (no token needed).
  // Languages are counted by each repo's main language, not by bytes.
  const j = process.argv.indexOf("--data");
  if (j > -1) {
    const d = JSON.parse(await readFile(process.argv[j + 1], "utf8"));
    const total = d.days.reduce((a, x) => a + x.contributionCount, 0);
    return {
      langTitle: "Main language by repository",
      pullRequests: { totalCount: d.pullRequests },
      contributionsCollection: {
        contributionCalendar: {
          totalContributions: total,
          weeks: [{ contributionDays: d.days }],
        },
      },
      repositories: {
        totalCount: d.repoCount,
        nodes: [
          { stargazerCount: d.stars, languages: { edges: d.langs.map((l) => ({ size: l.count, node: { name: l.name, color: l.color } })) } },
        ],
      },
    };
  }
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is not set");
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: QUERY, variables: { login: LOGIN } }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(JSON.stringify(json.errors || json));
  return json.data.user;
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const fmt = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, "") + "k" : String(n));

function frame(w, h, title, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">
<style>
  .t { font: 600 18px ${FONT}; fill: ${C.title}; }
  .l { font: 400 14px ${FONT}; fill: ${C.muted}; }
  .v { font: 700 14px ${FONT}; fill: ${C.text}; }
  .s { font: 400 12px ${FONT}; fill: ${C.muted}; }
  .big { font: 800 30px ${FONT}; fill: ${C.text}; }
</style>
<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="10" fill="${C.bg}" stroke="${C.line}"/>
<text x="25" y="36" class="t">${esc(title)}</text>
${body}
</svg>`;
}

function statsCard(u) {
  const cc = u.contributionsCollection;
  const stars = u.repositories.nodes.reduce((a, r) => a + r.stargazerCount, 0);
  const days = cc.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
  const rows = [
    ["Contributions (last 12 months)", cc.contributionCalendar.totalContributions],
    ["Active days (last 12 months)", days.filter((d) => d.contributionCount > 0).length],
    ["Busiest day", Math.max(0, ...days.map((d) => d.contributionCount))],
    ["Public repositories", u.repositories.totalCount],
    ["Pull requests", u.pullRequests.totalCount],
    ["Stars earned", stars],
  ];
  const body = rows
    .map(([label, val], i) => {
      const y = 70 + i * 23;
      return `<g class="row" style="animation-delay:${150 + i * 80}ms">
  <circle cx="31" cy="${y - 5}" r="3.5" fill="${C.accent}"/>
  <text x="45" y="${y}" class="l">${esc(label)}</text>
  <text x="300" y="${y}" class="v" text-anchor="end">${fmt(val)}</text>
</g>`;
    })
    .join("\n");
  // Ring with the 12-month contribution total.
  const total = cc.contributionCalendar.totalContributions;
  const ring = `<g transform="translate(390 108)">
  <circle r="48" fill="none" stroke="${C.line}" stroke-width="7"/>
  <circle r="48" fill="none" stroke="${C.title}" stroke-width="7" stroke-linecap="round"
          stroke-dasharray="301.6" stroke-dashoffset="0" transform="rotate(-90)"/>
  <text y="8" class="big" text-anchor="middle">${fmt(total)}</text>
  <text y="70" class="s" text-anchor="middle">contributions / year</text>
</g>`;
  return frame(495, 205, "GitHub stats", body + "\n" + ring);
}

function langCard(u, count = 8) {
  const sizes = new Map();
  for (const r of u.repositories.nodes) {
    for (const e of r.languages.edges) {
      const k = e.node.name;
      const prev = sizes.get(k) || { size: 0, color: e.node.color || C.muted };
      prev.size += e.size;
      sizes.set(k, prev);
    }
  }
  const top = [...sizes.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, count);
  const sum = top.reduce((a, [, v]) => a + v.size, 0) || 1;
  const barW = 445;
  let x = 25;
  const bar = top
    .map(([, v]) => {
      const w = Math.max((v.size / sum) * barW, 2);
      const r = `<rect x="${x.toFixed(1)}" y="55" width="${w.toFixed(1)}" height="9" fill="${v.color}"/>`;
      x += w;
      return r;
    })
    .join("");
  const legend = top
    .map(([name, v], i) => {
      const col = i % 2, row = Math.floor(i / 2);
      const lx = 25 + col * 225, ly = 95 + row * 25;
      const pct = ((v.size / sum) * 100).toFixed(1);
      return `<g class="row" style="animation-delay:${150 + i * 60}ms">
  <circle cx="${lx + 5}" cy="${ly - 5}" r="5" fill="${v.color}"/>
  <text x="${lx + 17}" y="${ly}" class="l"><tspan fill="${C.text}">${esc(name)}</tspan> ${pct}%</text>
</g>`;
    })
    .join("\n");
  const body = `<clipPath id="bar"><rect x="25" y="55" width="${barW}" height="9" rx="4.5"/></clipPath>
<g clip-path="url(#bar)">${bar}</g>
${legend}`;
  return frame(495, 205, u.langTitle || "Most used languages", body);
}

function activityCard(u, days = 31) {
  const all = u.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
  const pts = all.slice(-days);
  const W = 1000, H = 300, L = 55, R = 25, T = 70, B = 50;
  const max = Math.max(4, ...pts.map((p) => p.contributionCount));
  const step = Math.ceil(max / 4);
  const top = step * 4;
  const X = (i) => L + (i * (W - L - R)) / (pts.length - 1);
  const Y = (v) => T + (1 - v / top) * (H - T - B);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(p.contributionCount).toFixed(1)}`).join(" ");
  const area = `${line} L${X(pts.length - 1).toFixed(1)} ${Y(0)} L${X(0)} ${Y(0)} Z`;
  const grid = [0, 1, 2, 3, 4]
    .map((k) => {
      const v = k * step, y = Y(v).toFixed(1);
      return `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="${C.line}"/>
<text x="${L - 12}" y="${+y + 4}" class="s" text-anchor="end">${v}</text>`;
    })
    .join("\n");
  const labels = pts
    .map((p, i) => (i % 5 === 0 || i === pts.length - 1)
      ? `<text x="${X(i).toFixed(1)}" y="${H - 20}" class="s" text-anchor="middle">${p.date.slice(5).replace("-", "/")}</text>`
      : "")
    .join("");
  const dots = pts
    .map((p, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.contributionCount).toFixed(1)}" r="3.5" fill="${C.accent}"/>`)
    .join("");
  const total = pts.reduce((a, p) => a + p.contributionCount, 0);
  const body = `<text x="${W - 25}" y="36" class="l" text-anchor="end">${total} contributions in the last ${days} days</text>
<defs><linearGradient id="fill" x1="0" x2="0" y1="0" y2="1">
  <stop offset="0" stop-color="${C.accent}" stop-opacity=".35"/><stop offset="1" stop-color="${C.accent}" stop-opacity="0"/>
</linearGradient></defs>
${grid}
<path d="${area}" fill="url(#fill)"/>
<path d="${line}" fill="none" stroke="${C.title}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
${dots}
${labels}`;
  return frame(W, H, "Contribution activity", body);
}

const user = await load();
await mkdir(OUT, { recursive: true });
await writeFile(`${OUT}/stats.svg`, statsCard(user));
await writeFile(`${OUT}/languages.svg`, langCard(user));
await writeFile(`${OUT}/activity.svg`, activityCard(user));
console.log(`Wrote ${OUT}/stats.svg, languages.svg, activity.svg`);
