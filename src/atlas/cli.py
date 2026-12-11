from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import List, Optional

from atlas.config import get_settings
from atlas.generation.evaluation import evaluate_answers, write_answer_evaluation
from atlas.ingestion.pipeline import ingest_directory, load_chunks
from atlas.providers.embeddings import build_embedding_provider
from atlas.retrieval.evaluation import (
    evaluate_retriever,
    load_evaluation_cases,
    write_evaluation_result,
)
from atlas.retrieval.lexical import LexicalRetriever
from atlas.service import build_rag_service
from atlas.storage.postgres import PostgresKnowledgeStore


def command_ingest(args: argparse.Namespace) -> None:
    chunks = ingest_directory(args.input, args.output, default_groups=args.groups)
    documents = {chunk.document_id for chunk in chunks}
    print(f"Ingested {len(documents)} documents into {len(chunks)} page-aware chunks")
    print(f"Wrote {args.output}")


def command_search(args: argparse.Namespace) -> None:
    settings = get_settings()
    settings.chunks_path = args.chunks
    service = build_rag_service(settings)
    results = service.retriever.search(
        args.query,
        args.groups,
        top_k=args.top_k,
        include_superseded=args.include_superseded,
    )
    if not results:
        print("No accessible matching passages found.")
        return
    for result in results:
        preview = " ".join(result.chunk.text.split())[:260]
        print(
            f"{result.rank}. {result.chunk.title} v{result.chunk.version} "
            f"- page {result.chunk.page_number} - score {result.score:.4f}"
        )
        print(f"   {result.chunk.chunk_id}")
        print(f"   methods={','.join(result.retrieval_methods)}")
        print(f"   {preview}")


def command_evaluate(args: argparse.Namespace) -> None:
    if args.mode == "lexical":
        retriever = LexicalRetriever(load_chunks(args.chunks))
    else:
        settings = get_settings()
        settings.chunks_path = args.chunks
        settings.retrieval_mode = args.mode
        retriever = build_rag_service(settings).retriever
    cases = load_evaluation_cases(args.dataset)
    result = evaluate_retriever(retriever, cases, args.name)
    if args.mode != "lexical":
        result["embedding"] = {
            "provider": settings.embedding_provider,
            "model": (
                retriever.dense.embedding_provider.model_name
                if args.mode == "local_hybrid" else retriever.embedding_provider.model_name
            ),
            "dimensions": settings.embedding_dimensions,
        }
    output_path = args.output_dir / f"{args.name}.json"
    write_evaluation_result(result, output_path)
    print(json.dumps(result["metrics"], indent=2))
    print(f"Wrote {output_path}")


def command_ask(args: argparse.Namespace) -> None:
    settings = get_settings()
    settings.chunks_path = args.chunks
    service = build_rag_service(settings)
    response = service.ask(args.query, args.groups, top_k=args.top_k)
    print(f"state: {response.state}")
    print(f"answer: {response.answer}")
    if response.sources:
        print("sources:")
        for source in response.sources:
            print(
                f"  - {source.title} v{source.version}, page {source.page_number} "
                f"({source.chunk_id})"
            )


def command_evaluate_answers(args: argparse.Namespace) -> None:
    settings = get_settings()
    settings.chunks_path = args.chunks
    settings.retrieval_mode = args.mode
    service = build_rag_service(settings)
    cases = load_evaluation_cases(args.dataset)
    result = evaluate_answers(service, cases, args.name)
    result["embedding"] = {
        "provider": settings.embedding_provider,
        "model": (
            service.retriever.dense.embedding_provider.model_name
            if args.mode == "local_hybrid" else service.retriever.embedding_provider.model_name
        ),
        "dimensions": settings.embedding_dimensions,
    }
    output_path = args.output_dir / f"{args.name}.json"
    write_answer_evaluation(result, output_path)
    print(json.dumps(result["metrics"], indent=2))
    print(f"Wrote {output_path}")


def build_store() -> PostgresKnowledgeStore:
    settings = get_settings()
    return PostgresKnowledgeStore(
        settings.database_url,
        embedding_dimensions=settings.embedding_dimensions,
    )


def command_db_init(args: argparse.Namespace) -> None:
    store = build_store()
    store.initialize(args.migrations)
    print("Initialized PostgreSQL/pgvector knowledge schema")


