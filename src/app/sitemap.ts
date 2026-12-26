import { MetadataRoute } from "next";
import { products } from "@/lib/products";

// Sitemap for Google Search Console. Real URLs only — Google ignores
// fragment (#) URLs, so homepage sections are not listed separately.
// Product URLs are generated from the catalog, so Resham & Neelam appear
// automatically once they're added to src/lib/products.ts.
export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = "https://hairlab.one";
  const lastModified = new Date();

  const productUrls: MetadataRoute.Sitemap = products.map((p) => ({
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
    {
      url: `${baseUrl}/order-confirmation`,
      lastModified,
      changeFrequency: "yearly",
      priority: 0.3,
    },
  ];
}
