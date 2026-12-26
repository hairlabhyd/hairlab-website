import { MetadataRoute } from "next";

// robots.txt — everything crawlers need: full access to the shop,
// API routes and the order-confirmation page stay out of Google.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/order-confirmation", "/admin"],
      },
    ],
    sitemap: "https://www.hairlab.one/sitemap.xml",
    host: "https://www.hairlab.one",
  };
}
