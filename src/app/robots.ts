import type { MetadataRoute } from "next";
import { site } from "@/config/site";

// Built once, with the site. A static build (STATIC_EXPORT=1) requires this to be stated.
export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/"] }],
    sitemap: `${site.url}/sitemap.xml`,
    host: site.url,
  };
}
