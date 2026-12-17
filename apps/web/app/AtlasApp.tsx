"use client";

import {
  Activity,
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Database,
  ExternalLink,
  FileCheck2,
  FileText,
  FolderSearch2,
  Gauge,
  Layers3,
  LockKeyhole,
  Menu,
  MessageSquareText,
  PanelRightClose,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  UserRound,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  AnswerPayload,
  documents,
  PortfolioDocument,
  roles,
  RoleId,
  Source,
  answerFromDemoCorpus,
} from "./atlas-data";

import { fetchAnswer } from "./answer-client";
import { documentUrl, uploadPdf } from "./document-client";
import { EmployeeAgent } from "./EmployeeAgent";
import { KnowledgeHistory, DocumentActions, newKnowledgeChat } from "./KnowledgeTools";

type ViewId = "assistant" | "documents" | "evaluation";
type ConnectionMode = "checking" | "live" | "demo";

type DocumentApiResponse = {
  source: "local_chunks" | "postgres";
  total_documents: number;
  total_chunks: number;
  documents: Array<{
    document_id: string;
    title: string;
    version: string;
    effective_date: string;
    status: "active" | "superseded";
    page_count: number;
    chunk_count: number;
    allowed_groups: string[];
  }>;
};

type EvaluationRun = {
  name: string;
  kind: "retrieval" | "answer";
  pipeline: string;
  case_count: number;
  scored_retrieval_case_count?: number;
  metrics: Record<string, number>;
};

type EvaluationApiResponse = {
  dataset_case_count: number;
  runs: EvaluationRun[];
  load_smoke?: {
    requests: number;
    concurrency: number;
    success_count: number;
    failure_count: number;
    success_rate: number;
    latency_p95_ms: number;
  } | null;
};

type EvaluationSnapshot = {
  datasetCases: number;
  scoredCases: number;
  answerStateAccuracy: number;
  citationPrecision: number;
  citationRecall: number;
  refusalRecall: number;
  recallAt1: number;
  recallAt3: number;
  recallAt5: number;
  mrr: number;
  aclLeaks: number;
  loadRequests: number;
  loadSuccessCount: number;
  loadConcurrency: number;
  loadP95Ms: number;
};

type RetrievalRunRow = {
  label: string;
  detail: string;
  recallAt1: number;
  recallAt5: number;
  mrr: number;
  aclLeaks: number;
};

type ChatMessage = {
  id: string;
  role: "assistant" | "user";
  content: string;
  sources?: Source[];
  trace?: {
    pipeline: string;
    provider: string;
    topK: number;
    evidenceCount: number;
    latency?: number;
    requestId: string;
    validated: boolean;
  };
  state?: AnswerPayload["state"];
};

const starterMessages: ChatMessage[] = [
  {
    id: "welcome",
    role: "assistant",
    content:
      "Hello — I’m Atlas. Ask me about Northstar policies and operating procedures. I’ll answer only from sources your current role can access.",
  },
];

const prompts = [
  {
    label: "People",
    question: "How much annual leave does a full-time employee receive?",
    icon: UserRound,
  },
  {
    label: "Finance",
    question: "What approvals are needed for a $12,000 purchase?",
    icon: FileCheck2,
  },
  {
    label: "Security",
    question: "How quickly must compromised credentials be rotated?",
    icon: ShieldCheck,
  },
];

const defaultEvaluation: EvaluationSnapshot = {
  datasetCases: 23,
  scoredCases: 19,
  answerStateAccuracy: 1,
  citationPrecision: 0.9474,
  citationRecall: 0.9474,
  refusalRecall: 1,
  recallAt1: 0.8684,
  recallAt3: 1,
  recallAt5: 1,
  mrr: 0.9474,
  aclLeaks: 0,
  loadRequests: 50,
  loadSuccessCount: 50,
  loadConcurrency: 10,
  loadP95Ms: 32.15,
};

const defaultRunRows: RetrievalRunRow[] = [
  {
    label: "Postgres hybrid",
    detail: "Dense + FTS + RRF",
    recallAt1: 0.8684,
    recallAt5: 1,
    mrr: 0.9474,
    aclLeaks: 0,
  },
  {
    label: "Local hybrid",
    detail: "Hashing + BM25 + RRF",
    recallAt1: 0.8684,
    recallAt5: 1,
    mrr: 0.9474,
    aclLeaks: 0,
  },
  {
    label: "Lexical baseline",
    detail: "BM25 only",
    recallAt1: 0.9474,
    recallAt5: 1,
    mrr: 0.9737,
    aclLeaks: 0,
  },
];

function apiBaseUrl(): string | null {
  const configured = process.env.NEXT_PUBLIC_ATLAS_API_URL?.replace(/\/$/, "");
  if (configured) return configured;
  if (typeof window === "undefined") return null;
  if (["localhost", "127.0.0.1"].includes(window.location.hostname)) {
    return `http://${window.location.hostname}:8000`;
  }
  return "/api/knowledge";
}

