import { siteURL } from "./site";

/**
 * The single source of truth for who publishes dmark.
 * Launch-day changes to the publisher identity belong here and nowhere else.
 */
export const PUBLISHER = {
  name: "Garmur",
  url: "https://garmur.is",
  /** JSON-LD `@id` of the publisher Organization. */
  organizationId: "https://garmur.is/#organization",
  /** One-line description for copy that introduces the publisher. */
  descriptor: {
    en: "an Icelandic offensive security and research practice",
    is: "íslensk starfsemi í sóknaröryggi og öryggisrannsóknum",
  },
} as const;

/** Schema.org Organization node for the publisher, shared by every page's structured data. */
export const publisherOrganization = {
  "@type": "Organization",
  "@id": PUBLISHER.organizationId,
  name: PUBLISHER.name,
  url: PUBLISHER.url,
  logo: `${siteURL}/brand/garmur/garmur-avatar-1024.png`,
} as const;

/**
 * Privacy, vulnerability-reporting and contact pages of the publisher (garmur.is, under /is
 * and /en only). Garmur publishes no terms page, so the terms link still goes to kastro.is.
 * LAUNCH BLOCKER: point terms at the publisher once it has that page.
 */
export function operatorURL(locale: string, path = "") {
  const host = path === "/terms" ? "kastro.is" : "garmur.is";
  return `https://${host}/${locale === "en" ? "en" : "is"}${path}`;
}
