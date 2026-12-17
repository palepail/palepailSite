import { ART_FILES } from './art-manifest';

/** Where painted art is served from (files live in src/resources/potion-crawl/art). */
export const ART_BASE = '/resources/potion-crawl/art/';

/**
 * The image for an art key such as 'enemies/bat' or 'relics/emberCore', or null when there's no
 * painted art for it yet (callers then show the emoji). Keys and sizes are listed in
 * tools/potion-crawl-art/PROMPTS.md; run `npm run crawl-art` after adding images.
 */
export function artUrl(key: string | null | undefined): string | null {
  const file = key ? ART_FILES.get(key) : undefined;
  return file ? ART_BASE + file : null;
}
