import type { GarmentType } from "../closet/types";

/** A real product from a shop's public feed. Never invented: every field comes from the feed. */
export interface Product {
  id: string;
  shop: string;
  shopHost: string;
  title: string;
  url: string;
  price: number;
  currency: "INR";
  type: GarmentType;
  /** "men", "women" or "any" */
  gender: "men" | "women" | "any";
  colours: string[];
  sizes: string[];
  inStock: boolean;
  images: string[];
  formality: "casual" | "smart-casual" | "formal" | "festive";
  /** pieces in a set (a suit is 2 or 3) */
  pieces: number;
  /** shown on the card, e.g. "Blazer and trousers, not a set" */
  note?: string;
}

/** What a search found, and why, so the stylist can say it plainly. */
export interface SearchResult {
  products: Product[];
  /** exact: what was asked for; pair: a blazer plus matching trousers instead of a suit;
   *  over-budget: nothing under the budget, these are the nearest above it; none: nothing */
  kind: "exact" | "pair" | "over-budget" | "none";
  message?: string;
}

export interface ShopQuery {
  q?: string;
  type?: string;
  colour?: string;
  formality?: string;
  gender?: "men" | "women" | "any";
  size?: string;
  maxPrice?: number;
  limit?: number;
}
