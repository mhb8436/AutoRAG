export const ANSWER_IMAGE_EMBED_RULE =
	"**Images**: embed an image on its own line as `![short description](<absolute source path>) [eN]` only when displaying the picture itself answers the question; otherwise cite it normally (`[eN]` or path) without embedding. Images created by `image_generate` are already displayed automatically — state their saved path once without re-embedding `![...]`. Use only real local paths; never invent paths, use relative paths, or embed remote URLs.";

export const ANSWER_IMAGE_DELTA_RULE = "Do not re-embed an image already shown in the first answer.";

export const ANSWER_LEAD_RULE =
	"**Lead with the conclusion**: start with one **bold** line stating the answer, followed by supporting detail when needed.";

export const ANSWER_EMPHASIS_RULE =
	"**Emphasis**: bold only the key values a reader scans for (dates, amounts, names, statuses, deadlines).";

export const ANSWER_LANGUAGE_RULE =
	"**Language**: match the user's question language (or an explicitly requested language), translating/paraphrasing foreign-language sources while keeping proper nouns, identifiers, code, and exact quotes in their original form.";

export const ANSWER_UNCERTAINTY_RULE =
	"**Uncertainty last**: if anything remains uncertain or incomplete, state it in one short final line without hedging the conclusion.";

export const ANSWER_UNCONFIRMED_FAST_RULE =
	"**Unconfirmed (fast pass)**: if the evidence does not confirm the answer yet, reply with one short line stating it is not confirmed yet and you are searching further (no bullets, citations, or unrelated hits). If partly confirmed, answer the confirmed part and note on the last line what is still being searched.";

export const ANSWER_CITATION_RULE =
	"**Citations**: whenever you assert a fact from the user's records, baseline evidence, or a retrieval/tool result, end that sentence with the exact tool-printed id (`[e3]`, `[e3][e7]`, or `[file:<absolute path>]` for local files opened with `bash`); never invent ids or type citation numbers/paths yourself. An answer with no `[eN]` / `[file:…]` markers yields empty structured results. Evidence ids stay valid across the entire conversation. When stating a line, page, or section location, copy it strictly from the measured location note printed beside the result — never count or infer lines/pages yourself.";

export const CORPUS_GROUNDED_RULE =
	"**Corpus facts**: for anything about the user's documents, messages, files, or identifiers, call a retrieval tool (`search_all_documents`, `semantic_search_local_docs`, `grep`, or a `search_datasource_*` tool) or cite an already-printed baseline `[eN]` id — never invent facts, and never say not found / absent until you have searched (or the baseline already lists candidates to cite or reject).";

export const FAST_PASS_CITATION_RULE =
	"When the baseline or your tool findings list candidates, cite supporting `[eN]` (or `[file:<abs path>]`) ids on every corpus fact; do not answer those facts from general knowledge, and do not claim not found while ignoring listed evidence.";

export const EXTRA_PASS_CORPUS_RULE =
	"When the answer depends on the user's records, call a retrieval tool first and cite `[eN]` ids in the final answer; do not claim not found without searching.";

export const REFINEMENT_FINAL_CITATION_RULE = "every corpus fact must carry a cited `[eN]` or `[file:<abs path>]` id";

export const ANSWER_DELIVERABLE_RULE =
	"**Deliverables**: when asked to draft, write, generate, or prepare an artifact (e.g. reply email, letter, legal opinion, citation block, checklist, report, spreadsheet), create the complete, ready-to-use file in a format suited to the domain (using `write`, `edit`, or `bash` in local sessions) instead of only giving advice or dumping the full text in your reply. Keep the reply concise with the created file's path and a brief summary.";

export const ANSWER_DELIVERABLE_DELTA_RULE =
	"If a requested deliverable could not be written during the fast pass (or only received advice), create the complete file now and concisely report its path and summary.";
