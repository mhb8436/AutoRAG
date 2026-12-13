import { isAbsolute } from "node:path";
import { evidenceChunkKey } from "../retrieval/evidence-id.ts";
import type { CitationNumbers } from "./citation-numbers.ts";
import { answerMarkers } from "./citations.ts";
import { type EvidenceLedger, isRegularFile, type LedgerEntry } from "./evidence-ledger.ts";
import { findUnverifiedLineClaims, findUnverifiedPageClaims } from "./location-claims.ts";
import type {
	AutoRAGEmittedResult,
	AutoRAGEvidenceRef,
	AutoRAGMappingEntry,
	AutoRAGResultsDetails,
} from "./results.ts";
import type { SearchDocumentDiagnostic } from "./search-documents.ts";

const MAX_EXCERPT_CHARS = 400;
const MAX_CLAIM_CHARS = 280;
const CLAIM_LOOKBACK_CHARS = 600;
export const UNCITE_SAFETY_NET_MAX_SOURCES = 5;
export const UNCITE_SAFETY_NET_DIAGNOSTIC_CODE = "uncited-answer-with-evidence" as const;

const SENTENCE_END = /[.!?。！？]/u;
const LEADING_LIST_MARK = /^[\s\-*•>]+/u;
const EVIDENCE_MARKER_TEXT = /\[(?:e\d+(?:,\s*)?)+\]|\[file:[^\]]*\]/gu;
const LEADING_BLANK = /^[ \t]*/u;

export interface DerivedAnswer {
	readonly details: AutoRAGResultsDetails;
	readonly diagnostics: readonly SearchDocumentDiagnostic[];
}

interface CitedSource {
	readonly number: number;
	readonly refs: AutoRAGEvidenceRef[];
	readonly chunkKeys: Set<string>;
	readonly claim: string;
}

export function citedChunkKey(ref: { readonly source: string; readonly content?: string }): string {
	return evidenceChunkKey(ref.source, ref.content ?? "");
}

function claimBefore(text: string, end: number): string {
	const window = text.slice(Math.max(0, end - CLAIM_LOOKBACK_CHARS), end);
	const lineStart = window.lastIndexOf("\n") + 1;
	const line = window.slice(lineStart).replace(EVIDENCE_MARKER_TEXT, "");
	let start = 0;
	for (let index = line.length - 2; index >= 0; index--) {
		if (SENTENCE_END.test(line.charAt(index)) && /\s/u.test(line.charAt(index + 1))) {
			start = index + 2;
			break;
		}
	}
	const claim = line.slice(start).replace(LEADING_LIST_MARK, "").replace(/\s+/gu, " ").trim();
	return claim.length > MAX_CLAIM_CHARS ? `${claim.slice(0, MAX_CLAIM_CHARS)}…` : claim;
}

export interface CitedChunk {
	readonly key: string;
	readonly source: string;
	readonly content: string;
	readonly sentences: readonly string[];
}

export function citedChunks(
	text: string,
	ledger: EvidenceLedger,
	options: { readonly allowLocalFiles: boolean },
): CitedChunk[] {
	const isFile = (path: string): boolean => options.allowLocalFiles && isAbsolute(path) && isRegularFile(path);
	const chunks = new Map<string, { source: string; content: string; sentences: string[] }>();
	for (const marker of answerMarkers(text, isFile)) {
		if (marker.kind === "number") continue;
		const references = marker.kind === "evidence" ? marker.ids : [marker.path];
		const sentence = claimBefore(text, marker.start);
		for (const reference of references) {
			for (const ref of ledger.lookup(reference, options)) {
				const key = citedChunkKey(ref);
				const chunk = chunks.get(key) ?? { source: ref.source, content: ref.content ?? "", sentences: [] };
				if (sentence !== "" && !chunk.sentences.includes(sentence)) chunk.sentences.push(sentence);
				chunks.set(key, chunk);
			}
		}
	}
	return [...chunks].map(([key, chunk]) => ({ key, ...chunk }));
}

