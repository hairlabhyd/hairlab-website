import { redirect } from "next/navigation";

// The founder-facing admin lives at /admin/orders. This page exists so
// the obvious URL — /admin — takes you there instead of a 404 (the
// cheat sheet and the status panel both reference it).
export default function AdminIndexPage() {
  redirect("/admin/orders");
}
