import { MetadataRoute } from "next";
import { products } from "@/lib/products";

// Sitemap for Google Search Console. Real URLs only — Google ignores
// fragment (#) URLs, so homepage sections are not listed separately.
// Product URLs are generated from the catalog — a product is listed here
// only while it exists in src/lib/products.ts (its entry is the single
// source of truth for page, sitemap and JSON-LD).
export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = "https://www.hairlab.one";
  const lastModified = new Date();

  const productUrls: MetadataRoute.Sitemap = products
    .filter((p) => !p.hidden)
    .map((p) => ({
      url: `${baseUrl}/product/${p.slug}`,
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
    }));

  return [
    {
      url: baseUrl,
      lastModified,
      changeFrequency: "weekly",
      priority: 1,
    },
    ...productUrls,
    // /order-confirmation is intentionally absent: robots.txt disallows
    // it (it's a post-checkout page, no SEO value), and listing a
    // disallowed URL in the sitemap triggers a GSC warning.
  ];
}
