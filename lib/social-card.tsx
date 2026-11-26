import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

type Card = { locale: "is" | "en"; eyebrow: string; heading: string; sub: string; footer: string; showVerdict?: boolean };

/** The renderer cannot resolve CSS variables, so read the palette from the one stylesheet that defines it. */
async function palette() {
  const css = await readFile(join(process.cwd(), "app/globals.css"), "utf8");
  const token = (name: string) => {
    const value = css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i"))?.[1];
    if (!value) throw new Error(`Missing colour token --${name}`);
    return value;
  };
  return { accent: token("garmur-accent"), paper: token("paper"), ink: token("ink"), muted: token("muted"), dim: token("dim"), green: token("green"), red: token("red") };
}

/** One 1200x630 template for every share image so they read as one brand. */
export async function socialCard({ locale, eyebrow, heading, sub, footer, showVerdict }: Card) {
  const c = await palette();
  const pill = (label: string, color: string) => (
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 22px", border: `2px solid ${color}`, borderRadius: 999, color, fontSize: 26 }}>
      <div style={{ width: 14, height: 14, borderRadius: 999, background: color }} />
      {label}
    </div>
  );
  return new ImageResponse(
    <div style={{ display: "flex", width: "100%", height: "100%", background: c.paper, color: c.ink, padding: "56px 64px", flexDirection: "column", fontFamily: "sans-serif" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
          <span style={{ fontSize: 44, fontWeight: 700, letterSpacing: -2 }}>dmark<span style={{ color: c.accent }}>.</span></span>
          <span style={{ fontSize: 20, color: c.muted }}>{locale === "en" ? "Open source" : "Opinn hugbúnaður"}</span>
        </div>
        <span style={{ fontSize: 20, color: c.accent, textTransform: "uppercase", letterSpacing: 2 }}>{eyebrow}</span>
      </div>
      <div style={{ display: "flex", flex: 1, flexDirection: "column", justifyContent: "center", width: 1000 }}>
        <div style={{ display: "flex", fontSize: heading.length > 34 ? 64 : 84, fontWeight: 700, letterSpacing: -2, lineHeight: 1.04 }}>{heading}</div>
        <div style={{ display: "flex", fontSize: 28, color: c.muted, lineHeight: 1.4, marginTop: 24 }}>{sub}</div>
        {showVerdict ? (
          <div style={{ display: "flex", alignItems: "center", gap: 18, marginTop: 34 }}>
            {pill(locale === "en" ? "Not protected" : "Óvarið", c.red)}
            <span style={{ fontSize: 30, color: c.dim }}>→</span>
            {pill(locale === "en" ? "Protected" : "Varið", c.green)}
          </div>
        ) : null}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: `1px solid ${c.dim}55`, paddingTop: 22 }}>
        <span style={{ fontSize: 22 }}>{footer}</span>
        <span style={{ fontSize: 20, color: c.muted }}>{locale === "en" ? "Free · No account · No email" : "Ókeypis · Enginn aðgangur · Ekkert netfang"}</span>
      </div>
    </div>,
    { width: 1200, height: 630, headers: { "X-Robots-Tag": "noindex", "Cache-Control": "public, max-age=86400" } },
  );
}
