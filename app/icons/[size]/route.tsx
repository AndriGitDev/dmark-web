import { ImageResponse } from "next/og";
import { iconInk, iconPath, iconTile, iconViewBox } from "@/lib/dmark-icon";

export const runtime = "nodejs";
export const dynamic = "force-static";
export function generateStaticParams() { return ["180", "192", "512"].map(size => ({ size })); }
export async function GET(_request: Request, { params }: { params: Promise<{ size: string }> }) {
  const { size: value } = await params;
  if (!["180", "192", "512"].includes(value)) return new Response("Not found", { status: 404 });
  const size = Number(value);
  // The same "d" outline as app/icon.svg, drawn edge to edge on the near-black tile.
  return new ImageResponse(
    <div style={{ display: "flex", width: "100%", height: "100%", background: iconTile }}>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox={iconViewBox} width={size} height={size}>
        <path fill={iconInk} d={iconPath} />
      </svg>
    </div>,
    { width: size, height: size, headers: { "Cache-Control": "public, max-age=86400", "X-Robots-Tag": "noindex" } },
  );
}
