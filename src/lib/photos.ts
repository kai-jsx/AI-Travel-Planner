const UA = "ai-travel-planner/0.1 (contact: eagarnandi@gmail.com)";

export type Photo = {
  url: string;
  thumbUrl: string;
  credit: string;      // photographer or source
  license: string;     // e.g. "CC BY-SA 4.0"
  pageUrl: string;     // link to the file page on Commons
};

const photoCache = new Map<string, Photo | null>();

// Fetch file info from Wikimedia Commons for a "File:..." title
export async function getCommonsPhoto(fileTitle: string): Promise<Photo | null> {
  const key = fileTitle.trim();
  if (photoCache.has(key)) return photoCache.get(key)!;

  const title = key.startsWith("File:") ? key : `File:${key}`;
  const url =
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*" +
    "&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=800" +
    `&titles=${encodeURIComponent(title)}`;

  try {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (!res.ok) return null;
    const json = await res.json();
    const page = Object.values(json.query?.pages ?? {})[0] as any;
    const info = page?.imageinfo?.[0];
    if (!info) {
      photoCache.set(key, null);
      return null;
    }

    const meta = info.extmetadata ?? {};
    const photo: Photo = {
      url: info.url,
      thumbUrl: info.thumburl ?? info.url,
      credit: stripHtml(meta.Artist?.value ?? "Wikimedia Commons"),
      license: meta.LicenseShortName?.value ?? "See file page",
      pageUrl: info.descriptionurl,
    };
    photoCache.set(key, photo);
    return photo;
  } catch {
    return null;
  }
}

function stripHtml(s: string) {
  return s.replace(/<[^>]*>/g, "").trim();
}