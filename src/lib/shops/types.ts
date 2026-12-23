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
