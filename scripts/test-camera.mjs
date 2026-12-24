// Camera checks in desktop Chrome (and phone size) with a fake camera device.
// node scripts/test-camera.mjs [url] [desktop|phone]
// Cases: working fake camera (clothes, several in a row; your photo with timer), blocked, missing, busy.
// The stream must stop when the camera or the panel closes. No photo is sent anywhere:
// clothes use "tag by hand" (on this device) and the person photo is only previewed, never used.
import { chromium } from "playwright";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [url = "http://localhost:3201", kind = "desktop"] = process.argv.slice(2);
const phone = kind === "phone";
mkdirSync("private/shots", { recursive: true });
let failed = 0;
const ok = (c, m) => (console.log(`${c ? "PASS" : "FAIL"} ${m}`), c || failed++);

// counts live tracks so we can prove the camera stops
const TRACK = `(() => {
  const orig = navigator.mediaDevices && navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  window.__streams = [];
  const fail = sessionStorage.getItem("camfail");
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async (c) => {
    if (fail) throw new DOMException("test", fail);
    const s = await orig(c); window.__streams.push(s); return s;
  };
  window.__live = () => window.__streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === "live").length;
})();`;

async function session(fail) {
  const dir = mkdtempSync(join(tmpdir(), "cc-cam-"));
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: "chrome",
    args: ["--use-angle=metal", "--use-fake-device-for-media-stream", ...(fail === "blocked" ? [] : ["--use-fake-ui-for-media-stream"])],
    permissions: fail === "blocked" ? [] : ["camera"],
    ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }),
  });
  if (fail && fail !== "blocked") await ctx.addInitScript(`sessionStorage.setItem("camfail", ${JSON.stringify(fail)})`);
  await ctx.addInitScript(TRACK);
  const pg = ctx.pages()[0] ?? (await ctx.newPage());
  const errors = [];
  pg.on("pageerror", (e) => errors.push(e.message));
  let picker = 0;
  pg.on("filechooser", () => picker++);
  await pg.goto(url, { waitUntil: "load" });
  await pg.locator(".loader.is-done").waitFor({ state: "attached", timeout: 90000 }).catch(() => {});
  return { ctx, pg, errors, dir, picker: () => picker };
}

async function openAdd(pg) {
  await pg.getByRole("button", { name: "Go to Closet" }).click();
  await pg.waitForTimeout(3500);
  await pg.locator(".card-closet").getByRole("button", { name: "Add clothes" }).click();
  await pg.locator(".add-clothes").waitFor({ timeout: 8000 });
}

async function takePhoto(pg) {
  await pg.getByRole("button", { name: "Take a photo" }).click();
  await pg.locator(".add-clothes .consent, .add-clothes .camera").first().waitFor({ timeout: 8000 });
  if (await pg.locator(".add-clothes .consent").isVisible()) await pg.getByRole("button", { name: /tag by hand/ }).click();
}

