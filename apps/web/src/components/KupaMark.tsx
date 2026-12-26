import type { SVGProps } from "react";

/** The shapes of the app icon in one color, for rows where every other icon is a plain glyph. */
export function KupaMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
      <rect x="2" y="2" width="3" height="12" rx=".75" />
      <path d="M14 2h-3.75L6.125 8l4.125 6H14L9.875 8Z" />
    </svg>
  );
}
