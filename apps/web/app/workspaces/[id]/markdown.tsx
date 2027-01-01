import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const isWebAddress = (address: string | undefined) => /^https?:\/\//i.test(address ?? "");

const components: Components = {
  // Agents link to files, which are not pages of the dashboard.
  a: ({ children, href }) =>
    isWebAddress(href) ? (
      <a href={href} rel="noreferrer" target="_blank">
        {children}
      </a>
    ) : (
      <code>{children}</code>
    ),
  // Loading an image would tell its server what an agent read.
  img: ({ alt, src }) =>
    typeof src === "string" && isWebAddress(src) ? (
      <a href={src} rel="noreferrer" target="_blank">
        {alt || "Image"}
      </a>
    ) : (
      <span>{alt}</span>
    ),
  table: ({ children }) => (
    <div className="markdown-table">
      <table>{children}</table>
    </div>
  )
};

/** Shows what an agent wrote. HTML in it stays text. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown components={components} remarkPlugins={[remarkGfm]}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