/* ------------------------------ working camera ----------------------------- */
{
  const { ctx, pg, errors, dir, picker } = await session(null);
  await openAdd(pg);
  ok(await pg.locator(".add-clothes .dropzone").isVisible(), "empty closet: Add clothes opens the add screen directly");
  await pg.getByRole("button", { name: "Take a photo" }).click();
  // first time: the consent box comes first; choose "tag by hand" so nothing is sent
  await pg.locator(".add-clothes .consent, .add-clothes .camera").first().waitFor({ timeout: 8000 });
  if (await pg.locator(".add-clothes .consent").isVisible()) await pg.getByRole("button", { name: /tag by hand/ }).click();
  await pg.locator(".camera video").waitFor();
  await pg.waitForFunction(() => document.querySelector(".camera video")?.videoWidth > 0, null, { timeout: 10000 });
  ok(picker() === 0, "Take a photo opens the camera, not the file picker");
  ok((await pg.evaluate(() => window.__live())) === 1, "one live camera track");
  // close the panel with the camera on: the stream must stop
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(600);
  ok((await pg.evaluate(() => window.__live())) === 0, "camera stops when the panel closes");
  await openAdd(pg);
  await takePhoto(pg);
  await pg.waitForFunction(() => document.querySelector(".camera video")?.videoWidth > 0, null, { timeout: 10000 });
  await pg.screenshot({ path: `private/shots/camera-${kind}-1-live.png` });
  await pg.getByRole("button", { name: "Take photo", exact: true }).click();
  await pg.locator(".camera-shot").waitFor();
  await pg.screenshot({ path: `private/shots/camera-${kind}-2-review.png` });
  ok(await pg.getByRole("button", { name: "Retake" }).isVisible(), "review shows Retake");
  await pg.getByRole("button", { name: "Retake" }).click();
  ok(!(await pg.locator(".camera-shot").count()), "Retake returns to the live preview");
  await pg.getByRole("button", { name: "Take photo", exact: true }).click();
  await pg.getByRole("button", { name: "Keep and take another" }).click();
  await pg.getByRole("button", { name: "Take photo", exact: true }).click();
  await pg.locator(".camera-shot").waitFor();
  ok((await pg.locator(".camera-strip li").count()) === 1, "several pieces in a row: first kept in the strip");
  await pg.screenshot({ path: `private/shots/camera-${kind}-3-two.png` });
  await pg.getByRole("button", { name: "Use 2 photos" }).click();
  await pg.waitForTimeout(400);
  ok((await pg.evaluate(() => window.__live())) === 0, "camera stops after Use photos");
  await pg.locator(".jobs .job").first().waitFor({ timeout: 10000 });
  ok((await pg.locator(".jobs .job").count()) === 2, "both camera photos go into the add pipeline");
  await pg.waitForTimeout(2000);
  await pg.screenshot({ path: `private/shots/camera-${kind}-4-added.png` });

  // your photo: camera with timer, review, Retake; never used (no Gemini call)
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(800);
  await pg.getByRole("button", { name: "Go to Atelier" }).click();
  await pg.waitForTimeout(3500);
  const addPhoto = pg.getByRole("button", { name: /Add your photo/ }).first();
  await addPhoto.click();
  await pg.locator(".consent input[type=checkbox]").nth(0).check();
  await pg.locator(".consent input[type=checkbox]").nth(1).check();
  await pg.getByRole("button", { name: "Agree", exact: true }).click();
  await pg.getByRole("button", { name: "Use the camera" }).click();
  await pg.waitForFunction(() => document.querySelector(".camera video")?.videoWidth > 0, null, { timeout: 10000 });
  await pg.locator("select[aria-label=Timer]").selectOption("3");
  await pg.getByRole("button", { name: "Take photo in 3 s" }).click();
  await pg.locator(".camera-shot").waitFor({ timeout: 6000 });
  ok(await pg.getByRole("button", { name: "Use photo" }).isVisible(), "your photo: timer, then review with Use photo");
  await pg.screenshot({ path: `private/shots/camera-${kind}-5-person.png` });
  await pg.getByRole("button", { name: "Retake" }).click();
  await pg.getByRole("button", { name: "Cancel" }).click();
  await pg.waitForTimeout(300);
  ok((await pg.evaluate(() => window.__live())) === 0, "your photo: camera stops on Cancel");
  ok(picker() === 0, "file picker never opened by itself");
  ok(!errors.length, `no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  await ctx.close();
  rmSync(dir, { recursive: true, force: true });
}

/* ------------------------------- failure cases ------------------------------ */
for (const [fail, text] of [
  ["blocked", /blocked/],
  ["NotFoundError", /No camera was found/],
  ["NotReadableError", /in use by another app/],
]) {
  const { ctx, pg, errors, dir, picker } = await session(fail);
  await openAdd(pg);
  await pg.getByRole("button", { name: "Take a photo" }).click();
  await pg.locator(".add-clothes .consent, .add-clothes .camera").first().waitFor({ timeout: 8000 });
  if (await pg.locator(".add-clothes .consent").isVisible()) await pg.getByRole("button", { name: /tag by hand/ }).click();
  const alert = pg.locator(".camera [role=alert]");
  await alert.waitFor({ timeout: 10000 }).catch(() => {});
  const msg = (await alert.textContent().catch(() => "")) ?? "";
  ok(text.test(msg), `${fail}: says "${msg.slice(0, 60)}…"`);
  ok(picker() === 0, `${fail}: picker not opened silently`);
  const choose = pg.locator(".camera").getByRole("button", { name: "Choose photos" });
  ok(await choose.isVisible(), `${fail}: offers Choose photos`);
  const [fc] = await Promise.all([pg.waitForEvent("filechooser", { timeout: 3000 }).catch(() => null), choose.click()]);
  ok(!!fc, `${fail}: Choose photos opens the picker when pressed`);
  await pg.screenshot({ path: `private/shots/camera-${kind}-x-${fail}.png` });
  ok(!errors.length, `${fail}: no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  await ctx.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
