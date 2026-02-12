import { Editor, MarkdownView, Notice, Plugin, TFile, requestUrl } from "obsidian";

interface ParsedLink {
	title: string;
	url: string;
	authors: string;
}

interface ArxivMetadata {
	title: string;
	authors: string;
	absUrl: string;
}

function sanitizeFilename(name: string): string {
	// Remove characters illegal in filenames: : / \ | < > * ? "
	return name.replace(/[:\\/<>|*?"]/g, "").replace(/\s+/g, " ").trim();
}

function parseSelection(text: string): ParsedLink | null {
	// Extract [Title](URL) part
	const linkMatch = text.match(/\[([^\]]+)\]\(([^)]+)\)/);
	if (!linkMatch) return null;

	const title = linkMatch[1].trim();
	const url = linkMatch[2].trim();

	// Everything after the link
	const rest = text.slice(linkMatch.index! + linkMatch[0].length).trim();

	// Extract author(s): text between — (or --) and the next " - " (keywords separator)
	// Patterns: "— Author" or "— Author - Keywords: ..."
	let authors = "";
	if (rest) {
		// Remove leading em-dash, en-dash, or double-hyphen
		const authorPart = rest.replace(/^[\u2014\u2013—–]+\s*/, "").replace(/^--\s*/, "");
		// Split on " - Keywords:" (case-insensitive) to isolate author from keywords
		const keywordSplit = authorPart.split(/\s*-\s*[Kk]eywords?\s*:\s*/);
		authors = keywordSplit[0].trim();
		// Clean trailing dashes or hyphens left over
		authors = authors.replace(/\s*-\s*$/, "").trim();
	}

	return { title, url, authors };
}

function parseArxivUrl(url: string): string | null {
	const absPattern = /^https?:\/\/(www\.)?arxiv\.org\/abs\/([a-zA-Z0-9.]+)/;
	const pdfPattern = /^https?:\/\/(www\.)?arxiv\.org\/pdf\/([a-zA-Z0-9.]+)/;
	const absMatch = url.match(absPattern);
	if (absMatch) return absMatch[2];
	const pdfMatch = url.match(pdfPattern);
	if (pdfMatch) return pdfMatch[2];
	return null;
}

async function fetchArxivMetadata(arxivId: string): Promise<ArxivMetadata | null> {
	const apiUrl = `http://export.arxiv.org/api/query?id_list=${arxivId}`;
	try {
		const response = await requestUrl({
			url: apiUrl,
			headers: { "User-Agent": "ObsidianArxivLinker/1.0" },
		});
		const parser = new DOMParser();
		const xmlDoc = parser.parseFromString(response.text, "application/xml");
		const entry = xmlDoc.querySelector("entry");
		if (!entry) return null;

		const title = (entry.querySelector("title")?.textContent ?? "")
			.replace(/\n/g, " ")
			.replace(/\s+/g, " ")
			.trim();
		const authors = Array.from(entry.querySelectorAll("author > name"))
			.map((el) => el.textContent ?? "")
			.join(", ");
		const absUrl = `https://arxiv.org/abs/${arxivId}`;

		if (!title) return null;
		return { title, authors, absUrl };
	} catch (e) {
		console.error("arXiv API fetch error:", e);
		return null;
	}
}

export default class ArxivLinkerPlugin extends Plugin {
	private async createAndOpenNote(
		editor: Editor,
		title: string,
		url: string,
		authors: string,
	) {
		const safeTitle = sanitizeFilename(title);
		const filePath = `pages/${safeTitle}.md`;

		// Replace selection with wiki-link
		editor.replaceSelection(`[[${safeTitle}]]`);

		// Check if note already exists
		const existing = this.app.vault.getAbstractFileByPath(filePath);
		if (existing instanceof TFile) {
			const leaf = this.app.workspace.getLeaf(false);
			await leaf.openFile(existing);
			return;
		}

		// Create frontmatter content
		const content = [
			"---",
			`authors: ${authors}`,
			`link: ${url}`,
			"bibdesk:",
			"tags:",
			"  - ",
			"read: false",
			"---",
			"",
		].join("\n");

		try {
			const newFile = await this.app.vault.create(filePath, content);
			const leaf = this.app.workspace.getLeaf(false);
			await leaf.openFile(newFile);
		} catch (e) {
			new Notice(`Failed to create note: ${e}`);
		}
	}

	async onload() {
		this.addCommand({
			id: "convert-paper-to-note",
			name: "Convert paper to note",
			editorCallback: async (editor: Editor, view: MarkdownView) => {
				const selection = editor.getSelection();
				if (!selection) {
					new Notice("No text selected");
					return;
				}

				const parsed = parseSelection(selection);
				if (!parsed) {
					new Notice(
						"Could not parse selection. Expected format: [Title](URL)",
					);
					return;
				}

				await this.createAndOpenNote(
					editor,
					parsed.title,
					parsed.url,
					parsed.authors,
				);
			},
		});

		this.addCommand({
			id: "convert-url-to-note",
			name: "Convert URL to note",
			editorCallback: async (editor: Editor, view: MarkdownView) => {
				const selection = editor.getSelection().trim();
				if (!selection) {
					new Notice("No text selected");
					return;
				}

				const arxivId = parseArxivUrl(selection);
				if (!arxivId) {
					new Notice(
						"Not a valid arXiv URL. Expected: https://arxiv.org/abs/... or https://arxiv.org/pdf/...",
					);
					return;
				}

				new Notice("Fetching arXiv metadata...");
				const metadata = await fetchArxivMetadata(arxivId);
				if (!metadata) {
					new Notice("Failed to fetch metadata from arXiv.");
					return;
				}

				await this.createAndOpenNote(
					editor,
					metadata.title,
					metadata.absUrl,
					metadata.authors,
				);
			},
		});
	}
}
