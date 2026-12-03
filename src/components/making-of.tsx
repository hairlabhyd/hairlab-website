"use client";

import { useEffect, useRef, useState } from "react";
import { Beaker, Droplet, FlaskConical, HandHeart, Sparkles } from "lucide-react";

/**
 * The Making — a calm, editorial look at how HAIR LAB. products are made.
 *
 * Designed to feel like a magazine spread: numbered steps, soft cards,
 * a slow horizontal "process strip" that reveals as you scroll.
 * No video / no autoplay — pure CSS + IntersectionObserver so it stays
 * fast on every phone and respects people who hate auto-playing media.
 *
 * When the founder has real behind-the-scenes photos later, swap the
 * emoji-style icons below for <img src="/making/step-1.jpg" ... /> and
 * the layout stays exactly the same.
 */

const STEPS = [
  {
    n: "01",
    title: "Sourcing",
    body: "Bhringraj leaves from a small farm outside Tirupati. Hibiscus petals, dried in shade. Coconut oil, cold-pressed the same week we infuse.",
    icon: HandHeart,
  },
  {
    n: "02",
    title: "Slow Infusion",
    body: "Herbs go into oil on a low flame for six hours. We watch the colour deepen from pale gold to deep amber. Nothing is rushed.",
    icon: FlaskConical,
  },
  {
    n: "03",
    title: "Straining & Resting",
    body: "The infusion rests overnight, then is strained twice through muslin. What's left is pure, potent, and ready to bottle.",
    icon: Beaker,
  },
  {
    n: "04",
    title: "Bottling by Hand",
    body: "Each bottle is filled, labelled and sealed in our Hyderabad studio. Small batches, every time — so what reaches you is fresh.",
    icon: Droplet,
  },
];

export function MakingOf() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!sectionRef.current) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { threshold: 0.15 }
    );
    obs.observe(sectionRef.current);
    return () => obs.disconnect();
  }, []);

  return (
    <section
      ref={sectionRef}
      id="making"
      className="bg-[#FBF6E9] py-20 sm:py-28 border-y border-[#2C2416]/8 overflow-hidden"
    >
      <div className="max-w-7xl mx-auto px-5 sm:px-8">
        {/* Header */}
        <div className="text-center max-w-2xl mx-auto mb-16">
          <div className="flex items-center justify-center gap-3 mb-5">
            <div className="h-px w-10 bg-[#7A8450]" />
            <span className="text-[11px] tracking-[0.3em] uppercase text-[#5C6B3A]">
              The Making
            </span>
            <div className="h-px w-10 bg-[#7A8450]" />
          </div>
          <h2 className="font-[family-name:var(--font-playfair)] text-4xl sm:text-5xl text-[#2C2416] leading-tight">
            From leaf to bottle.
          </h2>
          <p className="mt-6 text-[#2C2416]/70 leading-relaxed">
            A small studio in Hyderabad. Six hours of slow infusion. Four hands.
            Every bottle carries a little of that patience.
          </p>
        </div>

        {/* Process steps — reveal as section scrolls into view */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 sm:gap-8">
          {STEPS.map((step, idx) => {
            const Icon = step.icon;
            const delay = `${idx * 0.12}s`;
            return (
              <div
                key={step.n}
                className={`relative bg-[#F4ECD8]/60 border border-[#2C2416]/10 rounded-sm p-7 transition-all duration-700 ${
                  visible
                    ? "opacity-100 translate-y-0"
                    : "opacity-0 translate-y-6"
                }`}
                style={{ transitionDelay: visible ? delay : "0s" }}
              >
                {/* Step number — large, faint, behind the icon */}
                <span className="absolute top-4 right-5 font-[family-name:var(--font-playfair)] text-5xl text-[#7A8450]/20 select-none">
                  {step.n}
                </span>

                <Icon
                  className="h-7 w-7 text-[#5C6B3A] mb-5"
                  strokeWidth={1.4}
                />
                <h3 className="font-[family-name:var(--font-playfair)] text-2xl text-[#2C2416] mb-3">
                  {step.title}
                </h3>
                <p className="text-sm text-[#2C2416]/70 leading-relaxed">
                  {step.body}
                </p>
              </div>
            );
          })}
        </div>

        {/* Quiet closing line */}
        <div
          className={`mt-16 text-center transition-all duration-700 ${
            visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-3"
          }`}
          style={{ transitionDelay: visible ? "0.6s" : "0s" }}
        >
          <div className="inline-flex items-center gap-2 text-[#5C6B3A]">
            <Sparkles className="h-4 w-4" strokeWidth={1.4} />
            <span className="text-[11px] tracking-[0.3em] uppercase">
              Handcrafted in small batches · Hyderabad
            </span>
            <Sparkles className="h-4 w-4" strokeWidth={1.4} />
          </div>
        </div>
      </div>
    </section>
  );
}