function percentage(value: number, decimals = 1): string {
  return `${(value * 100).toFixed(decimals)}%`;
}

function documentCategory(title: string): string {
  if (title.includes("Expense")) return "Finance";
  if (title.includes("Security")) return "Security";
  if (title.includes("Deployment")) return "Engineering";
  return "People";
}

function formatEffectiveDate(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));
}

function mapApiDocument(
  document: DocumentApiResponse["documents"][number],
): PortfolioDocument {
  const restricted = !document.allowed_groups.includes("employees");
  return {
    id: document.document_id,
    title: document.title,
    category: documentCategory(document.title),
    version: document.version,
    effective: formatEffectiveDate(document.effective_date),
    pages: document.page_count,
    chunks: document.chunk_count,
    status:
      document.status === "superseded"
        ? "Superseded"
        : restricted
          ? "Restricted"
          : "Active",
    access: restricted
      ? document.allowed_groups
          .map((group) => (group === "sre" ? "SRE" : group[0].toUpperCase() + group.slice(1)))
          .join(" + ")
      : "All employees",
    updated: "Live API",
    groups: document.allowed_groups,
  };
}

function runLabel(name: string): Pick<RetrievalRunRow, "label" | "detail"> {
  if (name === "postgres_hybrid_baseline") {
    return { label: "Postgres hybrid", detail: "Dense + FTS + RRF" };
  }
  if (name === "local_hybrid_baseline") {
    return { label: "Local hybrid", detail: "Hashing + BM25 + RRF" };
  }
  return { label: "Lexical baseline", detail: "BM25 only" };
}

function parseEvaluation(payload: EvaluationApiResponse): {
  snapshot: EvaluationSnapshot;
  rows: RetrievalRunRow[];
} {
  const postgresRetrieval =
    payload.runs.find((run) => run.name === "postgres_hybrid_baseline") ??
    payload.runs.find((run) => run.kind === "retrieval");
  const postgresAnswer =
    payload.runs.find(
      (run) => run.name === "postgres_hybrid_answer_baseline",
    ) ?? payload.runs.find((run) => run.kind === "answer");

  const snapshot: EvaluationSnapshot = {
    datasetCases: payload.dataset_case_count,
    scoredCases:
      postgresRetrieval?.scored_retrieval_case_count ??
      defaultEvaluation.scoredCases,
    answerStateAccuracy:
      postgresAnswer?.metrics.answer_state_accuracy ??
      defaultEvaluation.answerStateAccuracy,
    citationPrecision:
      postgresAnswer?.metrics.citation_precision ??
      defaultEvaluation.citationPrecision,
    citationRecall:
      postgresAnswer?.metrics.citation_recall ??
      defaultEvaluation.citationRecall,
    refusalRecall:
      postgresAnswer?.metrics.refusal_recall ??
      defaultEvaluation.refusalRecall,
    recallAt1:
      postgresRetrieval?.metrics.recall_at_1 ?? defaultEvaluation.recallAt1,
    recallAt3:
      postgresRetrieval?.metrics.recall_at_3 ?? defaultEvaluation.recallAt3,
    recallAt5:
      postgresRetrieval?.metrics.recall_at_5 ?? defaultEvaluation.recallAt5,
    mrr: postgresRetrieval?.metrics.mrr ?? defaultEvaluation.mrr,
    aclLeaks:
      postgresRetrieval?.metrics.acl_leakage_count ??
      defaultEvaluation.aclLeaks,
    loadRequests:
      payload.load_smoke?.requests ?? defaultEvaluation.loadRequests,
    loadSuccessCount:
      payload.load_smoke?.success_count ?? defaultEvaluation.loadSuccessCount,
    loadConcurrency:
      payload.load_smoke?.concurrency ?? defaultEvaluation.loadConcurrency,
    loadP95Ms:
      payload.load_smoke?.latency_p95_ms ?? defaultEvaluation.loadP95Ms,
  };

  const rows = payload.runs
    .filter((run) => run.kind === "retrieval")
    .map((run) => {
      const labels = runLabel(run.name);
      return {
        ...labels,
        recallAt1: run.metrics.recall_at_1 ?? 0,
        recallAt5: run.metrics.recall_at_5 ?? 0,
        mrr: run.metrics.mrr ?? 0,
        aclLeaks: run.metrics.acl_leakage_count ?? 0,
      };
    });

  return { snapshot, rows: rows.length ? rows : defaultRunRows };
}

function LogoMark({ small = false }: { small?: boolean }) {
  return (
    <div className={small ? "logo-mark logo-mark-small" : "logo-mark"}>
      <span />
      <span />
      <span />
    </div>
  );
}

function Avatar({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? "avatar avatar-compact" : "avatar"} aria-hidden>
      DR
    </div>
  );
}

