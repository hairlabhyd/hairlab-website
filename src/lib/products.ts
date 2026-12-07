// Products stored as a simple JSON file - no database setup needed
// Edit this file directly to add/remove products

export interface Product {
  id: string;
  slug: string;
  name: string;
  subtitle: string;
  description: string;
  price: number; // in paise (₹1 = 100 paise)
  volume: string;
  image: string;
  tagline: string | null;
  nights: number | null;
  accentFrom: string;
  accentTo: string;
  ingredients: string[]; // plain array now
}

export const products: Product[] = [
  {
    id: "mane",
    slug: "mane",
    name: "Mane",
    subtitle: "Hair Oil",
    description:
      "On the bottle, she looks dark and quiet — almost black. But warm a few drops between your palms and watch her turn: a deep, breathing red, stained the colour of mandaram. Fourteen botanicals — Amla, Bhringraj, Castor, Hibiscus, Methi, Moringa, Rosemary, Flaxseed and her quiet sisters — slow-infused into a base that remembers Sunday evenings. Massage in. Sleep. Rinse by morning light.",
    price: 28900,
    volume: "100 ml",
    image: "/products/mane.jpg",
    tagline: "Bestseller",
    nights: null,
    accentFrom: "#7A8450",
    accentTo: "#5C6B3A",
    ingredients: [
      "Amla",
      "Bhringraj",
      "Castor Oil",
      "Hibiscus",
      "Methi",
      "Moringa",
      "Rosemary",
      "Flaxseed",
    ],
  },
  {
    id: "neelam",
    slug: "neelam",
    name: "Neelam",
    subtitle: "Blue Bhring Oil",
    description:
      "She sits dark in the bottle — indigo quiet, bhringraj patient. Massaged in, she warms to her work: a deep, slow nourishing, a return to the dark, lustrous hair that feels like your own. Botanical, intentional, rooted in ritual — not in trend.",
    price: 21900,
    volume: "100 ml",
    image: "/products/neelam.jpg",
    tagline: "Traditional",
    nights: null,
    accentFrom: "#3A4D5C",
    accentTo: "#1F2E3A",
    ingredients: [
      "Indigo",
      "Bhringraj",
      "Amla",
      "Brahmi",
      "Sesame",
    ],
  },
  {
    id: "ojas",
    slug: "ojas",
    name: "Ojas",
    subtitle: "Power Mix Hair Mask",
    description:
      "A weekly ritual in powder form — hibiscus, fenugreek, amla, bhringraj, brahmi, sesame — slow-dried and hand-blended. Mix it fresh each time: with some water, tea decoction, your favourite oil, or curd (whatever suits you). Apply. Wait. Rinse. Hair that feels fed, not just coated.",
    price: 18900,
    volume: "100 g",
    image: "/products/ojas.jpg",
    tagline: "Weekly ritual",
    nights: null,
    accentFrom: "#B8860B",
    accentTo: "#8C6708",
    ingredients: [
      "Hibiscus",
      "Fenugreek",
      "Amla",
      "Bhringraj",
      "Brahmi",
      "Sesame",
    ],
  },
  {
    id: "karu",
    slug: "karu",
    name: "Kāru",
    subtitle: "Neem Wood Comb",
    description:
      "One piece of neem wood. Carved by hand, finished by patience. Anti-bacterial by nature, gentle by design — a comb that doesn't tug, doesn't snap, doesn't pretend. The kind of thing you remember from a South Indian home. No plastic. No lacquer. No compromise.",
    price: 18900,
    volume: "1 piece",
    image: "/products/karu.jpg",
    tagline: "Hand-carved",
    nights: null,
    accentFrom: "#8C6F4A",
    accentTo: "#5C4A2F",
    ingredients: [
      "Neem Wood",
      "Hand-carved",
      "Anti-bacterial",
      "Plastic-free",
    ],
  },
  {
    id: "resham",
    slug: "resham",
    name: "Resham",
    subtitle: "Everyday Night Oil",
    description:
      "A weightless, everyday night oil designed to seal the lengths, block humidity, and tame flyaways. Formulated with premium Hemisqualane and a touch of botanical wax to give you that glassy, sleek finish without the grease. Apply 2–3 drops to the ends of your hair every night before bed. Wash out on your regular hair wash day.",
    price: 49900,
    volume: "30 ml",
    image: "/products/resham-packaging.png",
    tagline: "Silk, for your ends",
    nights: null,
    accentFrom: "#B85D43",
    accentTo: "#9F4B33",
    ingredients: [
      "Hemisqualane",
      "Caprylic/Capric Triglyceride",
      "Saffron-Infused Jojoba Oil",
      "Candelilla Wax",
      "Patchouli Essential Oil",
      "Tocopherol",
    ],
  },
];

// Helper to find a product by ID (for cart operations)
export function findProductById(id: string): Product | undefined {
  return products.find((p) => p.id === id);
}