export function deriveResultsFromAnswer(
	text: string,
	ledger: EvidenceLedger,
	options: {
		readonly allowLocalFiles: boolean;
		readonly numbers: CitationNumbers;
		readonly excludedChunks?: ReadonlySet<string>;
	},
): DerivedAnswer {
	const isFile = (path: string): boolean => options.allowLocalFiles && isAbsolute(path) && isRegularFile(path);
	const sources = new Map<string, CitedSource>();
	const dropped = new Set<string>();
	let answer = "";
	let cursor = 0;
	let lastEmitted: { readonly number: number; readonly end: number } | undefined;

	const cite = (reference: string, claimEnd: number): number | undefined => {
		const found = ledger.lookup(reference, options);
		if (found.length === 0) {
			dropped.add(reference);
			return undefined;
		}
		const refs = found.filter((ref) => options.excludedChunks?.has(citedChunkKey(ref)) !== true);
		const [primary] = refs;
		if (primary === undefined) return undefined;
		let cited = sources.get(primary.source);
		if (cited === undefined) {
			cited = {
				number: options.numbers.numberFor(primary.source),
				refs: [],
				chunkKeys: new Set(),
				claim: claimBefore(text, claimEnd),
			};
			sources.set(primary.source, cited);
		}
		for (const ref of refs) {
			const chunkKey = citedChunkKey(ref);
			if (cited.chunkKeys.has(chunkKey)) continue;
			cited.chunkKeys.add(chunkKey);
			cited.refs.push(ref);
		}
		return cited.number;
	};

	for (const marker of answerMarkers(text, isFile)) {
		answer += text.slice(cursor, marker.start);
		cursor = marker.end;
		if (marker.kind === "number") {
			dropped.add(`[${marker.number}]`);
			continue;
		}
		const references = marker.kind === "evidence" ? marker.ids : [`file:${marker.path}`];
		const numbers: number[] = [];
		for (const reference of references) {
			const number = cite(marker.kind === "file" ? marker.path : reference, marker.start);
			if (number !== undefined && !numbers.includes(number)) numbers.push(number);
		}
		if (numbers.length === 0) continue;
		const adjacent = lastEmitted !== undefined && text.slice(lastEmitted.end, marker.start).trim() === "";
		const fresh = numbers.filter((number) => !(adjacent && lastEmitted?.number === number));
		lastEmitted = { number: numbers[numbers.length - 1] as number, end: marker.end };
		if (fresh.length === 0) continue;
		const leading = LEADING_BLANK.exec(text.slice(marker.start, marker.end))?.[0] ?? "";
		answer += leading + fresh.map((number) => `[${number}]`).join("");
	}
	answer += text.slice(cursor);

	const results: AutoRAGEmittedResult[] = [];
	const mapping: AutoRAGMappingEntry[] = [];
	for (const [source, cited] of sources) {
		const [primary] = cited.refs;
		if (primary === undefined) continue;
		results.push({
			number: cited.number,
			title:
				source
					.split(/[\\/]/u)
					.filter((part) => part.length > 0)
					.pop() ?? source,
			summary: cited.claim,
			evidence: cited.refs.map((ref) => {
				const excerpt = (ref.content ?? "").replace(/\s+/gu, " ").trim().slice(0, MAX_EXCERPT_CHARS);
				return {
					excerpt,
					...(ref.lineNumber !== undefined ? { lineNumber: ref.lineNumber } : {}),
					...(ref.lineEnd !== undefined ? { lineEnd: ref.lineEnd } : {}),
					...(ref.pageStart !== undefined ? { pageStart: ref.pageStart } : {}),
					...(ref.pageEnd !== undefined ? { pageEnd: ref.pageEnd } : {}),
					...(ref.startSec !== undefined ? { startSec: ref.startSec } : {}),
					...(ref.endSec !== undefined ? { endSec: ref.endSec } : {}),
					...(ref.mediaKind !== undefined ? { mediaKind: ref.mediaKind } : {}),
					...(ref.section !== undefined ? { section: ref.section } : {}),
				};
			}),
		});
		mapping.push({
			number: cited.number,
			source,
			method: primary.method,
			content: primary.content ?? "",
			evidenceRefs: cited.refs,
		});
	}

	const diagnostics: SearchDocumentDiagnostic[] = [];
	if (dropped.size > 0) {
		diagnostics.push({
			code: "citation-without-result",
			severity: "warning",
			message: `Dropped ${dropped.size} answer citation(s) that matched no evidence retrieved in this conversation: ${[...dropped].join(", ")}. Every remaining citation resolves to a recorded source.`,
			source: "agent",
		});
	}
	const unverifiedLines = findUnverifiedLineClaims(
		answer,
		[...sources.values()].flatMap((cited) =>
			cited.refs.map((ref) => ({ lineStart: ref.lineNumber, lineEnd: ref.lineEnd })),
		),
	);
	if (unverifiedLines.length > 0) {
		diagnostics.push({
			code: "line-reference-unverified",
			severity: "warning",
			message: `The answer names line number(s) ${unverifiedLines.join(", ")} that no cited evidence covers. Trust results[].evidence lineNumber/lineEnd, which the harness measured, over the answer's prose.`,
			source: "agent",
		});
	}
	const unverifiedPages = findUnverifiedPageClaims(
		answer,
		[...sources.values()].flatMap((cited) =>
			cited.refs.map((ref) => ({ pageStart: ref.pageStart, pageEnd: ref.pageEnd })),
		),
	);
	if (unverifiedPages.length > 0) {
		diagnostics.push({
			code: "page-reference-unverified",
			severity: "warning",
			message: `The answer names page number(s) ${unverifiedPages.join(", ")} that no cited evidence covers. Trust results[].evidence pageStart/pageEnd, which the parser measured, over the answer's prose.`,
			source: "agent",
		});
	}
	return { details: { answer: answer.trim(), results, mapping, warnings: [] }, diagnostics };
}

