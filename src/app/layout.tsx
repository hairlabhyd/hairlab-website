import type { Metadata } from "next";
import { Playfair_Display, Inter } from "next/font/google";
import "./globals.css";
import { Toaster } from "sonner";
import { IntroAnimation } from "@/components/intro-animation";

const playfair = Playfair_Display({
  variable: "--font-playfair",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  style: ["normal", "italic"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
});

const SITE_URL = "https://www.hairlab.one";
const SITE_DESCRIPTION =
  "HAIR LAB. (Your Hair, Our Lab) — slow-infused botanical haircare handcrafted in Hyderabad. One stop, full stop to your hair worries. Shop Resham, Mane, Neelam, Ojas & Kāru. Ancient luxury, handcrafted for the modern age.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "HAIR LAB. | Ancient Luxury, Handcrafted for the Modern Age",
    template: "%s | HAIR LAB. — Ancient Luxury Haircare.",
  },
  description: SITE_DESCRIPTION,
  keywords: [
    "HAIR LAB.",
    "hairlab.one",
    "Your Hair, Our Lab",
    "HairLab One",
    "ancient luxury haircare",
    "handcrafted hair oil",
    "slow infused hair oil",
    "botanical hair oil India",
    "Ayurvedic hair oil",
    "hibiscus hair oil",
    "indigo hair oil",
    "neem wood comb",
    "hair mask powder",
    "Resham hair oil",
    "Mane hibiscus oil",
    "Neelam indigo oil",
    "Ojas hair mask",
    "Kāru neem comb",
    "buy hair oil online India",
    "Hyderabad hair care",
    "cruelty-free hair care India",
    "one stop full stop to hair worries",
  ],
  authors: [{ name: "Sruwa Kesiraju", url: SITE_URL }],
  creator: "Sruwa Kesiraju",
  publisher: "HAIR LAB.",
  openGraph: {
    title: "HAIR LAB. | Ancient Luxury, Handcrafted for the Modern Age",
    description: SITE_DESCRIPTION,
    url: SITE_URL,
    siteName: "HAIR LAB.",
    type: "website",
    locale: "en_IN",
    images: [
      {
        url: "https://www.hairlab.one/hairlab-logo-green.png",
        width: 1200,
        height: 400,
        alt: "HAIR LAB. — Ancient Luxury, Handcrafted for the Modern Age",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "HAIR LAB. | Ancient Luxury, Handcrafted for the Modern Age",
    description: SITE_DESCRIPTION,
    images: ["https://www.hairlab.one/hairlab-logo-green.png"],
  },
  alternates: {
    canonical: SITE_URL,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

// Organization schema — the brand entity: name, aliases, slogan and the
// "one stop, full stop" story, so Google and AI engines connect HAIR LAB.
// (the independent Hyderabad studio) with every way people search for it.
const organizationJsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "HAIR LAB.",
  alternateName: ["HairLab One", "Your Hair, Our Lab"],
  url: "https://www.hairlab.one",
  logo: "https://www.hairlab.one/hairlab-logo-green.png",
  slogan: "Ancient luxury, handcrafted for the modern age.",
  description:
    "HAIR LAB. is a slow-infused Indian botanical haircare studio crafting Resham, Mane, Neelam, Ojas and Kāru by hand in Hyderabad — the one stop, and full stop, to your hair worries.",
  founder: {
    "@type": "Person",
    name: "Sruwa Kesiraju",
  },
  address: {
    "@type": "PostalAddress",
    addressLocality: "Hyderabad",
    addressRegion: "Telangana",
    postalCode: "500029",
    addressCountry: "IN",
  },
  contactPoint: {
    "@type": "ContactPoint",
    telephone: "+91-7673903617",
    email: "hairlabhyd@gmail.com",
    contactType: "customer service",
    availableLanguage: ["en", "hi", "te"],
  },
  sameAs: [
    "https://www.instagram.com/yourhairourlab/",
    "https://yourhairourlab.substack.com/",
  ],
};

// WebSite schema — pairs with the Organization to define the site itself.
const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "HAIR LAB.",
  alternateName: "Your Hair, Our Lab",
  url: "https://www.hairlab.one",
  slogan: "Ancient luxury, handcrafted for the modern age.",
  publisher: {
    "@type": "Organization",
    name: "HAIR LAB.",
    url: "https://www.hairlab.one",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(organizationJsonLd),
          }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(websiteJsonLd),
          }}
        />
        <script src="https://checkout.razorpay.com/v1/checkout.js" async></script>
      </head>
      <body
        className={`${playfair.variable} ${inter.variable} antialiased bg-[#F4ECD8] text-[#2C2416]`}
      >
        <IntroAnimation />
        {children}
        <Toaster
          position="top-center"
          toastOptions={{
            style: {
              background: "#2C2416",
              color: "#F4ECD8",
              border: "1px solid rgba(244, 236, 216, 0.1)",
              fontFamily: "var(--font-inter)",
            },
          }}
        />
      </body>
    </html>
  );
}
