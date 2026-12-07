import { ImageResponse } from "next/og";
import { site } from "@/config/site";

// Built once, with the site. A static build (STATIC_EXPORT=1) requires this to be stated.
export const dynamic = "force-static";

export const alt = `${site.name}: is the public key behind your Bitcoin already public?`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const KEY = "0279be667ef9dcbbac55a06295ce870b07029bfc";

export default function Image() {
  const cells = KEY.split("");
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#eef1f5",
          color: "#101b33",
          padding: "64px 72px",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", fontSize: 30, fontWeight: 700 }}>{site.name}</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 68, fontWeight: 700, lineHeight: 1.05, letterSpacing: -2, maxWidth: 980 }}>
            Is the public key behind your Bitcoin already public?
          </div>
          <div style={{ display: "flex", marginTop: 44 }}>
            {cells.map((c, i) => {
              const veiled = i < 20;
              return (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 24,
                    height: 38,
                    marginRight: 2,
                    fontSize: 22,
                    fontWeight: 700,
                    color: "#c0273e",
                    background: veiled ? "#0e6f6e" : "#ffffff",
                    borderBottom: veiled ? "0" : "4px solid #c0273e",
                    opacity: veiled ? (i % 2 === 0 ? 1 : 0.72) : 1,
                  }}
                >
                  {veiled ? "" : c}
                </div>
              );
            })}
          </div>
        </div>
        <div style={{ display: "flex", fontSize: 28, color: "#55607a" }}>
          Deterministic rules. On-chain evidence. No private keys, no account.
        </div>
      </div>
    ),
    size,
  );
}
