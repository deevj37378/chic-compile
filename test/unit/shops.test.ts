// Shop products: only real, in-stock, adult clothing; varied results; safe picture addresses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalise, searchProducts, SHOPS, typeOf, type FeedProduct } from "../../src/lib/shops/catalog.ts";
import { allowedImageUrl, privateAddress } from "../../src/lib/server/shops/image.ts";

const shop = SHOPS[0];
let n = 1;
const P = (title: string, extra: Partial<FeedProduct> = {}): FeedProduct => ({
  id: n++,
  title,
  handle: title.toLowerCase().replace(/\W+/g, "-"),
  product_type: "",
  tags: [],
  options: [{ name: "Size", values: ["S", "M", "L"] }, { name: "Color", values: ["Black"] }],
  variants: [{ price: "4999.00", available: true, option1: "M", option2: "Black" }],
  images: [{ src: "https://cdn.shopify.com/s/files/1/x.jpg" }],
  ...extra,
});

test("children's items, underwear, swimwear, home goods and sold-out items are removed", () => {
  assert.equal(normalise(P("Kids Denim Jacket"), shop), null);
  assert.equal(normalise(P("Boys Polo T-shirt"), shop), null);
  assert.equal(normalise(P("Cotton Trunks Pack of 3"), shop), null);
  assert.equal(normalise(P("Men's Swim Shorts"), shop), null);
  assert.equal(normalise(P("Lace Bralette"), shop), null);
  assert.equal(normalise(P("Linen Cushion Cover"), shop), null);
  assert.equal(normalise(P("Gift Card"), shop), null);
  assert.equal(normalise(P("Black Wool Blazer", { variants: [{ price: "9999", available: false }] }), shop), null);
  assert.ok(normalise(P("Black Wool Blazer"), shop));
  assert.ok(normalise(P("Tan Leather Slip-On Loafers"), shop), "slip-on shoes are shoes");
});

test("types, sets and prices come from the feed", () => {
  const p = normalise(P("Midnight Black Tuxedo Suit 2 Piece", { variants: [{ price: "18999.00", available: true }, { price: "17999.00", available: true }] }), shop)!;
  assert.equal(p.type, "jacket");
  assert.equal(p.pieces, 2);
  assert.equal(p.price, 17999);
  assert.equal(p.formality, "formal");
  assert.match(p.url, /^https:\/\/www\.thehouseofrare\.com\/products\//);
  assert.equal(typeOf("SNEAKER", "White court sneakers"), "shoes");
  assert.equal(typeOf("", "Rust silk kurta set"), "kurta");
});

test("a tuxedo request finds suits first, at most two per shop", () => {
  const all = [
    ...SHOPS.slice(0, 4).flatMap((s) => [normalise(P(`${s.name} Black Tuxedo Suit`), s)!, normalise(P(`${s.name} Navy Suit 2 Piece`), s)!, normalise(P(`${s.name} Black Tuxedo Jacket`), s)!]),
    normalise(P("Black Cotton T-shirt"), shop)!,
  ];
  const r = searchProducts(all, { q: "tuxedo" });
  assert.ok(r.length >= 3 && r.length <= 6);
  assert.ok(r.every((p) => /tuxedo|suit/i.test(p.title)));
  const per = new Map<string, number>();
  for (const p of r) per.set(p.shopHost, (per.get(p.shopHost) ?? 0) + 1);
  assert.ok([...per.values()].every((v) => v <= 2));
});

test("a named garment is never replaced by something else (no bombers for a tuxedo)", () => {
  const all = [normalise(P("Ash Grey Cotton Textured Bomber"), shop)!, normalise(P("Black Rayon Relaxed Fit Jacket"), shop)!];
  assert.deepEqual(searchProducts(all, { q: "tuxedo" }), []);
  assert.equal(searchProducts([...all, normalise(P("Black Tuxedo Blazer"), shop)!], { q: "how would a tuxedo look on me" }).length, 1);
});

test("budget, gender and size filters", () => {
  const men = normalise(P("Men's Grey Trousers", { variants: [{ price: "2999", available: true, option1: "32" }], options: [{ name: "Size", values: ["32"] }] }), SHOPS.find((s) => s.gender === "any")!)!;
  const women = normalise(P("Women's Grey Trousers"), SHOPS.find((s) => s.gender === "any")!)!;
  assert.deepEqual(searchProducts([men, women], { q: "grey trousers", gender: "women" }).map((p) => p.id), [women.id]);
  assert.deepEqual(searchProducts([men, women], { q: "grey trousers", maxPrice: 3000 }).map((p) => p.id), [men.id]);
  assert.deepEqual(searchProducts([men, women], { q: "grey trousers", size: "M" }).map((p) => p.id), [women.id]);
});

test("pictures only from the shops, over https, never private addresses", () => {
  assert.ok(allowedImageUrl("https://cdn.shopify.com/s/files/1/a.jpg"));
  assert.ok(allowedImageUrl("https://www.snitch.co.in/cdn/shop/files/a.jpg"));
  for (const bad of ["http://cdn.shopify.com/a.jpg", "https://evil.example/a.jpg", "https://user:pw@cdn.shopify.com/a.jpg", "https://cdn.shopify.com:8443/a.jpg", "file:///etc/passwd", "https://169.254.169.254/latest"]) assert.throws(() => allowedImageUrl(bad), bad);
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "0.0.0.0"]) assert.equal(privateAddress(ip), true, ip);
  for (const ip of ["23.227.38.65", "151.101.1.1", "2620:127:f00f::1"]) assert.equal(privateAddress(ip), false, ip);
});

