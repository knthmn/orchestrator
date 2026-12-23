const SLUG_MAX_LENGTH = 32;

export function slugify(
  name: string,
  fallback: string,
  maxLength = SLUG_MAX_LENGTH,
): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, maxLength)
    .replace(/^-+|-+$/g, "");
  return slug === "" ? fallback : slug;
}
