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
 * Privacy, terms, vulnerability-reporting and contact pages of the site operator.
 * They still live on kastro.is (under /is and /en only): Garmur has no published policies
 * or mailbox yet. LAUNCH BLOCKER: point these at the publisher once it has them.
 */
export function operatorURL(locale: string, path = "") {
  return `https://kastro.is/${locale === "en" ? "en" : "is"}${path}`;
}
