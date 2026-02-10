import { Editor, MarkdownView, Notice, Plugin, TFile } from "obsidian";

interface ParsedLink {
	title: string;
	url: string;
	authors: string;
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

export default class ArxivLinkerPlugin extends Plugin {
	async onload() {
		this.addCommand({
			id: "convert-link-to-note",
			name: "Convert paper link to note",
			editorCallback: async (editor: Editor, view: MarkdownView) => {
				const selection = editor.getSelection();
				if (!selection) {
					new Notice("No text selected");
					return;
				}

				const parsed = parseSelection(selection);
				if (!parsed) {
					new Notice("Could not parse selection. Expected format: [Title](URL)");
					return;
				}

				const { title, url, authors } = parsed;
				const safeTitle = sanitizeFilename(title);
				const filePath = `pages/${safeTitle}.md`;

				// Replace selection with wiki-link
				editor.replaceSelection(`[[${safeTitle}]]`);

				// Check if note already exists
				const existing = this.app.vault.getAbstractFileByPath(filePath);
				if (existing instanceof TFile) {
					// Navigate to existing note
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
			},
		});
	}
}