/* ------------------------------- suits (24 Dec) ------------------------------- */
import { findProducts, budgetIn, genderIn } from "../../src/lib/shops/catalog.ts";

const rr = SHOPS.find((s) => s.name === "Rare Rabbit")!;
const at = (title: string, price: number, s = rr) => normalise(P(title, { variants: [{ price: String(price), available: true, option1: "M", option2: "Black" }] }), s)!;

test("a black suit with no suit for sale: blazer plus matching trousers, labelled not a set", () => {
  const all = [
    at("Rare Rabbit Men's Velvi Black Polyester Plain Tailored Fit Full Sleeve Blazer", 5599),
    at("Rare Rabbit Men's Arne Black Cotton Blend Plain Regular Fit Trouser", 2799),
    at("Rare Rabbit Men's Driver Black Polyester Jogger Trouser", 1999),
    at("Men's Suit Up Graphic Black T-shirt", 999),
    at("Rare Rabbit Men's Black Tuxedo Shirt", 3499),
    at("Women's Black Blazer Dress", 3999),
  ];
  const r = findProducts(all, { q: "a black suit for a wedding, menswear, budget 10000 rupees" });
  assert.equal(r.kind, "pair");
  assert.deepEqual(r.products.map((p) => p.title.split(" ")[3]), ["Velvi", "Arne"]);
  assert.ok(r.products.every((p) => /not a set/.test(p.note ?? "")));
  assert.match(r.message!, /not sold as a set/);
});

test("suit false matches: T-shirts, tuxedo shirts, blazer dresses, jumpsuits, and unstitched sets for menswear", () => {
  assert.equal(typeOf("", "Black Tuxedo Shirt"), "shirt");
  assert.equal(typeOf("", "Black Suit Trousers"), "trousers");
  const all = [at("Suit Yourself Black T-shirt", 999), at("Black Tuxedo Shirt", 2999), at("Black Blazer Dress", 3999), at("Black Linen Jumpsuit", 2999), at("Women's Black Unstitched Suit Set", 2499)];
  assert.deepEqual(findProducts(all, { q: "black suit", gender: "men" }).products, []);
  assert.equal(findProducts([at("Men's Black Two Piece Suit", 12999)], { q: "black suit menswear" }).kind, "exact");
});

test("a real suit is preferred to a pair; a tuxedo falls back too", () => {
  const all = [at("Men's Navy Suit 2 Piece", 9999), at("Men's Black Plain Blazer", 4999), at("Men's Black Formal Trouser", 2499)];
  assert.equal(findProducts(all, { q: "suit" }).kind, "exact");
  const t = findProducts(all.slice(1), { q: "tuxedo" });
  assert.equal(t.kind, "pair");
});

test("when the budget is the reason, say so and show the nearest above it", () => {
  const all = [at("Men's Black Plain Blazer", 7999), at("Men's Black Formal Trouser", 3499)];
  const r = findProducts(all, { q: "black suit", maxPrice: 10000 });
  assert.equal(r.kind, "over-budget");
  assert.match(r.message!, /under ₹10,000/);
  assert.ok(r.products.every((p) => /above your budget/.test(p.note ?? "")));
  assert.equal(budgetIn("budget 10000 rupees"), 10000);
  assert.equal(budgetIn("under ₹8,500"), 8500);
  assert.equal(genderIn("menswear please"), "men");
  assert.equal(genderIn("for women"), "women");
});