def command_db_status(_args: argparse.Namespace) -> None:
    store = build_store()
    if not store.ping():
        raise SystemExit("PostgreSQL did not respond")
    print("PostgreSQL/pgvector connection is healthy")


def command_index(args: argparse.Namespace) -> None:
    settings = get_settings()
    chunks = load_chunks(args.chunks)
    provider = build_embedding_provider(
        settings.embedding_provider,
        settings.embedding_dimensions,
        settings.embedding_model,
    )
    embeddings = provider.embed_documents([f"{chunk.title}\n{chunk.text}" for chunk in chunks])
    store = build_store()
    store.index_chunks(chunks, embeddings, provider.model_name)
    print(
        f"Indexed {len(chunks)} chunks in pgvector with "
        f"{provider.model_name} ({provider.dimensions} dimensions)"
    )


def build_parser() -> argparse.ArgumentParser:
    settings = get_settings()
    parser = argparse.ArgumentParser(description="Atlas knowledge assistant tools")
    subparsers = parser.add_subparsers(dest="command", required=True)

    ingest = subparsers.add_parser("ingest", help="Extract and chunk PDF documents")
    ingest.add_argument("--input", type=Path, default=Path("data/raw"))
    ingest.add_argument("--output", type=Path, default=settings.chunks_path)
    ingest.add_argument(
        "--groups", nargs="+", default=["employees"],
        help="Access groups for ordinary PDFs (embedded Atlas permissions are preserved)",
    )
    ingest.set_defaults(handler=command_ingest)

    search = subparsers.add_parser("search", help="Search the configured RAG retriever")
    search.add_argument("query")
    search.add_argument("--chunks", type=Path, default=settings.chunks_path)
    search.add_argument("--groups", nargs="+", default=["employees"])
    search.add_argument("--top-k", type=int, default=5)
    search.add_argument("--include-superseded", action="store_true")
    search.set_defaults(handler=command_search)

    evaluate = subparsers.add_parser("evaluate", help="Evaluate retrieval")
    evaluate.add_argument("--chunks", type=Path, default=settings.chunks_path)
    evaluate.add_argument("--dataset", type=Path, default=settings.eval_dataset_path)
    evaluate.add_argument("--name", default="lexical_baseline")
    evaluate.add_argument(
        "--mode",
        choices=["lexical", "local_hybrid", "postgres_hybrid"],
        default="lexical",
    )
    evaluate.add_argument("--output-dir", type=Path, default=Path("evals/results"))
    evaluate.set_defaults(handler=command_evaluate)

    evaluate_answers_parser = subparsers.add_parser(
        "evaluate-answers",
        help="Evaluate answer states, citations, and token overlap",
    )
    evaluate_answers_parser.add_argument(
        "--mode",
        choices=["local_hybrid", "postgres_hybrid"],
        default="local_hybrid",
    )
    evaluate_answers_parser.add_argument(
        "--chunks",
        type=Path,
        default=settings.chunks_path,
    )
    evaluate_answers_parser.add_argument(
        "--dataset",
        type=Path,
        default=settings.eval_dataset_path,
    )
    evaluate_answers_parser.add_argument(
        "--name",
        default="local_hybrid_answer_baseline",
    )
    evaluate_answers_parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("evals/results"),
    )
    evaluate_answers_parser.set_defaults(handler=command_evaluate_answers)

    ask = subparsers.add_parser("ask", help="Answer with validated citations")
    ask.add_argument("query")
    ask.add_argument("--chunks", type=Path, default=settings.chunks_path)
    ask.add_argument("--groups", nargs="+", default=["employees"])
    ask.add_argument("--top-k", type=int, default=5)
    ask.set_defaults(handler=command_ask)

    db_init = subparsers.add_parser("db-init", help="Initialize PostgreSQL schema")
    db_init.add_argument(
        "--migrations",
        type=Path,
        default=Path("infrastructure/postgres"),
    )
    db_init.set_defaults(handler=command_db_init)

    db_status = subparsers.add_parser("db-status", help="Check PostgreSQL connectivity")
    db_status.set_defaults(handler=command_db_status)

    index = subparsers.add_parser("index", help="Index chunks in PostgreSQL/pgvector")
    index.add_argument("--chunks", type=Path, default=settings.chunks_path)
    index.set_defaults(handler=command_index)
    return parser


def main(argv: Optional[List[str]] = None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)
    args.handler(args)


if __name__ == "__main__":
    main()
