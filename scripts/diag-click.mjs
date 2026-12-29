(() => {
  const out = [];
  try {
    const btn = Array.from(document.querySelectorAll("button")).find((x) => x.textContent.includes("I'VE PAID"));
    if (!btn) return "button not found";
    const r = btn.getBoundingClientRect();
    const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    out.push("TOP AT POINT: " + el.tagName + "." + String(el.className).slice(0, 90));
    const chain = (node) => {
      const c = [];
      let q = node;
      while (q && q !== document.body) {
        const cs = getComputedStyle(q);
        if (cs.position !== "static" || cs.zIndex !== "auto")
          c.push(q.tagName + " z=" + cs.zIndex + " " + String(q.className).slice(0, 40));
        q = q.parentElement;
      }
      return c.join(" > ");
    };
    out.push("BTN PATH: " + chain(btn));
    out.push("TOP PATH: " + chain(el));
  } catch (e) {
    out.push("ERR: " + e.message);
  }
  return out.join("\n");
})()
