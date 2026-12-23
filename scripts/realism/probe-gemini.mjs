const models = process.argv.slice(2);
for (const m of models) {
  const t = Date.now();
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY }, body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Reply with the single word ok." }] }] }) });
  const s = await r.text();
  const lim = [...s.matchAll(/metric: [^,]*\/([a-z_]+), limit: (\d+)/g)].map((x) => `${x[1]}=${x[2]}`).join(" ");
  console.log(m.padEnd(34), r.status, ((Date.now() - t) / 1000).toFixed(1) + "s", r.ok ? "" : lim || s.slice(0, 120).replace(/\s+/g, " "));
}
