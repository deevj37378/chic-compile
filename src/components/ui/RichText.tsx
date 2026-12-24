import { Fragment } from "react";
import { inlineSegments } from "@/lib/text/inline";

/** Stylist text with **bold** shown as bold and other Markdown markers removed. Never HTML. */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {inlineSegments(text).map((s, i) => (s.bold ? <strong key={i}>{s.text}</strong> : <Fragment key={i}>{s.text}</Fragment>))}
    </>
  );
}
