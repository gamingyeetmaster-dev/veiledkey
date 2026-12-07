import type { Metadata } from "next";
import { site } from "@/config/site";

/** The generated preview image (src/app/opengraph-image.tsx). */
const PREVIEW = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  alt: `${site.name}: is the public key behind your Bitcoin already public?`,
};

/**
 * Metadata for one page. Next.js replaces the layout's Open Graph and Twitter
 * blocks wholesale when a page sets its own, and the preview image goes with
 * them, so every field is given here, the image included. Each page's social
 * preview then carries its own address, title and description.
 */
export function pageMeta(path: string, title: string, description: string): Metadata {
  const social = `${title} | ${site.name}`;
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: site.name,
      locale: "en_US",
      url: path,
      title: social,
      description,
      images: [PREVIEW],
    },
    twitter: { card: "summary_large_image", title: social, description, images: [PREVIEW] },
  };
}
