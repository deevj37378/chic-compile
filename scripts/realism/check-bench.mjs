// Run the try-on accuracy check on saved realism results, to measure its speed and judgement.
//   node scripts/realism/check-bench.mjs <person> <garment> <result> <garmentName> [previous...]
import fs from "node:fs";
const [person, garment, result, name, ...previous] = process.argv.slice(2);
const d = (f) => "data:image/jpeg;base64," + fs.readFileSync(f).toString("base64");
const t = Date.now();
const r = await fetch("http://localhost:3200/api/check/tryon", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3200" }, body: JSON.stringify({ person: d(person), garment: d(garment), result: d(result), garmentName: name, previous }) });
console.log(r.status, ((Date.now() - t) / 1000).toFixed(1) + " s", JSON.stringify(await r.json()));
