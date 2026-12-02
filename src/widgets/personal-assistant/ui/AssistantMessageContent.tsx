"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** Some providers escape Markdown formatting. Restore only known formatting, never code. */
export function normalizeAssistantMarkdown(content: string): string {
	let fence: { marker: string; length: number } | null = null;
	return content.split("\n").map((line) => {
		const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/);
		if (marker) {
			if (!fence) fence = { marker: marker[1][0], length: marker[1].length };
			else if (marker[1][0] === fence.marker && marker[1].length >= fence.length) fence = null;
			return line;
		}
		if (fence || /^(?: {4}|\t)/.test(line)) return line;
		return line
			.replace(/^(\s{0,3})\\(#{1,6})\s/, "$1$2 ")
			.replace(/^(\s*)\\([-+*])\s/, "$1$2 ")
			.split(/(`+[^`]*`+)/g)
			.map((part, index) => index % 2 ? part : part.replace(/\\\*\\\*(.+?)\\\*\\\*/g, "**$1**"))
			.join("");
	}).join("\n");
}

/** Safe, semantic Markdown: raw HTML is never rendered and URLs use the default safe transform. */
export function AssistantMessageContent({ content }: { content: string }) {
	return (
		<div dir="auto" className="min-w-0 space-y-3 break-words text-sm leading-7 [overflow-wrap:anywhere]">
			<ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{
				h1: ({ children }) => <h3 className="border-b border-border pb-2 text-lg font-bold leading-8 text-primary">{children}</h3>,
				h2: ({ children }) => <h3 className="border-b border-border pb-2 text-base font-bold leading-7 text-primary">{children}</h3>,
				h3: ({ children }) => <h4 className="text-sm font-bold text-primary">{children}</h4>,
				p: ({ children }) => <p className="whitespace-pre-wrap">{children}</p>,
				strong: ({ children }) => <strong className="font-bold text-foreground">{children}</strong>,
				ul: ({ children }) => <ul className="list-disc space-y-1.5 ps-5 marker:text-primary">{children}</ul>,
				ol: ({ children }) => <ol className="list-decimal space-y-1.5 ps-5 marker:font-semibold marker:text-primary">{children}</ol>,
				li: ({ children }) => <li className="ps-1 [&>p]:inline">{children}</li>,
				blockquote: ({ children }) => <blockquote className="space-y-2 rounded-e-xl border-s-3 border-primary bg-primary/5 px-3 py-2 text-muted-foreground">{children}</blockquote>,
				hr: () => <hr className="my-4 border-border" />,
				a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary">{children}</a>,
				// Do not load remote images emitted by the assistant (privacy / tracking).
				img: ({ alt }) => <span className="text-muted-foreground">{alt}</span>,
				code: ({ children }) => <code dir="ltr" className="rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[0.85em] [unicode-bidi:isolate]">{children}</code>,
				pre: ({ children }) => <pre dir="ltr" tabIndex={0} aria-label="Code block" className="max-w-full overflow-x-auto rounded-xl border bg-muted/60 p-3 text-start text-xs leading-6 [&>code]:border-0 [&>code]:bg-transparent [&>code]:p-0">{children}</pre>,
				table: ({ children }) => <div role="region" aria-label="Message table" tabIndex={0} className="max-w-full overflow-x-auto rounded-xl border border-border focus-visible:outline-2 focus-visible:outline-ring"><table className="w-full min-w-[32rem] border-collapse text-start text-xs leading-6">{children}</table></div>,
				thead: ({ children }) => <thead className="bg-primary/10 text-foreground">{children}</thead>,
				tr: ({ children }) => <tr className="border-b border-border last:border-b-0 even:bg-muted/30">{children}</tr>,
				th: ({ children, style }) => <th style={style} className="px-3 py-2.5 text-start align-top font-bold">{children}</th>,
				td: ({ children, style }) => <td style={style} className="min-w-28 px-3 py-2.5 align-top">{children}</td>,
			}}>{normalizeAssistantMarkdown(content)}</ReactMarkdown>
		</div>
	);
}
