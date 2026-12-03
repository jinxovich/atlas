import { memo, useId } from "react";
import Markdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";

export function externalUrl(value: string) {
  try {
    const url = new URL(value);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) {
      return url.href;
    }
  } catch {
    return undefined;
  }
}

export const AssistantMarkdown = memo(function AssistantMarkdown({ text }: { text: string }) {
  const fragmentPrefix = `chat-${useId()}-`;
  return <div className="assistant-markdown">
    <Markdown remarkPlugins={[remarkGfm]}
      remarkRehypeOptions={{ clobberPrefix: "", footnoteLabel: "Сноски", footnoteBackLabel: "Вернуться к тексту" }}
      rehypePlugins={[rehypeRaw, [rehypeSanitize, { ...defaultSchema, clobberPrefix: fragmentPrefix }]]}
      urlTransform={(value, key) => {
        if (key === "href" && value.startsWith("#")) return `#${fragmentPrefix}${value.slice(1)}`;
        const url = externalUrl(value);
        return key === "src" && !url?.startsWith("https:") ? undefined : url;
      }}
      components={{
        a: ({ node: _, href, children, ...props }) => href
          ? <a {...props} href={href} target={href.startsWith("#") ? undefined : "_blank"} rel="noopener noreferrer">{children}</a>
          : <span>{children}</span>,
        img: ({ node: _, src, alt, title }) => src
          ? <img src={src} alt={alt ?? ""} title={title} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
          : alt ? <span>{alt}</span> : null,
        table: ({ node: _, ...props }) => <div className="assistant-table"><table {...props} /></div>,
      }}>
      {text}
    </Markdown>
  </div>;
});
