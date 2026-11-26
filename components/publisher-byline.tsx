import type { MouseEventHandler, ReactNode } from "react";
import { GarmurBylineEn, GarmurBylineIs } from "@/components/brand/GarmurLogo";
import { PUBLISHER } from "@/lib/publisher";

/**
 * The drawn publisher by-line ("frá Garmi" / "by Garmur") from the Garmur brand pack, linking to
 * the publisher. The artwork's own accessible name is the by-line text, so the link reads
 * "by Garmur" (or "frá Garmi") to assistive technology, exactly as it reads on screen.
 */
export function PublisherByline({
  locale,
  className,
  newTab,
  onClick,
  children,
}: {
  locale: string;
  className?: string;
  newTab?: boolean;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
  children?: ReactNode;
}) {
  const Byline = locale === "en" ? GarmurBylineEn : GarmurBylineIs;
  return (
    <a
      className={className ? `publisher-link ${className}` : "publisher-link"}
      href={PUBLISHER.url}
      target={newTab ? "_blank" : undefined}
      rel="noopener"
      onClick={onClick}
    >
      <Byline className="publisher-byline" focusable="false" />
      {children}
    </a>
  );
}
