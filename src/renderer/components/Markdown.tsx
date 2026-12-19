import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
// The window never navigates or loads remote content, so links become plain
// text with their address and images become their alternative text. Raw HTML
// in the source stays visible text: no rehype-raw here.
const components: Components = {
  a: ({ href = "", children }) => {
    const shown = href.replace(/^mailto:/, "");
    return (
      <span className="link">
        {children}
        {shown && !href.startsWith("#") && children !== shown && (
          <span className="address"> ({shown})</span>
        )}
      </span>
    );
  },
  img: ({ alt }) => <span className="image">{alt}</span>,
  // Wide tables scroll on their own instead of widening the message.
  table: ({ children }) => (
    <div className="table">
      <table>{children}</table>
    </div>
  ),
};
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={components}
        // Addresses are only ever shown as text, so keep them as written.
        urlTransform={(url) => url}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
