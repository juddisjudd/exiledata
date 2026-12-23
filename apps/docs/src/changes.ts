import { DATA_ORIGIN } from "./downloads.js";

export const CHANGES_PLACEHOLDER = "<!-- changes-browser -->";

export function changesBrowser(dataOrigin = DATA_ORIGIN): string {
  const index = `${dataOrigin}/changes/index.json`;
  return (
    `<script src="/json-viewer.js" defer></script>\n` +
    `<div id="changes" class="dl" data-base="${dataOrigin}">` +
    `<noscript><p class="dl-status">This page needs JavaScript. Every compared patch is listed at ` +
    `<a href="${index}">${index.replace("https://", "")}</a>.</p></noscript>` +
    `</div>\n<script src="/changes.js" defer></script>\n`
  );
}