export function AtlasApp() {
  const [employeeMode, setEmployeeMode] = useState(false);
  const [demoMode,setDemoMode]=useState(false);
  const [view, setView] = useState<ViewId>("assistant");
  const [roleId, setRoleId] = useState<RoleId>("employee");
  const [roleMenuOpen, setRoleMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [messages, setMessages] =
    useState<ChatMessage[]>(starterMessages);
  const [chatId,setChatId]=useState("");
  const chatRef=useRef("");
  const pendingKnowledge=useRef<{query:string;id:string}|null>(null);
  const [identity,setIdentity]=useState<{role:string;groups:string[]}|null>(null);
  const [query, setQuery] = useState("");
  const [isAnswering, setIsAnswering] = useState(false);
  const [activeSource, setActiveSource] = useState<Source | null>(null);
  const [documentQuery, setDocumentQuery] = useState("");
  const [pdfImportEnabled, setPdfImportEnabled] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [importError, setImportError] = useState("");
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [connectionMode, setConnectionMode] =
    useState<ConnectionMode>("demo");
  const [documentFeed, setDocumentFeed] = useState<{
    roleId: RoleId;
    source: DocumentApiResponse["source"];
    items: PortfolioDocument[];
  } | null>(null);
  const [evaluationFeed, setEvaluationFeed] = useState<{
    snapshot: EvaluationSnapshot;
    rows: RetrievalRunRow[];
  } | null>(null);

  const selectedRole = roles.find((role) => role.id === roleId) ?? roles[0];
  const activeRole = identity?{...selectedRole,groups:identity.groups,shortLabel:identity.role==="admin"?"Administrator":"Support agent"}:selectedRole;
  const fallbackDocuments = useMemo(
    () =>
      documents.filter(
        (document) =>
          document.status !== "Superseded" &&
          document.groups.some((group) => activeRole.groups.includes(group)),
      ),
    [activeRole.groups],
  );
  const documentItems =
    documentFeed?.roleId === roleId
      ? documentFeed.items
      : fallbackDocuments;
  const documentSource =
    documentFeed?.roleId === roleId ? documentFeed.source : "embedded_demo";
  const evaluation = evaluationFeed?.snapshot ?? defaultEvaluation;
  const runRows = evaluationFeed?.rows ?? defaultRunRows;

  const filteredDocuments = useMemo(() => {
    const value = documentQuery.toLowerCase().trim();
    if (!value) return documentItems;
    return documentItems.filter(
      (doc) =>
        doc.title.toLowerCase().includes(value) ||
        doc.category.toLowerCase().includes(value) ||
        doc.version.toLowerCase().includes(value),
    );
  }, [documentItems, documentQuery]);

  useEffect(() => {
    const apiBase = apiBaseUrl();
    if (!apiBase) return;

    let cancelled = false;
    void fetch(`${apiBase}/health`, {
      signal: AbortSignal.timeout(10000),
      credentials: "include",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Atlas API health check failed");
        const health = await response.json();
        if (!cancelled) {
          setConnectionMode("live");
          setDemoMode(Boolean(health&&typeof health==="object"&&"demo" in health&&health.demo===true));
          if(health&&typeof health==="object"&&"identity" in health)setIdentity(health.identity as {role:string;groups:string[]});
          setPdfImportEnabled(Boolean(health && typeof health === "object" &&
            "pdf_import_enabled" in health && health.pdf_import_enabled === true));
        }
      })
      .catch(() => {
        if (!cancelled) setConnectionMode("demo");
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (view !== "documents" || connectionMode !== "live") return;
    const apiBase = apiBaseUrl();
    if (!apiBase) return;
    const role = roles.find((item) => item.id === roleId) ?? roles[0];
    const params = new URLSearchParams();
    role.groups.forEach((group) => params.append("user_groups", group));
    let cancelled = false;

    void fetch(`${apiBase}/v1/documents?${params.toString()}`, {
      credentials: "include",
      signal: AbortSignal.timeout(3000),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Atlas document catalog failed");
        return (await response.json()) as DocumentApiResponse;
      })
      .then((payload) => {
        if (cancelled) return;
        setDocumentFeed({
          roleId,
          source: payload.source,
          items: payload.documents.map(mapApiDocument),
        });
      })
      .catch(() => {
        if (!cancelled) setConnectionMode("demo");
      });

    return () => {
      cancelled = true;
    };
  }, [connectionMode, roleId, view, catalogRevision]);

  useEffect(() => {
    if (view !== "evaluation" || connectionMode !== "live" || demoMode) return;
    const apiBase = apiBaseUrl();
    if (!apiBase) return;
    let cancelled = false;

    void fetch(`${apiBase}/v1/evaluations/latest`, {
      credentials: "include",
      signal: AbortSignal.timeout(3000),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Atlas evaluation feed failed");
        return (await response.json()) as EvaluationApiResponse;
      })
      .then((payload) => {
        if (!cancelled) setEvaluationFeed(parseEvaluation(payload));
      })
      .catch(() => {
        if (!cancelled) setConnectionMode("demo");
      });

    return () => {
      cancelled = true;
    };
  }, [connectionMode, view, demoMode]);

  const ask = async (question: string) => {
    const cleanQuestion = question.trim();
    if (!cleanQuestion || isAnswering) return;

    const userMessage: ChatMessage = {
      id: `user-${messages.length}`,
      role: "user",
      content: cleanQuestion,
    };
    setMessages((current) => [...current, userMessage]);
    setQuery("");
    setIsAnswering(true);

    try {
      let conversation;
      if(connectionMode==="live"){
        if(!chatRef.current){const created=await newKnowledgeChat(apiBaseUrl()!,activeRole.groups,cleanQuestion);chatRef.current=created.id;setChatId(created.id);}
        const pending=pendingKnowledge.current?.query===cleanQuestion?pendingKnowledge.current:{query:cleanQuestion,id:crypto.randomUUID()};
        pendingKnowledge.current=pending;conversation={conversationId:chatRef.current,requestId:pending.id};
      }
      const answerResult = await fetchAnswer(
        cleanQuestion, activeRole.groups, connectionMode==="live"?apiBaseUrl():null, answerFromDemoCorpus,conversation,
      );
      pendingKnowledge.current=null;
      const payload = answerResult.payload;
      setConnectionMode(answerResult.live ? "live" : "demo");

      setMessages((current) => [
        ...current,
        {
          id: `assistant-${current.length}`,
          role: "assistant",
          content: payload.answer,
          sources: payload.sources,
          state: payload.state,
          trace: {
            pipeline: payload.retrieval_pipeline,
            provider: payload.generation_provider,
            topK: payload.metadata?.top_k ?? 5,
            evidenceCount:
              payload.metadata?.retrieved_count ?? payload.sources.length,
            latency: payload.metadata?.latency_ms,
            requestId: payload.metadata?.request_id ?? "client_fallback",
            validated: payload.citation_validation.valid,
          },
        },
      ]);
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          id: `assistant-error-${current.length}`,
          role: "assistant",
          content: error instanceof Error ? error.message : "Answer generation failed. Please try again.",
        },
      ]);
    } finally {
      setIsAnswering(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void ask(query);
  };

  const importDocument = async (file: File) => {
    const apiBase = apiBaseUrl();
    if (!apiBase || isImporting) return;
    setIsImporting(true);
    setImportMessage("");
    setImportError("");
    try {
      const result = await uploadPdf(apiBase, file);
      setImportMessage(result.already_imported
        ? `${result.document.title} is already in your knowledge base.`
        : `${result.document.title} is ready to search. Open Assistant to ask about it.`);
      setDocumentQuery("");
      setCatalogRevision((current) => current + 1);
      setConnectionMode("live");
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "PDF import failed.");
    } finally {
      setIsImporting(false);
    }
  };

  const chooseView = (nextView: ViewId) => {
    setView(nextView);
    setMobileMenuOpen(false);
    setActiveSource(null);
  };

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenuOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <LogoMark />
          <div>
            <strong>Atlas</strong>
            <span>Knowledge AI</span>
          </div>
          <button
            className="mobile-close icon-button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation"
          >
            <X size={18} />
          </button>
        </div>

        <div className="workspace-label">Workspace</div>
        <nav className="main-nav" aria-label="Main navigation">
          <button
            className={view === "assistant" ? "nav-item active" : "nav-item"}
            onClick={() => chooseView("assistant")}
          >
            <MessageSquareText size={18} />
            Assistant
          </button>
          <button
            className={view === "documents" ? "nav-item active" : "nav-item"}
            onClick={() => chooseView("documents")}
          >
            <FolderSearch2 size={18} />
            Documents
            <span className="nav-count">{documentItems.length}</span>
          </button>
          {(!identity||identity.role==="admin")&&<button
            className={view === "evaluation" ? "nav-item active" : "nav-item"}
            onClick={() => chooseView("evaluation")}
          >
            <BarChart3 size={18} />
            Evaluation
          </button>}
        </nav>

        <div className="sidebar-insight">
          <div className="insight-icon">
            <ShieldCheck size={17} />
          </div>
          <div>
            <strong>Permission aware</strong>
            <span>Retrieval is filtered before generation.</span>
          </div>
        </div>

        <div className="sidebar-footer">
          <div className="system-status">
            <span
              className={
                connectionMode === "live"
                  ? "status-dot"
                  : "status-dot status-dot-demo"
              }
            />
            <div>
              <strong>
                {connectionMode === "live" ? (demoMode?"Demo workspace ready":"Live API ready") : "Demo corpus ready"}
              </strong>
              <span>
                {connectionMode === "live"
                  ? (demoMode?"Fictional data · extractive answers":"Backend retrieval connected")
                  : "Embedded, read-only retrieval"}
              </span>
            </div>
          </div>
          <button
            className="footer-link"
            onClick={() => chooseView("evaluation")}
          >
            <CircleHelp size={17} />
            Portfolio walkthrough
          </button>
        </div>
      </aside>

      {mobileMenuOpen && (
        <button
          className="sidebar-scrim"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation"
        />
      )}

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-title">
            <button
              className="mobile-menu icon-button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
            >
              <Menu size={19} />
            </button>
            <div>
              <span className="eyebrow">Northstar Technologies</span>
              <h1>
                {view === "assistant"
                  ? "Knowledge Assistant"
                  : view === "documents"
                    ? "Document Library"
                    : "RAG Evaluation"}
              </h1>
            </div>
          </div>

          <div className="topbar-actions">
            <div className="role-picker">
              <button
                className="role-trigger"
                onClick={() => setRoleMenuOpen((current) => !current)}
                aria-expanded={roleMenuOpen}
                disabled={!!identity||isAnswering}
              >
                <LockKeyhole size={15} />
                <span>{activeRole.shortLabel}</span>
                <ChevronDown size={15} />
              </button>
              {roleMenuOpen && (
                <div className="role-menu">
                  <div className="role-menu-label">View as</div>
                  {roles.map((role) => (
                    <button
                      key={role.id}
                      onClick={() => {
                        setRoleId(role.id);
                        setRoleMenuOpen(false);
                        setMessages(starterMessages);
                        setChatId("");chatRef.current="";pendingKnowledge.current=null;
                        setActiveSource(null);
                      }}
                    >
                      <span>
                        <strong>{role.shortLabel}</strong>
                        <small>{role.groups.join(" · ")}</small>
                      </span>
                      {role.id === roleId && <Check size={16} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div
              className={
                connectionMode === "live"
                  ? "connected-pill"
                  : "connected-pill connected-pill-demo"
              }
            >
              <span
                className={
                  connectionMode === "live"
                    ? "status-dot"
                    : "status-dot status-dot-demo"
                }
              />
              {connectionMode === "checking"
                ? "Checking API"
                : connectionMode === "live"
                  ? (demoMode?"Demo workspace":"Live API")
                  : "Demo corpus"}
            </div>
            <Avatar compact />
          </div>
        </header>

        {view === "assistant" && <nav className="employee-tabs" aria-label="Assistant mode"><button aria-pressed={!employeeMode} onClick={()=>setEmployeeMode(false)}>Knowledge chat</button><button aria-pressed={employeeMode} onClick={()=>setEmployeeMode(true)}>Employee agent</button></nav>}
        {view === "assistant" && employeeMode && <EmployeeAgent base="/api/knowledge" demo={demoMode} />}
        {view === "assistant" && !employeeMode && (
          <section className="assistant-view">
            <div className="chat-column">
              {connectionMode==="live"&&<KnowledgeHistory base={apiBaseUrl()!} groups={activeRole.groups} chatId={chatId} busy={isAnswering} onNew={()=>{setChatId("");chatRef.current="";pendingKnowledge.current=null;setMessages(starterMessages);setActiveSource(null);}} onSelect={(id,turns)=>{chatRef.current=id;setChatId(id);pendingKnowledge.current=null;setActiveSource(null);setMessages([...starterMessages,...turns.flatMap((t,i):ChatMessage[]=>[{id:`saved-user-${i}`,role:"user",content:t.query},...(t.result?[{id:`saved-answer-${i}`,role:"assistant" as const,content:t.result.answer,sources:t.result.sources,state:t.result.state}]:[{id:`saved-error-${i}`,role:"assistant" as const,content:"This answer did not complete. You can ask again."}])])]);}}/>}
              <div className="chat-scroll">
                {messages.length === 1 && (
                  <div className="assistant-hero">
                    <div className="hero-orbit">
                      <Sparkles size={23} />
                    </div>
                    <div className="hero-kicker">Grounded in company knowledge</div>
                    <h2>Ask with confidence.</h2>
                    <p>
                      Get concise answers with page-level citations from policies,
                      manuals, and runbooks you’re authorized to access.
                    </p>

                    <div className="prompt-grid">
                      {prompts.map((prompt) => {
                        const PromptIcon = prompt.icon;
                        return (
                          <button
                            className="prompt-card"
                            key={prompt.question}
                            onClick={() => void ask(prompt.question)}
                          >
                            <span className="prompt-icon">
                              <PromptIcon size={18} />
                            </span>
                            <span>
                              <small>{prompt.label}</small>
                              <strong>{prompt.question}</strong>
                            </span>
                            <ArrowRight size={17} />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="message-list" aria-live="polite">
                  {messages.map((message) => (
                    <article
                      className={`message message-${message.role}`}
                      key={message.id}
                    >
                      <div className="message-avatar">
                        {message.role === "assistant" ? (
                          <LogoMark small />
                        ) : (
                          <Avatar compact />
                        )}
                      </div>
                      <div className="message-body">
                        <div className="message-meta">
                          <strong>
                            {message.role === "assistant" ? "Atlas" : "You"}
                          </strong>
                          {message.state === "insufficient_evidence" && (
                            <span className="state-chip">Abstained safely</span>
                          )}
                        </div>
                        <p>{message.content}</p>

                        {!!message.sources?.length && (
                          <div className="citation-list">
                            {message.sources.map((source, index) => (
                              <button
                                key={source.chunk_id}
                                className="citation-card"
                                onClick={() => setActiveSource(source)}
                              >
                                <span className="citation-index">{index + 1}</span>
                                <span>
                                  <strong>{source.title}</strong>
                                  <small>
                                    v{source.version} · page {source.page_number}
                                  </small>
                                </span>
                                <BookOpen size={16} />
                              </button>
                            ))}
                          </div>
                        )}

                        {message.trace && (
                          <div className="trace-row">
                            <span>
                              <Sparkles size={13} />
                              {message.trace.provider === "grok" ? "Grok" : message.trace.provider === "gemini" ? "Gemini"
                                : message.trace.provider === "openai" ? "OpenAI"
                                  : message.trace.provider}
                            </span>
                            <span>
                              <Layers3 size={13} />
                              {message.trace.pipeline.replaceAll("_", " ")}
                            </span>
                            <span>
                              <Zap size={13} />
                              {message.trace.latency !== undefined
                                ? `${message.trace.latency.toFixed(1)} ms`
                                : `${message.trace.evidenceCount} evidence`}
                            </span>
                            <span className={message.trace.validated ? "valid" : ""}>
                              <ShieldCheck size={13} />
                              citations validated
                            </span>
                          </div>
                        )}
                      </div>
                    </article>
                  ))}

                  {isAnswering && (
                    <article className="message message-assistant">
                      <div className="message-avatar">
                        <LogoMark small />
                      </div>
                      <div className="thinking">
                        <span />
                        <span />
                        <span />
                        Searching authorized knowledge
                      </div>
                    </article>
                  )}
                </div>
              </div>

              <div className="composer-wrap">
                <form className="composer" onSubmit={submit}>
                  <textarea
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        void ask(query);
                      }
                    }}
                    placeholder="Ask a question about company knowledge…"
                    rows={1}
                    aria-label="Ask Atlas"
                  />
                  <button
                    className="send-button"
                    type="submit"
                    disabled={!query.trim() || isAnswering}
                    aria-label="Send question"
                  >
                    <Send size={17} />
                  </button>
                </form>
                <div className="composer-note">
                  <ShieldCheck size={13} />
                  Answers are generated only from authorized sources. Verify
                  critical decisions.
                </div>
              </div>
            </div>

            {activeSource && (
              <aside className="source-panel">
                <div className="source-panel-header">
                  <div>
                    <span className="eyebrow">Verified source</span>
                    <h3>{activeSource.title}</h3>
                  </div>
                  <button
                    className="icon-button"
                    onClick={() => setActiveSource(null)}
                    aria-label="Close source"
                  >
                    <PanelRightClose size={19} />
                  </button>
                </div>
                <div className="source-details">
                  <span>Version {activeSource.version}</span>
                  <span>Page {activeSource.page_number}</span>
                  <span>Active</span>
                </div>
                <div className="source-document">
                  <div className="source-page-label">
                    <FileText size={16} />
                    Page {activeSource.page_number}
                  </div>
                  <p>{activeSource.quote}</p>
                </div>
                <div className="source-trust">
                  <ShieldCheck size={17} />
                  <div>
                    <strong>Claim-level citation</strong>
                    <span>
                      This excerpt was retrieved before the answer was generated
                      and passed the access-control filter.
                    </span>
                  </div>
                </div>
                <div className="source-id">{activeSource.chunk_id}</div>
                <a
                  className="source-link"
                  href={documentUrl(
                    activeSource.document_id, activeSource.page_number,
                    activeSource.document_id.startsWith("pdf-") || pdfImportEnabled
                      ? apiBaseUrl() : null,
                    activeRole.groups,
                  )}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open cited PDF
                  <ExternalLink size={14} />
                </a>
              </aside>
            )}
          </section>
        )}

        {view === "documents" && (
          <section className="content-view">
            <div className="view-heading">
              <div>
                <span className="eyebrow">Knowledge ingestion</span>
                <h2>Documents</h2>
                <p>
                  Versioned company knowledge with access scopes and ingestion
                  status.
                </p>
              </div>
              <span className="read-only-badge">
                <Database size={15} />
                {documentSource === "postgres"
                  ? "Live PostgreSQL catalog"
                  : documentSource === "local_chunks"
                    ? "Live local catalog"
                    : "Embedded portfolio catalog"}
              </span>
            </div>

            <div className="pdf-import-card">
              <div>
                <strong>Add your own PDF</strong>
                <p>
                  {pdfImportEnabled
                    ? "Text-based PDFs up to 20 MB and 300 pages. Use Manage document to set permissions, replace or delete indexed documents."
                    : "Start the local Atlas backend to import PDFs. The hosted demo uses its built-in documents."}
                </p>
                {pdfImportEnabled && (
                  <small>PDFs stay on the configured knowledge server. Questions and retrieved excerpts are sent to the configured AI provider when you ask.</small>
                )}
              </div>
              <label className={`pdf-upload-button ${!pdfImportEnabled || isImporting ? "disabled" : ""}`}>
                <Upload size={16} />
                {isImporting ? "Importing…" : "Upload PDF"}
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  aria-label="Upload PDF"
                  disabled={!pdfImportEnabled || isImporting}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void importDocument(file);
                  }}
                />
              </label>
            </div>
            {importMessage && <p className="import-message" role="status">{importMessage}</p>}
            {importError && <p className="import-error" role="alert">{importError}</p>}

            <div className="stats-strip">
              <div>
                <span className="stat-icon"><FileText size={18} /></span>
                <strong>{documentItems.length}</strong>
                <small>Documents</small>
              </div>
              <div>
                <span className="stat-icon blue"><Layers3 size={18} /></span>
                <strong>
                  {documentItems.reduce(
                    (total, document) => total + document.chunks,
                    0,
                  )}
                </strong>
                <small>Page-aware chunks</small>
              </div>
              <div>
                <span className="stat-icon green"><ShieldCheck size={18} /></span>
                <strong>100%</strong>
                <small>ACL metadata</small>
              </div>
              <div>
                <span className="stat-icon amber"><Clock3 size={18} /></span>
                <strong>{connectionMode === "live" ? (demoMode?"Sample":"Live") : "Saved"}</strong>
                <small>Catalog source</small>
              </div>
            </div>

            <div className="document-table-card">
              <div className="table-toolbar">
                <div className="search-field">
                  <Search size={17} />
                  <input
                    value={documentQuery}
                    onChange={(event) => setDocumentQuery(event.target.value)}
                    placeholder="Search documents"
                    aria-label="Search documents"
                  />
                </div>
                <div className="table-filter">
                  Current versions
                  <ChevronDown size={15} />
                </div>
              </div>
              <div className="document-table">
                <div className="table-row table-header">
                  <span>Document</span>
                  <span>Version</span>
                  <span>Access</span>
                  <span>Status</span>
                  <span>Last indexed</span>
                </div>
                {filteredDocuments.map((document) => (
                  <div className="table-row" key={document.id}>
                    <div className="document-name">
                      <span className="file-tile">
                        <FileText size={19} />
                      </span>
                      <span>
                        <a
                          className="document-pdf-link"
                          href={documentUrl(
                            document.id, 1, documentSource === "local_chunks" ? apiBaseUrl() : null,
                            activeRole.groups,
                          )}
                          target="_blank"
                          rel="noreferrer"
                        >{document.title}</a>
                        <small>
                          {document.category} · {document.pages} pages
                        </small>
                      </span>
                    </div>
                    <span>
                      <strong>v{document.version}</strong>
                      <small>{document.effective}</small>
                    </span>
                    <span className="access-cell">
                      <LockKeyhole size={14} />
                      {document.access}
                    </span>
                    <span>
                      <span
                        className={`status-badge status-${document.status.toLowerCase()}`}
                      >
                        {document.status}
                      </span>
                    </span>
                    <span className="updated-cell">{document.updated}{pdfImportEnabled&&<DocumentActions base={apiBaseUrl()!} id={document.id} groups={document.groups} onChanged={()=>{setCatalogRevision(r=>r+1);setMessages(starterMessages);setActiveSource(null);setChatId("");chatRef.current="";}}/>}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {view === "evaluation" && (
          <section className="content-view">
            <div className="view-heading">
              <div>
                <span className="eyebrow">
                  Golden dataset · {evaluation.datasetCases} cases
                </span>
                <h2>Evaluation</h2>
                <p>
                  Measured retrieval, citation, refusal, and authorization
                  behavior.
                </p>
              </div>
              <span className="read-only-badge">
                <Activity size={15} />
                Latest verified run
              </span>
            </div>

            <div className="metric-grid">
              <MetricCard
                icon={ShieldCheck}
                label="Answer state accuracy"
                value={percentage(
                  evaluation.answerStateAccuracy,
                  evaluation.answerStateAccuracy === 1 ? 0 : 1,
                )}
                detail={`${Math.round(
                  evaluation.answerStateAccuracy * evaluation.datasetCases,
                )} of ${evaluation.datasetCases} cases`}
                tone="green"
              />
              <MetricCard
                icon={Gauge}
                label="Retrieval Recall@5"
                value={percentage(
                  evaluation.recallAt5,
                  evaluation.recallAt5 === 1 ? 0 : 1,
                )}
                detail={`${evaluation.scoredCases} scored cases`}
                tone="blue"
              />
              <MetricCard
                icon={BookOpen}
                label="Citation precision"
                value={percentage(evaluation.citationPrecision)}
                detail="Claim-source match"
                tone="violet"
              />
              <MetricCard
                icon={LockKeyhole}
                label="ACL leakage"
                value={String(evaluation.aclLeaks)}
                detail="Restricted chunks"
                tone="amber"
              />
            </div>

            <div className="evaluation-grid">
              <div className="evaluation-card chart-card">
                <div className="card-heading">
                  <div>
                    <span className="eyebrow">Pipeline quality</span>
                    <h3>Core metrics</h3>
                  </div>
                  <span className="baseline-chip">Postgres hybrid</span>
                </div>
                <div className="bar-list">
                  <MetricBar
                    label="Recall@1"
                    value={evaluation.recallAt1 * 100}
                    display={percentage(evaluation.recallAt1)}
                  />
                  <MetricBar
                    label="Recall@3"
                    value={evaluation.recallAt3 * 100}
                    display={percentage(
                      evaluation.recallAt3,
                      evaluation.recallAt3 === 1 ? 0 : 1,
                    )}
                  />
                  <MetricBar
                    label="MRR"
                    value={evaluation.mrr * 100}
                    display={percentage(evaluation.mrr)}
                  />
                  <MetricBar
                    label="Refusal recall"
                    value={evaluation.refusalRecall * 100}
                    display={percentage(
                      evaluation.refusalRecall,
                      evaluation.refusalRecall === 1 ? 0 : 1,
                    )}
                  />
                  <MetricBar
                    label="Citation recall"
                    value={evaluation.citationRecall * 100}
                    display={percentage(evaluation.citationRecall)}
                  />
                </div>
              </div>

              <div className="evaluation-card safeguards-card">
                <div className="card-heading">
                  <div>
                    <span className="eyebrow">Production safeguards</span>
                    <h3>Behavior checks</h3>
                  </div>
                  <ShieldCheck size={20} />
                </div>
                <div className="check-list">
                  <EvaluationCheck
                    title="Current policy wins"
                    detail="Superseded 2025 handbook excluded"
                  />
                  <EvaluationCheck
                    title="Unauthorized retrieval blocked"
                    detail="Engineering runbook hidden from Finance"
                  />
                  <EvaluationCheck
                    title="Unknown answer abstention"
                    detail="Pet insurance question safely refused"
                  />
                  <EvaluationCheck
                    title="Citation contract enforced"
                    detail="Answered states require retrieved sources"
                  />
                  <EvaluationCheck
                    title="Concurrent contract smoke"
                    detail={`${evaluation.loadSuccessCount}/${evaluation.loadRequests} valid · ${evaluation.loadP95Ms.toFixed(1)} ms p95 · concurrency ${evaluation.loadConcurrency}`}
                  />
                </div>
              </div>
            </div>

            <div className="evaluation-card runs-card">
              <div className="card-heading">
                <div>
                  <span className="eyebrow">Experiment history</span>
                  <h3>Evaluation runs</h3>
                </div>
                <span className="live-label">
                  <span className="status-dot" />
                  Reproducible locally
                </span>
              </div>
              <div className="runs-table">
                <div className="runs-row runs-header">
                  <span>Pipeline</span>
                  <span>Recall@1</span>
                  <span>Recall@5</span>
                  <span>MRR</span>
                  <span>ACL leaks</span>
                </div>
                {runRows.map((run) => (
                  <div className="runs-row" key={run.label}>
                    <span>
                      <strong>{run.label}</strong>
                      <small>{run.detail}</small>
                    </span>
                    <span>{percentage(run.recallAt1)}</span>
                    <span className="metric-pass">
                      {percentage(
                        run.recallAt5,
                        run.recallAt5 === 1 ? 0 : 1,
                      )}
                    </span>
                    <span>{percentage(run.mrr)}</span>
                    <span className="metric-pass">{run.aclLeaks}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function MetricCard({
  icon: Icon,
  label,
  value,
  detail,
  tone,
}: {
  icon: typeof Gauge;
  label: string;
  value: string;
  detail: string;
  tone: string;
}) {
  return (
    <div className="metric-card">
      <span className={`metric-icon ${tone}`}>
        <Icon size={19} />
      </span>
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{detail}</small>
      </div>
    </div>
  );
}

function MetricBar({
  label,
  value,
  display,
}: {
  label: string;
  value: number;
  display: string;
}) {
  return (
    <div className="metric-bar-row">
      <div>
        <span>{label}</span>
        <strong>{display}</strong>
      </div>
      <div className="metric-track">
        <span style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

function EvaluationCheck({
  title,
  detail,
}: {
  title: string;
  detail: string;
}) {
  return (
    <div className="evaluation-check">
      <span>
        <Check size={15} />
      </span>
      <div>
        <strong>{title}</strong>
        <small>{detail}</small>
      </div>
    </div>
  );
}
