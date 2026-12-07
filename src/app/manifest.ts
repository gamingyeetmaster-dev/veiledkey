import type { MetadataRoute } from "next";
import { site } from "@/config/site";

// Built once, with the site. A static build (STATIC_EXPORT=1) requires this to be stated.
export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: site.name,
    short_name: site.name,
    description: site.description,
    start_url: "/",
    display: "browser",
    background_color: "#eef1f5",
    theme_color: "#101b33",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
