import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AutoRAGAgent } from "../../src/agent/agent.ts";
import {
	ANSWER_CITATION_RULE,
	CORPUS_GROUNDED_RULE,
	EXTRA_PASS_CORPUS_RULE,
	FAST_PASS_CITATION_RULE,
	REFINEMENT_FINAL_CITATION_RULE,
} from "../../src/agent/answer-guidelines.ts";
import { createSearchAllDocumentsTool, SEARCH_ALL_DOCUMENTS_TOOL_NAME } from "../../src/agent/search-all-tool.ts";
import { createSearchMinSyncDocumentsTool } from "../../src/agent/search-minsync-tool.ts";
import { createSingleDatasourceSearchTools } from "../../src/agent/search-single-datasource-tool.ts";
import { buildSystemPrompt } from "../../src/agent/system-prompt.ts";
import { baselineJev } from "../helpers/baseline-jev.ts";

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "autorag-citation-prompt-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function agent(): AutoRAGAgent {
	return new AutoRAGAgent({
		searchPaths: [root],
		memoryPath: join(root, "memory.json"),
		workspacePath: root,
		minSync: { autoInstall: false },
		jev: baselineJev(),
	});
}

describe("citation / corpus grounding prompt wiring", () => {
	it("keeps EvidenceLedger citation tokens in ANSWER_CITATION_RULE and system Answer Guidelines", () => {
		expect(ANSWER_CITATION_RULE).toContain("[eN]");
		expect(ANSWER_CITATION_RULE).toContain("[e3]");
		const prompt = buildSystemPrompt({
			toolNames: ["search_all_documents", "semantic_search_local_docs", "grep"],
		});
		expect(prompt).toContain(ANSWER_CITATION_RULE);
		expect(prompt).toContain(CORPUS_GROUNDED_RULE);
		expect(CORPUS_GROUNDED_RULE).toContain("search_all_documents");
		expect(CORPUS_GROUNDED_RULE).toContain("[eN]");
	});

	it("omits CORPUS_GROUNDED_RULE when no corpus search tools are registered", () => {
		const prompt = buildSystemPrompt({ toolNames: ["bash", "calculator"] });
		expect(prompt).not.toContain(CORPUS_GROUNDED_RULE);
		expect(prompt).toContain(ANSWER_CITATION_RULE);
	});

	it("wires FAST_PASS_CITATION_RULE into both fast-answer turn prompts", () => {
		const instance = agent();
		const sequential = instance.buildFastAnswerPrompt("refund code?", {}, "[e1] /docs/a.md\nVIP refund");
		const parallel = instance.buildParallelFastAnswerPrompt("refund code?", {});
		expect(sequential).toContain(FAST_PASS_CITATION_RULE);
		expect(parallel).toContain(FAST_PASS_CITATION_RULE);
		expect(FAST_PASS_CITATION_RULE).toContain("[eN]");
	});

	it("wires EXTRA_PASS_CORPUS_RULE into the extra-route turn prompt", () => {
		const prompt = agent().buildExtraPrompt("what is REFUND-VIP-7742?");
		expect(prompt).toContain(EXTRA_PASS_CORPUS_RULE);
		expect(EXTRA_PASS_CORPUS_RULE).toContain("search");
		expect(EXTRA_PASS_CORPUS_RULE).toContain("[eN]");
	});

	it("wires REFINEMENT_FINAL_CITATION_RULE when no first answer was delivered", () => {
		const prompt = agent().buildRefinementPrompt("refund?", {}, undefined, false);
		expect(prompt).toContain(REFINEMENT_FINAL_CITATION_RULE);
		expect(REFINEMENT_FINAL_CITATION_RULE).toContain("[eN]");
	});
});

describe("retrieval tool descriptions require [eN] citation tokens", () => {
	it("mentions [eN] on search_all_documents and semantic_search_local_docs", () => {
		const all = createSearchAllDocumentsTool({
			searchAllDocuments: async () => ({ results: [], diagnostics: [] }),
		});
		expect(all.name).toBe(SEARCH_ALL_DOCUMENTS_TOOL_NAME);
		expect(all.description).toContain("[eN]");

		const minsync = createSearchMinSyncDocumentsTool(() => {
			throw new Error("unused");
		});
		expect(minsync.description).toContain("[eN]");
	});

	it("mentions [eN] on per-datasource search tools", () => {
		const tools = createSingleDatasourceSearchTools(
			{
				searchSingleDatasourceDocuments: async () => ({ results: [], diagnostics: [] }),
			},
			[{ datasourceId: "kakao", description: "KakaoTalk chats", instanceScopes: ["/kakao/default"] }],
		);
		expect(tools[0]?.description).toContain("[eN]");
	});
});
