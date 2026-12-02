// Limit spoken output only; the caller keeps the complete canonical reply.
export function speechChunks(markdown: string): string[] {
	const text = markdown
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/https?:\/\/\S+|www\.\S+/gi, " ")
		.replace(/<[^>]*>/g, " ")
		.replace(/[`*_~#>|]/g, " ")
		.replace(/(^|\n)\s*(?:[-+] |\d+[.)] )/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	const characters = Array.from(text).slice(0, 800);
	const chunks: string[] = [];
	while (characters.length && chunks.length < 4) {
		let boundary = Math.min(200, characters.length);
		if (characters.length > 200) {
			// Prefer a nearby word/sentence boundary without sacrificing most of a chunk.
			while (boundary > 100 && !/[\s.!?؟،؛]/u.test(characters[boundary - 1])) boundary -= 1;
			if (boundary === 100) boundary = 200;
		}
		const chunk = characters.splice(0, boundary).join("").trim();
		if (chunk) chunks.push(chunk);
	}
	return chunks;
}
