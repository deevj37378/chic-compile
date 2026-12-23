// Realism test: ask a Gemini image model for a rotated view of a try-on photo.
// node --env-file=.env.local scripts/realism/gemini-view.mjs <model> <src.jpg> <deg> <out.png>
import fs from "node:fs";
const [model, src, deg, out] = process.argv.slice(2);
const side = Number(deg) > 0 ? "her left (the viewer sees more of her right side)" : "her right";
const prompt = `Same photograph, same studio, same lighting and same camera height. The woman has turned her whole body ${Math.abs(deg)} degrees towards ${side}, standing naturally, arms relaxed. Keep her face, hair, skin tone, body shape and height exactly the same, and keep every garment exactly the same: the same striped shirt with rolled sleeves worn untucked, the same dark skinny jeans, the same tan loafers. Full body in frame, head to shoes, same framing and scale. Photorealistic. Do not add anything.`;
const t = Date.now();
const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
  body: JSON.stringify({
    contents: [{ role: "user", parts: [{ inline_data: { mime_type: "image/jpeg", data: fs.readFileSync(src).toString("base64") } }, { text: prompt }] }],
    generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "9:16" } },
  }),
});
const j = await r.json();
if (!r.ok) { console.log("HTTP", r.status, JSON.stringify(j).slice(0, 600)); process.exit(1); }
const part = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData || p.inline_data);
if (!part) { console.log("no image", JSON.stringify(j).slice(0, 600)); process.exit(1); }
fs.writeFileSync(out, Buffer.from((part.inlineData || part.inline_data).data, "base64"));
console.log("ok", model, deg, ((Date.now() - t) / 1000).toFixed(1) + "s", JSON.stringify(j.usageMetadata ?? {}).slice(0, 200));
