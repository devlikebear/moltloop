import { Fragment, type ReactNode } from "react";
import { parse, type Block, type Inline } from "../markdown";
// Claude's reply as structure: headings, numbered points as cards, code as
// code. Rendered from a tree, so the text is never treated as HTML.
export function Markdown({ text }: { text: string }) {
  return <div className="md">{parse(text).map(block)}</div>;
}

function block(b: Block, key: number): ReactNode {
  switch (b.t) {
    case "h":
      return (
        <p key={key} className={`md-h md-h${Math.min(b.level, 3)}`}>
          {spans(b.c)}
        </p>
      );
    case "p":
      return <p key={key}>{spans(b.c)}</p>;
    case "hr":
      return <hr key={key} />;
    case "code":
      return (
        <pre key={key} data-lang={b.lang || undefined}>
          <code>{b.v}</code>
        </pre>
      );
    case "quote":
      return <blockquote key={key}>{b.blocks.map(block)}</blockquote>;
    case "list": {
      const items = b.items.map((it, k) => (
        <li key={k}>
          {b.ordered && (
            <b className="md-n" aria-hidden="true">
              {b.start + k}
            </b>
          )}
          <div>{it.blocks.map(block)}</div>
        </li>
      ));
      return b.ordered ? (
        <ol key={key} start={b.start}>
          {items}
        </ol>
      ) : (
        <ul key={key}>{items}</ul>
      );
    }
  }
}

function spans(list: Inline[]): ReactNode {
  return list.map((n, k) => {
    switch (n.t) {
      case "text":
        return <Fragment key={k}>{n.v}</Fragment>;
      case "strong":
        return <strong key={k}>{spans(n.c)}</strong>;
      case "em":
        return <em key={k}>{spans(n.c)}</em>;
      case "code":
        return <code key={k}>{n.v}</code>;
      case "link":
        // Links open nowhere from inside the app; the address shows on hover.
        return (
          <span key={k} className="md-link" title={n.href}>
            {spans(n.c)}
          </span>
        );
    }
  });
}
