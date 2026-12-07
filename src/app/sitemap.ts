import type { MetadataRoute } from "next";
import { site } from "@/config/site";

// Built once, with the site. A static build (STATIC_EXPORT=1) requires this to be stated.
export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const pages: { path: string; priority: number }[] = [
    { path: "", priority: 1 },
    { path: "/business", priority: 0.9 },
    { path: "/learn", priority: 0.8 },
    { path: "/methodology", priority: 0.8 },
    { path: "/privacy", priority: 0.3 },
    { path: "/terms", priority: 0.3 },
  ];
  return pages.map((p) => ({
    url: `${site.url}${p.path}`,
    changeFrequency: "monthly",
    priority: p.priority,
  }));
}