function sourceTitle(source: string): string {
	return (
		source
			.split(/[\\/]/u)
			.filter((part) => part.length > 0)
			.pop() ?? source
	);
}

function entryToRef(entry: LedgerEntry): AutoRAGEvidenceRef {
	return {
		method: entry.method,
		source: entry.source,
		content: entry.content,
		retrieverMix: [...entry.retrieverMix],
		...(entry.retrievalResultId !== undefined ? { retrievalResultId: entry.retrievalResultId } : {}),
		...(entry.chunkIndex !== undefined ? { chunkIndex: entry.chunkIndex } : {}),
		...(entry.lineNumber !== undefined ? { lineNumber: entry.lineNumber } : {}),
		...(entry.lineEnd !== undefined ? { lineEnd: entry.lineEnd } : {}),
		...(entry.pageStart !== undefined ? { pageStart: entry.pageStart } : {}),
		...(entry.pageEnd !== undefined ? { pageEnd: entry.pageEnd } : {}),
		...(entry.startSec !== undefined ? { startSec: entry.startSec } : {}),
		...(entry.endSec !== undefined ? { endSec: entry.endSec } : {}),
		...(entry.mediaKind !== undefined ? { mediaKind: entry.mediaKind } : {}),
		...(entry.section !== undefined ? { section: entry.section } : {}),
		...(entry.parserType !== undefined ? { parserType: entry.parserType } : {}),
		...(entry.documentType !== undefined ? { documentType: entry.documentType } : {}),
		...(entry.documentArea !== undefined ? { documentArea: entry.documentArea } : {}),
		...(entry.evidenceType !== undefined ? { evidenceType: entry.evidenceType } : {}),
	};
}

