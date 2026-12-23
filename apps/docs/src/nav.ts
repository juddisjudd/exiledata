/** Every page, in reading order. The sidebar and the previous/next links follow this list. */
export interface NavPage {
  /** The page's file in `content/`, without `.md`, and its address. */
  slug: string;
  title: string;
  group: string;
  /** A wider column, for pages built around a diagram. */
  wide?: boolean;
}

export const NAV: NavPage[] = [
  { slug: "index", title: "Overview", group: "Start" },
  { slug: "downloads", title: "Downloads", group: "Data" },
  { slug: "changes", title: "What changed", group: "Data", wide: true },
  { slug: "endpoints", title: "Endpoints", group: "Data" },
  { slug: "datasets", title: "Patches and versions", group: "Reference" },
  { slug: "schema", title: "Record format", group: "Reference" },
  { slug: "sources", title: "Data sources", group: "Reference" },
  { slug: "file-map", title: "File map", group: "Reference", wide: true },
  { slug: "changelog", title: "Changelog", group: "Reference" }
];

/** Pages that are gone, and the page that took their place. */
export const REDIRECTS: Record<string, string> = {
  api: "endpoints",
  authentication: "endpoints"
};

export function hrefFor(slug: string): string {
  return slug === "index" ? "/" : `/${slug}`;
}
