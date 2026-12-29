import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { products } from "@/lib/products";
import { getProductReviews, getRatingSummary } from "@/lib/reviews";
import ProductDetailClient from "./product-detail";

// Server product page — the SEO half. generateMetadata gives every
// product (Mane, Neelam, Ojas, Kāru…) a unique title,
// description, canonical URL and OpenGraph tags; the Product JSON-LD
// below gives Google rich results. The interactive UI lives in
// product-detail.tsx (client).

interface Props {
  params: Promise<{ slug: string }>;
}

// One benefit line per product — used in titles, descriptions, OG tags
// and JSON-LD so each page ranks for its own promise, not just the name.
const productBenefits: Record<string, string> = {
  mane: "hibiscus hair oil",
  neelam: "slow-infused indigo hair oil",
  ojas: "power mix hair mask",
  karu: "hand-carved neem wood comb",
};

function productTitle(name: string, subtitle: string, slug: string): string {
  const benefit = productBenefits[slug] || subtitle.toLowerCase();
  return `${name} — ${benefit} | HAIR LAB. (Your Hair, Our Lab)`;
}

function productDescription(
  name: string,
  subtitle: string,
  slug: string
): string {
  const benefit = productBenefits[slug] || subtitle.toLowerCase();
  // Vary the connective when the benefit itself starts with "slow-infused"
  // (Neelam) so the phrase is not doubled in the meta description.
  const benefitPhrase = benefit.startsWith("slow-infused")
    ? `${benefit}, hand-blended with Indian botanicals in Hyderabad`
    : `handcrafted ${benefit} — slow-infused with Indian botanicals in Hyderabad`;
  return `Buy ${name}, HAIR LAB.'s ${benefitPhrase}. Part of the one stop, full stop to your hair worries. Shop ${name} online in India.`;
}

export async function generateStaticParams() {
  return products.filter((p) => !p.hidden).map((p) => ({ slug: p.slug }));
  // Unlaunched products: add them to src/lib/products.ts with
  // hidden: true — they stay out of the shop, sitemap and search
  // until you flip hidden off. Removing the entry removes all of it
  // just as fast.
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const product = products.find((p) => p.slug === slug);

  if (!product || product.hidden) {
    return { title: "Product not found" };
  }

  const title = productTitle(product.name, product.subtitle, product.slug);
  const description = productDescription(
    product.name,
    product.subtitle,
    product.slug
  );
  const url = `https://www.hairlab.one/product/${product.slug}`;

  return {
    // absolute — the title already carries "| HAIR LAB. (Your Hair, Our
    // Lab)"; without this the root template would append its suffix too.
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      type: "website",
      siteName: "HAIR LAB.",
      images: [
        {
          url: `https://www.hairlab.one${product.image}`,
          width: 800,
          height: 1000,
          alt: `${product.name} ${product.subtitle} by HAIR LAB.`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [`https://www.hairlab.one${product.image}`],
    },
  };
}

export default async function ProductPage({ params }: Props) {
  const { slug } = await params;
  const product = products.find((p) => p.slug === slug);

  if (!product || product.hidden) {
    notFound();
  }

  // Product schema for Google rich results (price, availability, brand).
  const productJsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: `${product.name} — ${product.subtitle}`,
    description: productDescription(
      product.name,
      product.subtitle,
      product.slug
    ),
    image: [`https://www.hairlab.one${product.image}`],
    sku: product.id,
    // @id reference into the site-wide @graph (layout.tsx), so Google
    // resolves this Product's brand to the same HAIR LAB. Organization
    // entity — and through it, the founder Person — instead of a
    // disconnected inline object.
    brand: {
      "@id": "https://www.hairlab.one/#organization",
      "@type": "Organization",
      name: "HAIR LAB.",
    },
    offers: {
      "@type": "Offer",
      url: `https://www.hairlab.one/product/${product.slug}`,
      priceCurrency: "INR",
      price: (product.price / 100).toFixed(2),
      availability:
        product.stock === 0
          ? "https://schema.org/OutOfStock"
          : "https://schema.org/InStock",
      itemCondition: "https://schema.org/NewCondition",
      seller: {
        "@id": "https://www.hairlab.one/#organization",
        "@type": "Organization",
        name: "HAIR LAB.",
      },
    },
  };

  // aggregateRating — powers the ★ stars in Google search results.
  // Included only when the product has at least one published review.
  const { average, count } = getRatingSummary(product.slug);

  // Breadcrumb — reinforces the site structure to crawlers.
  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "HAIR LAB.",
        item: "https://www.hairlab.one",
      },
      {
        "@type": "ListItem",
        position: 2,
        name: product.name,
        item: `https://www.hairlab.one/product/${product.slug}`,
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(productJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      {count > 0 && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "Product",
              name: `${product.name} — ${product.subtitle}`,
              sku: product.id,
              aggregateRating: {
                "@type": "AggregateRating",
                ratingValue: average.toFixed(1),
                reviewCount: count,
                bestRating: "5",
                worstRating: "1",
              },
            }),
          }}
        />
      )}
      <ProductDetailClient
        slug={slug}
        publishedReviews={getProductReviews(product.slug)}
      />
    </>
  );
}