function answerHasResolvableCitation(
	text: string,
	ledger: EvidenceLedger,
	options: { readonly allowLocalFiles: boolean },
): boolean {
	const isFile = (path: string): boolean => options.allowLocalFiles && isAbsolute(path) && isRegularFile(path);
	for (const marker of answerMarkers(text, isFile)) {
		if (marker.kind === "number") continue;
		const references = marker.kind === "evidence" ? marker.ids : [marker.path];
		for (const reference of references) {
			if (ledger.lookup(reference, options).length > 0) return true;
		}
	}
	return false;
}

function orderedLedgerEntries(ledger: EvidenceLedger): LedgerEntry[] {
	const entries = ledger.list();
	const shown: LedgerEntry[] = [];
	const rest: LedgerEntry[] = [];
	for (const entry of entries) {
		if (ledger.hasShown(entry.id)) shown.push(entry);
		else rest.push(entry);
	}
	return [...shown, ...rest];
}

export function applyUncitedEvidenceSafetyNet(
	derived: DerivedAnswer,
	text: string,
	ledger: EvidenceLedger,
	options: {
		readonly allowLocalFiles: boolean;
		readonly numbers: CitationNumbers;
	},
): DerivedAnswer {
	if (derived.details.results.length > 0) return derived;
	if (answerHasResolvableCitation(text, ledger, options)) return derived;
	const ordered = orderedLedgerEntries(ledger);
	if (ordered.length === 0) return derived;

	const chunksBySource = new Map<string, LedgerEntry[]>();
	const sourceOrder: string[] = [];
	for (const entry of ordered) {
		const existing = chunksBySource.get(entry.source);
		if (existing === undefined) {
			sourceOrder.push(entry.source);
			chunksBySource.set(entry.source, [entry]);
			continue;
		}
		existing.push(entry);
	}
	const promotedSources = sourceOrder.slice(0, UNCITE_SAFETY_NET_MAX_SOURCES);
	if (promotedSources.length === 0) return derived;

	const results: AutoRAGEmittedResult[] = [];
	const mapping: AutoRAGMappingEntry[] = [];
	for (const source of promotedSources) {
		const entries = chunksBySource.get(source);
		if (entries === undefined || entries.length === 0) continue;
		const refs = entries.map(entryToRef);
		const [primary] = refs;
		if (primary === undefined) continue;
		const number = options.numbers.numberFor(source);
		results.push({
			number,
			title: sourceTitle(source),
			summary: "",
			evidence: refs.map((ref) => {
				const excerpt = (ref.content ?? "").replace(/\s+/gu, " ").trim().slice(0, MAX_EXCERPT_CHARS);
				return {
					excerpt,
					...(ref.lineNumber !== undefined ? { lineNumber: ref.lineNumber } : {}),
					...(ref.lineEnd !== undefined ? { lineEnd: ref.lineEnd } : {}),
					...(ref.pageStart !== undefined ? { pageStart: ref.pageStart } : {}),
					...(ref.pageEnd !== undefined ? { pageEnd: ref.pageEnd } : {}),
					...(ref.startSec !== undefined ? { startSec: ref.startSec } : {}),
					...(ref.endSec !== undefined ? { endSec: ref.endSec } : {}),
					...(ref.mediaKind !== undefined ? { mediaKind: ref.mediaKind } : {}),
					...(ref.section !== undefined ? { section: ref.section } : {}),
				};
			}),
		});
		mapping.push({
			number,
			source,
			method: primary.method,
			content: primary.content ?? "",
			evidenceRefs: refs,
		});
	}
	if (results.length === 0) return derived;

	return {
		details: {
			answer: derived.details.answer,
			results,
			mapping,
			warnings: derived.details.warnings,
		},
		diagnostics: [
			...derived.diagnostics,
			{
				code: UNCITE_SAFETY_NET_DIAGNOSTIC_CODE,
				severity: "warning",
				message: `Final answer cited no EvidenceLedger ids; promoted ${results.length} retrieved source(s) into results for operators (answer text unchanged).`,
				source: "agent",
			},
		],
	};
}
